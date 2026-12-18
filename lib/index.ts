import postcss, { type Declaration } from "postcss";
import {
	type ChildNode,
	type Func,
	type Numeric,
	parse as parseValue,
	type Root,
} from "postcss-values-parser";
import * as sass from "sass";
import { type JoinableChunk, join, Punctuation, Value } from "./joinable.js";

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

	for (const name of declarations.keys()) {
		customPropertyRegistry.get(name);
	}

	return mapToRecord(values);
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

	return join(nodes.map((node) => parseNode(node, customPropertyRegistry)));
}

function parseNode(
	node: ChildNode,
	customPropertyRegistry: PropertyRegistry,
): JoinableChunk<PropertyValue> {
	switch (node.type) {
		case "word":
		case "quoted":
			return Value(node.value);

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
