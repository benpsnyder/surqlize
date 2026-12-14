/** A one-time, all-or-nothing schema handoff, independent of the query adapter. */
import { Data, Effect } from "effect";
import {
	canonicalJson,
	DocumentError,
	decodeDocument,
	type Field,
	type SchemaDocument,
	semanticProjection,
	type Table,
} from "effect-surrealkit/emitter";
import { escapeIdent } from "surrealdb";

export interface HandoffIssue {
	readonly pointer: string;
	readonly reason: string;
	readonly span?: { readonly start: number; readonly end: number };
}

export class SchemaHandoffError extends Data.TaggedError("SchemaHandoffError")<{
	readonly issues: readonly HandoffIssue[];
	readonly message: string;
}> {}

const primitive = {
	bool: "bool",
	int: "int",
	float: "float",
	number: "number",
	string: "string",
	datetime: "date",
	duration: "duration",
	decimal: "decimal",
	bytes: "bytes",
	uuid: "uuid",
} as const;

const unsupported = {
	functions: "stored function",
	params: "parameter",
	accesses: "access method",
	analyzers: "analyzer",
	sequences: "sequence",
	buckets: "bucket",
	apis: "API",
	modules: "module",
	configs: "configuration",
	users: "user",
} satisfies Record<
	Exclude<
		keyof SchemaDocument,
		"tables" | "semanticDigest" | "version" | "provenance" | "diagnostics"
	>,
	string
>;

function nameable(name: string) {
	return (
		/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
		escapeIdent(name) === name &&
		name !== "__proto__"
	);
}

function checkField(
	field: Field,
	report: (key: string, reason: string) => void,
) {
	for (const key of [
		"flexible",
		"readonly",
		"inline",
		"default",
		"value",
		"computed",
		"assert",
		"reference",
		"comment",
	] as const) {
		const setting = field[key];
		if (setting !== undefined && setting !== false)
			report(key, `field ${key} cannot be preserved`);
	}
	if (!Object.values(field.permissions).every((v) => v === true))
		report("permissions", "only FULL field permissions are supported");
}

function column(
	field: Field,
	path: string,
	seen: Set<string>,
	issues: HandoffIssue[],
	seenTable: string,
): string | undefined {
	const report = (key: string, reason: string) =>
		issues.push({ pointer: `${path}/${key}`, reason });
	const name = field.path[0];
	if (!name || field.path.length !== 1 || !nameable(name) || name === "id")
		report("path", "expected a single ordinary field name other than id");
	else if (seen.has(name)) report("path", "duplicate field name");
	else seen.add(name);
	checkField(field, report);
	const kind = field.kind?.kind;
	if (!kind || !Object.hasOwn(primitive, kind)) {
		report("kind", `unsupported field kind: ${kind ?? "undeclared"}`);
		return;
	}
	if (
		field.define !== undefined &&
		field.define !==
			`DEFINE FIELD ${name} ON ${seenTable} TYPE ${field.optional ? "none | " : ""}${kind} PERMISSIONS FULL`
	)
		report(
			"define",
			"field definition differs from its supported canonical form",
		);
	const type = `t.${primitive[kind as keyof typeof primitive]}()`;
	return `${JSON.stringify(name)}: ${field.optional ? `t.option(${type})` : type}`;
}

function render(
	source: Table,
	index: number,
	seen: Set<string>,
	issues: HandoffIssue[],
): string {
	const path = `/tables/${index}`;
	const report = (key: string, reason: string) =>
		issues.push({ pointer: `${path}/${key}`, reason });
	if (!nameable(source.name) || source.name === "_migrations")
		report("name", "expected an ordinary, non-reserved table name");
	if (seen.has(source.name)) report("name", "duplicate table name");
	seen.add(source.name);
	if (source.type.kind !== "normal")
		report("type", `unsupported table type: ${source.type.kind}`);
	if (!source.schemafull)
		report("schemafull", "a SCHEMALESS table is not representable");
	if (source.drop) report("drop", "DROP cannot be preserved");
	for (const k of [
		"idKey",
		"idKeyNames",
		"view",
		"changefeed",
		"comment",
	] as const)
		if (source[k] !== undefined) report(k, `table ${k} cannot be preserved`);
	if (!Object.values(source.permissions).every((v) => v === false))
		report("permissions", "only NONE table permissions are supported");
	for (const key of ["indexes", "events"] as const)
		for (const [i, item] of source[key].entries())
			report(
				`${key}/${i}`,
				`${key} entry ${JSON.stringify(item.name)} cannot be preserved`,
			);
	if (
		source.define !== undefined &&
		source.define !==
			`DEFINE TABLE ${source.name} TYPE NORMAL SCHEMAFULL PERMISSIONS NONE`
	)
		report(
			"define",
			"table definition differs from its supported canonical form",
		);
	const fields = new Set<string>();
	const columns = source.fields.map((field, i) =>
		column(field, `${path}/fields/${i}`, fields, issues, source.name),
	);
	return `  table(${JSON.stringify(source.name)}, { ${columns.join(", ")} }).permissions("NONE")`;
}

function checkDocument(doc: SchemaDocument, issues: HandoffIssue[]) {
	for (const [key, kind] of Object.entries(unsupported)) {
		for (const index of doc[key as keyof typeof unsupported].keys())
			issues.push({
				pointer: `/${key}/${index}`,
				reason: `${kind} cannot be preserved`,
			});
	}
	for (const [index, d] of doc.diagnostics.entries())
		issues.push({
			pointer: `/diagnostics/${index}`,
			reason: `unresolved ${d.severity} ${d.code} at ${d.source}${d.span ? ` [${d.span.start}, ${d.span.end})` : ""}: ${d.reason}`,
			...(d.span && { span: d.span }),
		});
}

/** Validate the complete document and return a standalone ORM schema module.
 * No SQL, inferred expression or user-supplied source fragments are copied. */
export const handoffSchema = (
	input: unknown,
	source = "schema.v2.json",
): Effect.Effect<string, DocumentError | SchemaHandoffError> =>
	Effect.gen(function* () {
		const doc = yield* decodeDocument(input).pipe(
			Effect.mapError(
				(error) =>
					new DocumentError({ message: `${source}: ${error.message}` }),
			),
		);
		const digest = yield* Effect.tryPromise({
			try: async () =>
				crypto.subtle.digest(
					"SHA-256",
					new TextEncoder().encode(
						canonicalJson(semanticProjection({ ...doc })),
					),
				),
			catch: () =>
				new SchemaHandoffError({
					issues: [
						{
							pointer: "/semanticDigest",
							reason: "cannot compute SHA-256 over canonical document",
						},
					],
					message: `${source}#/semanticDigest: cannot compute SHA-256 over canonical document`,
				}),
		});
		const hex = Array.from(new Uint8Array(digest), (v) =>
			v.toString(16).padStart(2, "0"),
		).join("");
		const issues: HandoffIssue[] = [];
		if (doc.semanticDigest !== `sha256:${hex}`)
			issues.push({
				pointer: "/semanticDigest",
				reason: "digest mismatch; regenerate the document",
			});
		if (doc.tables.length === 0)
			issues.push({
				pointer: "/tables",
				reason: "expected at least one table",
			});
		const names = new Set<string>();
		const tables = doc.tables.map((entry, index) =>
			render(entry, index, names, issues),
		);
		checkDocument(doc, issues);
		if (issues.length)
			return yield* Effect.fail(
				new SchemaHandoffError({
					issues,
					message: issues
						.map((i) => `${source}#${i.pointer}: ${i.reason}`)
						.join("\n"),
				}),
			);
		return `import { table, t } from "surqlize";\n\nexport default [\n${tables.join(",\n")},\n];\n`;
	});
