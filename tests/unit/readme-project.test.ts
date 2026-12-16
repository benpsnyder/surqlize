import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { withReadmeProject } from "../readme/check";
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
