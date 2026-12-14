import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { type SchemaDocument, semanticDigest } from "effect-surrealkit/emitter";
import { handoffSchema } from "surqlize/surrealkit";

const doc: SchemaDocument = JSON.parse(
	readFileSync(
		new URL(
			"../../fixtures/surrealkit/handoff/fixture.v2.json",
			import.meta.url,
		),
		"utf8",
	),
);
const table = doc.tables[0]!;
const field = table.fields[0]!;
function signed(input: SchemaDocument) {
	return {
		...input,
		semanticDigest: semanticDigest({ ...input }, (text) =>
			createHash("sha256").update(text).digest("hex"),
		),
	};
}
const failure = (input: unknown) =>
	Effect.runPromise(Effect.flip(handoffSchema(input, "source.json")));

test("reject malformed inputs before conversion, including unknown nested keys", async () => {
	for (const input of [
		null,
		{ ...doc, version: 1 },
		{ ...doc, tables: [{ ...table, fields: [{ ...field, unknown: true }] }] },
	]) {
		const error = await failure(input);
		expect(error._tag).toBe("DocumentError");
		expect(error.message).toContain(
			"source.json: not a valid schema document v2",
		);
	}
});
test("verify semantic digest and independently check SQL evidence omitted from its projection", async () => {
	expect((await failure({ ...doc, tables: [] })).message).toContain(
		"source.json#/semanticDigest",
	);
	const changed = {
		...doc,
		tables: [
			{
				...table,
				define: "DEFINE TABLE other",
				fields: [{ ...field, define: "DEFINE FIELD other" }],
			},
		],
	};
	expect((await failure(signed(changed))).message).toContain(
		"/tables/0/fields/0/define",
	);
	expect(
		(
			await failure({
				...doc,
				tables: [{ ...table, define: "DEFINE TABLE other" }],
			})
		).message,
	).toContain("/tables/0/define");
});
test("return every loss at a stable document location, including a supplied source span", async () => {
	const input = signed({
		...doc,
		tables: [
			{
				...table,
				type: {
					kind: "relation",
					in: ["reading"],
					out: ["reading"],
					enforced: false,
					lightweight: false,
				},
				permissions: { ...table.permissions, select: true },
				fields: [
					{
						...field,
						kind: { kind: "record", tables: ["reading"] },
						readonly: true,
						permissions: { ...field.permissions, select: false },
					},
				],
				indexes: [
					{
						name: "by_city",
						columns: [["city"]],
						type: "unique",
						clause: "UNIQUE",
					},
				],
			},
			{
				...table,
				name: "summary",
				fields: [],
				view: { select: "SELECT * FROM reading" },
			},
		],
		functions: [
			{
				name: "fn::label",
				args: [],
				block: "{ RETURN 1; }",
				permissions: true,
			},
		],
		diagnostics: [
			{
				severity: "warning",
				code: "schema-loss",
				source: "schema/example.surql",
				span: { start: 20, end: 28 },
				reason: "unsupported field",
			},
		],
	});
	const error = await failure(input);
	expect(error._tag).toBe("SchemaHandoffError");
	if (error._tag !== "SchemaHandoffError") return;
	expect(error.issues.map((i) => i.pointer)).toEqual([
		"/tables/0/type",
		"/tables/0/permissions",
		"/tables/0/indexes/0",
		"/tables/0/fields/0/readonly",
		"/tables/0/fields/0/permissions",
		"/tables/0/fields/0/kind",
		"/tables/1/view",
		"/tables/1/define",
		"/functions/0",
		"/diagnostics/0",
	]);
	expect(error.issues.at(-1)?.span).toEqual({ start: 20, end: 28 });
	expect(error.message).toContain(
		"source.json#/diagnostics/0: unresolved warning schema-loss at schema/example.surql [20, 28)",
	);
	expect((await failure(input)).message).toBe(error.message);
});
test("do not collapse duplicate names, nested paths or explicit id keys", async () => {
	const input = signed({
		...doc,
		tables: [
			table,
			{
				...table,
				idKey: { kind: "int" },
				fields: [field, field, { ...field, path: ["x", "y"] }],
			},
		],
	});
	const error = await failure(input);
	for (const pointer of [
		"/tables/1/name",
		"/tables/1/idKey",
		"/tables/1/fields/1/path",
		"/tables/1/fields/2/path",
	])
		expect(error.message).toContain(pointer);
});

test("the Kit example exposes the event and relationship at their original paths", async () => {
	const input: unknown = JSON.parse(
		readFileSync(
			new URL(
				"../../fixtures/surrealkit/example/example.v2.json",
				import.meta.url,
			),
			"utf8",
		),
	);
	const error = await failure(input);
	expect(error.message).toContain("source.json#/tables/0/events/0");
	expect(error.message).toContain("source.json#/tables/2/type");
});
