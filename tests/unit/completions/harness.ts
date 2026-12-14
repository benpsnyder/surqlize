import { beforeAll, test } from "bun:test";
import * as ts from "typescript";

/**
 * A tiny harness for asserting the editor autocomplete that the library's typed
 * builders offer. It drives the real TypeScript language service — the same API
 * VS Code and other editors use — so these tests guard *suggestions*.
 *
 * This matters because `tsc` and `@ts-expect-error` cannot: an over-constrained
 * signature can type-check perfectly and still offer zero completions (e.g.
 * validating args via an intersection on the parameter type, rather than
 * constraining the type parameter directly — see `GraphArgs` in
 * `src/schema/traversal.ts`).
 *
 * Register each file's snippets before running its tests. Each expression has
 * its own virtual module so unfinished syntax cannot affect another case. The
 * service can share one program and type checker across the entire suite.
 *
 * Put the caret marker `|` where the cursor would be — usually inside an empty
 * string argument: `.out("|")`. Snippets are expressions (wrapped in `void (…)`)
 * unless `raw: true` is passed.
 */

const DEFAULT_MARKER = "|";

/** Schema preamble for the current test file, set by `warmCompletions`. */
let currentSchema: string | null = null;

let cached: {
	add: (source: string) => string;
	warm: () => void;
	query: (source: string, position: number) => string[];
} | null = null;

function service() {
	if (cached) return cached;

	const cwd = ts.sys.getCurrentDirectory();
	const configPath = ts.findConfigFile(cwd, ts.sys.fileExists);
	if (!configPath)
		throw new Error("completions harness: tsconfig.json not found");
	// `findConfigFile` returns a normalized, forward-slash absolute path.
	const rootDir = configPath.slice(0, configPath.lastIndexOf("/"));
	const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
	const { options } = ts.parseJsonConfigFileContent(config, ts.sys, rootDir);

	// Keep one immutable virtual file per distinct source. File names are never
	// reused for different text, so only adding a root changes the project.
	const paths = new Map<string, string>();
	const files = new Map<string, string>();
	const add = (source: string) => {
		const known = paths.get(source);
		if (known) return known;
		const file = `${rootDir}/__completion_fixture_${files.size}.ts`;
		paths.set(source, file);
		files.set(file, source);
		return file;
	};
	const host: ts.LanguageServiceHost = {
		getScriptFileNames: () => [...files.keys()],
		getProjectVersion: () => String(files.size),
		getScriptVersion: () => "0",
		getScriptSnapshot: (f) => {
			const content = files.get(f) ?? ts.sys.readFile(f);
			return content === undefined
				? undefined
				: ts.ScriptSnapshot.fromString(content);
		},
		getCurrentDirectory: () => rootDir,
		getCompilationSettings: () => options,
		getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
		fileExists: (f) => files.has(f) || ts.sys.fileExists(f),
		readFile: (f) => files.get(f) ?? ts.sys.readFile(f),
		readDirectory: ts.sys.readDirectory,
		directoryExists: ts.sys.directoryExists,
		getDirectories: ts.sys.getDirectories,
	};

	const ls = ts.createLanguageService(host, ts.createDocumentRegistry());

	cached = {
		add,
		warm: () => {
			ls.getProgram();
		},
		query(source, position) {
			const fixturePath = add(source);
			const info = ls.getCompletionsAtPosition(
				fixturePath,
				position,
				undefined,
			);
			return info ? info.entries.map((e) => e.name) : [];
		},
	};
	return cached;
}

export interface CompletionOptions {
	/** Schema preamble for this snippet. Defaults to the file's injected schema. */
	preamble?: string;
	/** Caret token to locate (removed before querying). Defaults to `|`. */
	marker?: string;
	/** Insert the snippet verbatim instead of wrapping it in `void (…)`. */
	raw?: boolean;
}

function resolveSchema(opts?: CompletionOptions): string {
	const schema = opts?.preamble ?? currentSchema;
	if (schema == null) {
		throw new Error(
			"completions harness: no schema configured — call warmCompletions(schema) in a beforeAll(), or pass { preamble } per call.",
		);
	}
	return schema;
}

function build(code: string, opts?: CompletionOptions) {
	const marker = opts?.marker ?? DEFAULT_MARKER;
	const schema = resolveSchema(opts);
	const withMarker = opts?.raw
		? `${schema}\n${code}\n`
		: `${schema}\nvoid (${code});\n`;

	const at = withMarker.indexOf(marker);
	if (at === -1) {
		throw new Error(
			`completions harness: marker ${JSON.stringify(marker)} not found in snippet`,
		);
	}
	if (withMarker.indexOf(marker, at + marker.length) !== -1) {
		throw new Error(
			`completions harness: more than one marker ${JSON.stringify(marker)} in snippet`,
		);
	}
	return {
		source: withMarker.slice(0, at) + withMarker.slice(at + marker.length),
		position: at,
	};
}

/** Initialize the service for a file, including any snippets known in advance. */
export function warmCompletions(
	schema: string,
	snippets: Iterable<string> = [],
): void {
	currentSchema = schema;
	service().add(schema);
	for (const code of snippets) service().add(build(code).source);
	// Load the program without asking for unrelated global suggestions.
	service().warm();
}

/** Collect inputs at registration. The completion query and each assertion still
 * run inside the named test, with that test's own timeout. */
export function completionTests(schema: string) {
	const snippets = new Set<string>();
	beforeAll(() => warmCompletions(schema, snippets));
	return (
		title: string,
		source: string | readonly [string, ...string[]],
		verify: (actual: CompletionAssertions) => void,
	) => {
		const inputs = typeof source === "string" ? [source] : source;
		for (const code of inputs) snippets.add(code);
		test(title, () => {
			for (const code of inputs)
				verify(expectCompletions(code, { preamble: schema }));
		});
	};
}

/** The raw completion entry names offered at the marker. */
export function completionsAt(
	code: string,
	opts?: CompletionOptions,
): string[] {
	const { source, position } = build(code, opts);
	return service().query(source, position);
}

export interface CompletionAssertions {
	readonly names: string[];
	/** Every given name must be offered. */
	toSuggest(...expected: string[]): CompletionAssertions;
	/** None of the given names may be offered. */
	notToSuggest(...unexpected: string[]): CompletionAssertions;
	/** The offered names must equal exactly the given set (order-insensitive). */
	toSuggestExactly(...expected: string[]): CompletionAssertions;
}

/** Fluent assertions over the completions offered at the marker. */
export function expectCompletions(
	code: string,
	opts?: CompletionOptions,
): CompletionAssertions {
	const names = completionsAt(code, opts);
	const set = new Set(names);
	const show = () => (names.length ? names.join(", ") : "<none>");
	const api: CompletionAssertions = {
		names,
		toSuggest(...expected) {
			for (const name of expected) {
				if (!set.has(name)) {
					throw new Error(
						`expected completion "${name}", but offered: ${show()}`,
					);
				}
			}
			return api;
		},
		notToSuggest(...unexpected) {
			for (const name of unexpected) {
				if (set.has(name)) {
					throw new Error(
						`did not expect completion "${name}", but offered: ${show()}`,
					);
				}
			}
			return api;
		},
		toSuggestExactly(...expected) {
			const got = [...set].sort();
			const want = [...new Set(expected)].sort();
			const equal =
				got.length === want.length && got.every((g, i) => g === want[i]);
			if (!equal) {
				throw new Error(
					`expected exactly [${want.join(", ")}], but offered: [${got.join(", ")}]`,
				);
			}
			return api;
		},
	};
	return api;
}
