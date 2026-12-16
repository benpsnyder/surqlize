import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkBlocks, withReadmeProject, wrapBlock } from "../readme/check";
import { extractBlocks } from "../readme/extract";

test("README compilers keep their own examples and remove only their project", () => {
	const blocks = extractBlocks(["```ts", "const value = 1;", "```"].join("\n"));
	const outer = withReadmeProject(blocks, "source", (source) => {
		const module = join(dirname(source), "block-1.ts");
		const original = readFileSync(module, "utf8");
		expect(original).toContain("const value = 1;");
		const inner = withReadmeProject(blocks, "built", (built) => {
			expect(built).not.toBe(source);
			expect(existsSync(source)).toBe(true);
			return dirname(built);
		});
		expect(existsSync(inner)).toBe(false);
		expect(readFileSync(module, "utf8")).toBe(original);
		return dirname(source);
	});
	expect(existsSync(outer)).toBe(false);
});

test("component examples cannot skip compilation", () => {
	for (const language of ["tsx", "vue", "svelte"]) {
		expect(() =>
			extractBlocks(`\`\`\`${language} illustrative\nbroken\n\`\`\``),
		).toThrow(/cannot have modifiers/);
	}
	expect(() => extractBlocks("```ts constructor\nvalue\n```")).toThrow(
		/unknown fence modifier/,
	);
});

test("component compilers reject invalid templates", () => {
	const blocks = extractBlocks(
		[
			"```vue",
			'<script setup lang="ts">const value = 1;</script>',
			"<template><p>{{ value }}</template>",
			"```",
			"```svelte",
			"<script>const value = 1;</script>",
			"{#if value}<p>{value}</p>",
			"```",
		].join("\n"),
	);
	expect(blocks).toHaveLength(2);
	for (const block of blocks) expect(() => wrapBlock(block)).toThrow();
});

test("component diagnostics include unresolved JSX names", () => {
	const blocks = extractBlocks(
		[
			"```tsx",
			"/** @jsxImportSource solid-js */",
			"export const Tasks = () => <MissingTasks />;",
			"```",
		].join("\n"),
	);
	const [result] = checkBlocks(blocks);
	expect(result?.undefinedName).toBe(true);
	expect(result?.errors.join("\n")).toContain("MissingTasks");
});
