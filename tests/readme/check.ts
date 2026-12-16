/**
 * Type-checks the TypeScript blocks of README.md against the library source.
 *
 * Each checked block is written to its own module under a private temporary directory. The
 * module imports the prelude (`./prelude.ts`, the README's running example),
 * hoists the block's own `import` lines, and wraps the rest of the block in
 * `{ ... }`, so a block that declares a name the prelude also has shadows it
 * rather than colliding. UI components import a shared store module directly.
 * `surqlize` resolves to `src/` or the built declarations through `paths`.
 *
 * Diagnostics come from the TypeScript API, per file. The CLI would stop
 * reporting semantic errors as soon as any file has a syntax error, so one bad
 * block could hide the others.
 */
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import ts from "typescript";
import { componentScript } from "./components";
import type { ReadmeBlock } from "./extract";
import * as prelude from "./prelude";

export const REPO_ROOT = resolve(import.meta.dir, "../..");

export interface BlockResult {
	block: ReadmeBlock;
	/** Diagnostics for the block's module, formatted as `TSnnnn: message`. */
	errors: string[];
	/** Whether any of `errors` is a syntax error. */
	syntax: boolean;
	/** Whether any of `errors` is an undefined name (TS2304). */
	undefinedName: boolean;
}

const PRELUDE_NAMES = Object.keys(prelude).sort();

/** Wraps one block into a module. Hoists its `import` lines out of the braces. */
export function wrapBlock(
	block: ReadmeBlock,
	preludePath = "../prelude.ts",
): string {
	if (block.mode === "store" || block.language === "tsx") return block.code;
	if (block.language === "vue" || block.language === "svelte") {
		return componentScript(block);
	}
	const hoisted: string[] = [];
	const body: string[] = [];
	for (const line of block.code.split("\n")) {
		if (/^import\s/.test(line)) {
			if (!line.trimEnd().endsWith(";")) {
				throw new Error(
					`README.md:${block.line}: multi-line import in a checked block; mark it illustrative`,
				);
			}
			hoisted.push(line);
		} else {
			body.push(line);
		}
	}
	return [
		`// README.md:${block.line}`,
		`import { ${PRELUDE_NAMES.join(", ")} } from ${JSON.stringify(preludePath)};`,
		...hoisted,
		"{",
		...body,
		"}",
		"",
	].join("\n");
}

/** Give each synchronous compiler invocation its own examples and config. */
export function withReadmeProject<A>(
	blocks: ReadmeBlock[],
	target: "source" | "built",
	check: (configPath: string) => A,
): A {
	const dir = mkdtempSync(join(tmpdir(), "surqlize-readme-"));
	try {
		// Standalone modules need the same SDK, Effect and types as the library.
		symlinkSync(
			join(REPO_ROOT, "node_modules"),
			join(dir, "node_modules"),
			"junction",
		);
		const preludePath = join(import.meta.dir, "prelude.ts").replaceAll(
			sep,
			"/",
		);
		writeFileSync(
			join(dir, "client.ts"),
			`export { surreal } from ${JSON.stringify(preludePath)};`,
		);
		for (const block of blocks) {
			writeFileSync(join(dir, fileName(block)), wrapBlock(block, preludePath), {
				flag: "wx",
			});
		}
		const config = join(dir, "tsconfig.json");
		const source = target === "source";
		writeFileSync(
			config,
			JSON.stringify({
				extends: join(
					REPO_ROOT,
					source ? "tsconfig.json" : "tsconfig.ts7.json",
				),
				compilerOptions: {
					jsx: "react-jsx",
					noUnusedLocals: false,
					noUnusedParameters: false,
				},
				// Keep the built project's type tests alongside the explicit blocks.
				files: blocks.map(fileName),
				...(source ? { include: [] } : {}),
			}),
		);
		return check(config);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Type-checks every non-illustrative block and returns one result per block. */
export function checkBlocks(blocks: ReadmeBlock[]): BlockResult[] {
	const checked = blocks.filter((b) => b.mode !== "illustrative");
	return withReadmeProject(checked, "source", (path) =>
		diagnose(checked, path),
	);
}

function fileName(block: ReadmeBlock): string {
	if (block.mode === "store") return "store.ts";
	return `block-${block.index}.${block.language === "tsx" ? "tsx" : "ts"}`;
}

function diagnose(checked: ReadmeBlock[], configPath: string): BlockResult[] {
	const parsed = ts.getParsedCommandLineOfConfigFile(
		configPath,
		{},
		{
			...ts.sys,
			onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
				throw new Error(
					ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
				);
			},
		},
	);
	if (!parsed) throw new Error(`cannot read ${configPath}`);
	for (const diagnostic of parsed.errors)
		throw new Error(formatDiagnostic(diagnostic));

	const program = ts.createProgram({
		rootNames: parsed.fileNames,
		options: parsed.options,
	});
	const byFile = new Map<string, ts.Diagnostic[]>();
	const modules = new Set(
		checked.map((block) => resolve(dirname(configPath), fileName(block))),
	);
	for (const sf of program.getSourceFiles()) {
		const name = sf.fileName.split("/").pop() ?? "";
		if (!modules.has(resolve(sf.fileName))) continue;
		byFile.set(name, [
			...program.getSyntacticDiagnostics(sf),
			...program.getSemanticDiagnostics(sf),
		]);
	}

	return checked.map((block) => {
		const diagnostics = byFile.get(fileName(block));
		if (!diagnostics)
			throw new Error(`Missing checked module: ${fileName(block)}`);
		const errors = diagnostics.map(formatDiagnostic);
		return {
			block,
			errors,
			syntax: diagnostics.some((d) => d.file && isSyntax(d)),
			undefinedName: diagnostics.some((d) => d.code === 2304),
		};
	});
}

function isSyntax(diagnostic: ts.Diagnostic): boolean {
	// Syntax diagnostics carry codes in the 1000-1999 range (TS1005, TS1128, ...).
	return diagnostic.code >= 1000 && diagnostic.code < 2000;
}

function formatDiagnostic(diagnostic: ts.Diagnostic): string {
	const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
	const where =
		diagnostic.file && diagnostic.start !== undefined
			? `line ${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1}: `
			: "";
	return `TS${diagnostic.code} ${where}${message}`;
}

export function readReadme(): string {
	return readFileSync(join(REPO_ROOT, "README.md"), "utf8");
}
