import { deepEqual, deepStrictEqual } from "node:assert";
import { test } from "node:test";
import parse from "../lib/index.ts";

test("empty", async () => {
	const input = "";
	const result = await parse(input);
	deepStrictEqual(result, {});
});

test("empty selector", async () => {
	const input = "body {}";
	const result = await parse(input);
	deepStrictEqual(result, {});
});

test("simple variables", async () => {
	const input = `
		:root {
			--var-1: #beeeef;
			--var-2: red;
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, { "--var-1": "#beeeef", "--var-2": "red" });
});

test("multiline variable value", async () => {
	const input = `
		:root {
			--var-1: -apple-system, BlinkMacSystemFont, Segoe UI, Helvetica,
				Arial, sans-serif, Apple Color Emoji, Segoe UI Emojibody;
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, {
		"--var-1":
			"-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif, Apple Color Emoji, Segoe UI Emojibody",
	});
});

test("text values in quotes", async () => {
	const input = `
		:root {
			--var-1: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica,
				Arial, sans-serif, "Apple Color Emoji", 'Segoe UI Emojibody';
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, {
		"--var-1": `-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif, "Apple Color Emoji", 'Segoe UI Emojibody'`,
	});
});

test("numeric values", async () => {
	const input = `
		:root {
			--var-1: 500;
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, {
		"--var-1": 500,
	});
});

test("unit values", async () => {
	const input = `
		:root {
			--var-1: 12px;
			--var-2: 18pt;
			--var-3: 50vh;
			--var-4: 20;
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, {
		"--var-1": "12px",
		"--var-2": "18pt",
		"--var-3": "50vh",
		"--var-4": 20,
	});
});

test("multiple selectors", async () => {
	const input = `
		:root {
			--var-1: #beeeef;
		}
		body {
			--var-2: red;
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, { "--var-1": "#beeeef", "--var-2": "red" });
});

test("alias", async () => {
	const input = `
		:root {
			--var-1: #beeeef;
			--var-2: var(--var-1);
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, { "--var-1": "#beeeef", "--var-2": "#beeeef" });
});

test("alias resolves a later declaration", async () => {
	const result = await parse(":root { --b: var(--a); --a: red; }");
	deepStrictEqual(result, { "--b": "red", "--a": "red" });
});

test("alias with fallback", async () => {
	const input = `
		:root {
			--var-1: #beeeef;
			--var-2: var(--var-0, red);
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, { "--var-1": "#beeeef", "--var-2": "red" });
});

test("alias with a multi-value fallback", async () => {
	const result = await parse(":root { --x: var(--missing, red blue); }");
	deepStrictEqual(result, { "--x": "red blue" });
});

test("fallback is used when a referenced property is unresolved", async () => {
	const result = await parse(":root { --a: var(--missing); --b: var(--a, red); }");
	deepStrictEqual(result, { "--a": undefined, "--b": "red" });
});

test("an unresolved component invalidates a multi-value property", async () => {
	const result = await parse(":root { --x: 1px var(--missing); --y: var(--x, red); }");
	deepStrictEqual(result, { "--x": undefined, "--y": "red" });
});

test("self-referencing property with fallback is invalid", async () => {
	const result = await parse(":root { --a: var(--a, red); }");
	deepStrictEqual(result, { "--a": undefined });
});

test("cyclic aliases with fallback are invalid regardless of declaration order", async () => {
	const forward = await parse(":root { --a: var(--b, red); --b: var(--a); }");
	deepStrictEqual(forward, { "--a": undefined, "--b": undefined });

	const reverse = await parse(":root { --b: var(--a); --a: var(--b, red); }");
	deepStrictEqual(reverse, { "--a": undefined, "--b": undefined });
});

test("properties outside a cycle can fall back to it", async () => {
	const result = await parse(":root { --a: var(--b, red); --b: var(--a); --c: var(--a, green); }");
	deepStrictEqual(result, { "--a": undefined, "--b": undefined, "--c": "green" });

	const dependentFirst = await parse(
		":root { --c: var(--a, green); --a: var(--b, red); --b: var(--a); }",
	);
	deepStrictEqual(dependentFirst, { "--a": undefined, "--b": undefined, "--c": "green" });
});

test("references in fallback arguments count for cycles", async () => {
	const result = await parse(":root { --a: var(--b, var(--a)); --b: red; }");
	deepStrictEqual(result, { "--a": undefined, "--b": "red" });
});

test("operator values are parsed", async () => {
	const result = await parse(":root { --font: 12px/1.5 sans-serif; --sum: 1 + 2; }");
	deepStrictEqual(result, { "--font": "12px / 1.5 sans-serif", "--sum": "1 + 2" });
});

test("alias non-existent variable without fallback", async () => {
	const input = `
		:root {
			--var-1: var(--color-primary);
		}
	`;
	const result = await parse(input);
	deepStrictEqual(result, { "--var-1": undefined });
});

test("pass-through functions other than var", async () => {
	const input = `
		:root {
			--var-1: calc(100% - 16px);
		}
	`;

	const result = await parse(input);
	deepEqual(result, {
		"--var-1": "calc(100% - 16px)",
	});
});

test("handles scss code", async () => {
	const input = `
		:root {
			@for $i from 1 through 4 {
				--var-#{$i}: #{$i};
			}
		}
	`;

	const result = await parse(input);
	deepStrictEqual(result, {
		"--var-1": 1,
		"--var-2": 2,
		"--var-3": 3,
		"--var-4": 4,
	});
});

test("multiple values", async () => {
	const input = `
		:root {
			--var-1: 20px 0;
			--var-2: 20px 0 3em 1vh;
			--var-3: calc(100% - 5dvh) minmax(200px, 1fr);
		}
	`;

	const result = await parse(input);
	deepStrictEqual(result, {
		"--var-1": "20px 0",
		"--var-2": "20px 0 3em 1vh",
		"--var-3": "calc(100% - 5dvh) minmax(200px, 1fr)",
	});
});

test("handles comments", async () => {
	const input = `
		:root {
			--var-1: /* Lorem ipsum */ 1em;
			--var-2: 2em /* Lorem ipsum */;
			--var-3: 3em; // Lorem ipsum
			--var-4: /* Lorem ipsum */;
		}
	`;

	const result = await parse(input);
	deepEqual(result, {
		"--var-1": "1em",
		"--var-2": "2em",
		"--var-3": "3em",
		"--var-4": "",
	});
});
