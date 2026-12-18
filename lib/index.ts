import postcss, { type Declaration } from "postcss";
import {
	type ChildNode,
	type Func,
	type Numeric,
	parse as parseValue,
	type Root,
} from "postcss-values-parser";
import * as sass from "sass";
import { type JoinableChunk, join, Punctuation, Value } from "./joinable.ts";

export type PropertyValue = undefined | number | string;

type PropertyRegistry = { has: (name: string) => boolean; get: (name: string) => PropertyValue };
type Result = Record<string, PropertyValue>;

export default async function parse(input: string): Promise<Result> {
	const declarations = new Map<string, Root>();
	const values = new Map<string, PropertyValue>();
	const resolving = new Set<string>();
	const customPropertyRegistry: PropertyRegistry = {
		has: (name) => declarations.has(name),
		get: (name) => {
			if (values.has(name)) {
				return values.get(name);
			}

			const root = declarations.get(name);
			if (!root || resolving.has(name)) {
				return undefined;
			}

			resolving.add(name);
			const value = getValue(root, customPropertyRegistry);
			resolving.delete(name);
			values.set(name, value);

			return value;
		},
	};

	const { css } = await sass.compileStringAsync(input);
	const result = await postcss().process(css, { from: undefined, map: false });
	result.root?.walkDecls((decl) => {
		if (isCustomProperty(decl)) {
			const { prop, value } = decl;
			declarations.set(prop, parseValue(value));
		}
	});

	const cyclicDeclarations = findCyclicDeclarations(declarations);
	for (const name of cyclicDeclarations) {
		values.set(name, undefined);
	}

	for (const name of declarations.keys()) {
		customPropertyRegistry.get(name);
	}

	return mapToRecord(values);
}

function collectVarReferences(nodes: ChildNode[], references: Set<string>): void {
	for (const node of nodes) {
		if (node.type === "func" && node.name === "var") {
			const nameNode = node.nodes[0];
			if (nameNode && "value" in nameNode) {
				references.add(nameNode.value);
			}
		}

		if (node.type === "func" || node.type === "interpolation") {
			collectVarReferences(node.nodes, references);
		}
	}
}

function findCyclicDeclarations(declarations: Map<string, Root>): Set<string> {
	const references = new Map<string, string[]>();
	for (const [name, root] of declarations) {
		const names = new Set<string>();
		collectVarReferences(root.nodes, names);
		references.set(
			name,
			[...names].filter((reference) => declarations.has(reference)),
		);
	}

	let nextIndex = 0;
	const indices = new Map<string, number>();
	const lowLinks = new Map<string, number>();
	const stack: string[] = [];
	const onStack = new Set<string>();
	const cyclic = new Set<string>();

	const visit = (name: string): void => {
		indices.set(name, nextIndex);
		lowLinks.set(name, nextIndex);
		nextIndex += 1;
		stack.push(name);
		onStack.add(name);

		for (const reference of references.get(name) ?? []) {
			if (!indices.has(reference)) {
				visit(reference);
				lowLinks.set(name, Math.min(lowLinks.get(name) ?? 0, lowLinks.get(reference) ?? 0));
			} else if (onStack.has(reference)) {
				lowLinks.set(name, Math.min(lowLinks.get(name) ?? 0, indices.get(reference) ?? 0));
			}
		}

		if (lowLinks.get(name) !== indices.get(name)) {
			return;
		}

		const component: string[] = [];
		while (true) {
			const member = stack.pop();
			if (member === undefined) {
				break;
			}

			onStack.delete(member);
			component.push(member);
			if (member === name) {
				break;
			}
		}

		if (component.length > 1 || (references.get(name) ?? []).includes(name)) {
			for (const member of component) {
				cyclic.add(member);
			}
		}
	};

	for (const name of declarations.keys()) {
		if (!indices.has(name)) {
			visit(name);
		}
	}

	return cyclic;
}

function isCustomProperty(node: Declaration): boolean {
	return node.prop.startsWith("--");
}

function getValue(root: Root, customPropertyRegistry: PropertyRegistry): PropertyValue {
	return collectNodes(root.nodes, customPropertyRegistry);
}

function collectNodes(nodes: ChildNode[], customPropertyRegistry: PropertyRegistry): PropertyValue {
	if (nodes.length === 1) {
		// If we have only one node, then parse it separately without joining to prevent converting number to string
		return parseNode(nodes[0], customPropertyRegistry).value;
	}

	const chunks = nodes.map((node) => parseNode(node, customPropertyRegistry));
	if (chunks.some((chunk) => chunk.value === undefined)) {
		return undefined;
	}

	return join(chunks);
}

function parseNode(
	node: ChildNode,
	customPropertyRegistry: PropertyRegistry,
): JoinableChunk<PropertyValue> {
	switch (node.type) {
		case "word":
		case "quoted":
		case "operator":
			return Value(node.value);

		case "unicodeRange":
			return Value(node.toString());

		case "punctuation":
			return Punctuation(node.value);

		case "numeric":
			return Value(parseNumericValue(node));

		case "func":
			return Value(parseFunc(node, customPropertyRegistry));

		default:
			throw new Error(`Unsupported node type: "${node.type}"`);
	}
}

function parseNumericValue(node: Numeric): PropertyValue {
	return node.unit ? `${node.value}${node.unit}` : +node.value;
}

function parseFunc(func: Func, customPropertyRegistry: PropertyRegistry): PropertyValue {
	if (func.name !== "var") {
		return func.toString();
	}

	const args = func.nodes;
	if ("value" in args[0]) {
		const customPropertyName = args[0].value;
		if (customPropertyRegistry.has(customPropertyName)) {
			const value = customPropertyRegistry.get(customPropertyName);
			if (value !== undefined) {
				return value;
			}
		}
	}

	const fallback = args.slice(2);
	if (fallback.length === 0) {
		return undefined;
	}

	return collectNodes(fallback, customPropertyRegistry);
}

function mapToRecord<V>(map: Map<PropertyKey, V>): Record<PropertyKey, V> {
	return Object.fromEntries(map.entries());
}
