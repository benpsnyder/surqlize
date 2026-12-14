import { OrmError } from "../error";
import {
	type DefinableSchema,
	defineField,
	defineTable,
} from "../schema/ddl/define";
import { flattenFields } from "../schema/ddl/flatten";
import { defineIndex } from "../schema/ddl/index-ddl";
import { equivalent } from "./canonical";
import type { Diff } from "./diff";
import type { CurrentTable } from "./introspect";

/**
 * One reviewed 4.x rename of a required string column. Use copy, repoint
 * (only for the declared unique index), then retire. Keep both columns
 * synchronized between approvals or quiesce the writers. Each step has its
 * own transaction and inverse. Roll them back in reverse order.
 */
export interface ExistingRows {
	readonly kind: "rename-string";
	readonly table: string;
	readonly from: string;
	readonly to: string;
	readonly phase: "copy" | "repoint" | "retire";
}

function requireStep(value: unknown, reason: string): asserts value {
	if (!value) throw new OrmError(`Existing-row rename: ${reason}`);
}
const simple = (name: string) =>
	typeof name === "string" && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name);
const copy = (table: string, from: string, to: string) =>
	`UPDATE ${table} SET ${to} = ${from} RETURN NONE;`;
const empty = (): Diff => ({ changes: [], up: [], down: [], display: [] });
function step(options: ExistingRows, up: string[], down: string[]): Diff {
	const { table, from, to, phase } = options;
	const kind = phase === "repoint" ? "index.modify" : "field.rename";
	return {
		up,
		down,
		display: up,
		changes: [
			{
				kind,
				target: `${table}.${from} -> ${to} (${phase})`,
				up,
				down,
				display: up,
			},
		],
	};
}

function validateColumns(
	schema: DefinableSchema,
	current: CurrentTable,
	op: ExistingRows,
) {
	const { from, to, table } = op;
	const fields = flattenFields(schema.fields).filter(
		(field) => field.name !== "id",
	);
	const field = fields[0];
	requireStep(
		fields.length === 1 &&
			field?.name === to &&
			field.ddl.previousNames?.includes(from),
		"declare one target with .was(source)",
	);
	requireStep(
		Object.keys(current.fields).every((name) => name === from || name === to),
		"unexpected stored fields",
	);
	const existing = current.fields[from] ?? current.fields[to];
	requireStep(existing, "missing source");
	const grants = existing.split(" PERMISSIONS ")[1];
	requireStep(
		grants &&
			/^(?:(?:FOR|select|create|update|delete|FULL|NONE|,| )+)$/.test(grants),
		"custom grant expressions require separate review",
	);
	const ddl = (name: string) =>
		`DEFINE FIELD ${name} ON ${table} TYPE string PERMISSIONS ${grants}`;
	requireStep(
		equivalent(defineField(table, field), ddl(to)),
		"only a required string with the same simple permissions can be renamed",
	);
	for (const name of [from, to]) {
		const stored = current.fields[name];
		requireStep(
			stored === undefined || stored === ddl(name),
			"unsupported stored type, default or permissions",
		);
	}
	return ddl;
}

function validateIndex(
	schema: DefinableSchema,
	current: CurrentTable,
	op: ExistingRows,
) {
	const { from, to, table } = op;
	const indexes = Object.entries(schema.ddl.indexes ?? {});
	requireStep(
		indexes.length === Object.keys(current.indexes).length &&
			indexes.length <= 1,
		"declare the existing unique index",
	);
	const index = indexes[0];
	if (!index) return;
	const [name, spec] = index;
	requireStep(
		simple(name) &&
			!spec.concurrently &&
			spec.unique &&
			spec.fields?.length === 1 &&
			spec.fields[0] === to,
		"only a synchronous single-column unique index is supported",
	);
	const ddl = (field: string) =>
		`DEFINE INDEX ${name} ON ${table} FIELDS ${field} UNIQUE`;
	requireStep(
		equivalent(defineIndex(table, { name, ...spec }), ddl(to)),
		"index options changed",
	);
	const stored = current.indexes[name];
	requireStep(
		stored === ddl(from) || stored === ddl(to),
		"unexpected index definition",
	);
	return {
		name,
		ddl,
		moved: stored === ddl(to),
		move: (field: string) =>
			defineIndex(
				table,
				{ name, fields: [field], unique: true },
				{ overwrite: true },
			),
	};
}
/** Every stage independently protects the catalog and both values, including on undo. */
export function existingRowsDiff(
	schema: DefinableSchema,
	current: CurrentTable,
	op: ExistingRows,
): Diff {
	const { table, from, to, phase } = op;
	requireStep(
		["copy", "repoint", "retire"].includes(phase) &&
			op.kind === "rename-string" &&
			simple(table) &&
			simple(from) &&
			simple(to) &&
			from !== to &&
			from !== "id" &&
			to !== "id",
		"invalid names or operation",
	);
	requireStep(
		typeof current?.generation === "number" &&
			Number.isSafeInteger(current.generation) &&
			current.generation >= 0 &&
			!Object.hasOwn(schema._fields, "id") &&
			schema.tb === table &&
			schema.ddl.schemafull !== false &&
			equivalent(defineTable(schema), current.definition),
		"requires the matching 4.x SCHEMAFULL table",
	);
	requireStep(
		!Object.keys(current.events).length &&
			!Object.keys(schema.ddl.events ?? {}).length,
		"events require a custom data migration",
	);
	const field = validateColumns(schema, current, op);
	const index = validateIndex(schema, current, op);
	const hasSource = Object.hasOwn(current.fields, from);
	const hasTarget = Object.hasOwn(current.fields, to);
	const guard = (state: "before" | "after" | "both", indexed: string) => {
		const columns =
			state === "both" ? [from, to] : [state === "before" ? from : to];
		const fields = Object.fromEntries(
			columns.map((name) => [name, field(name)]),
		);
		const indexes = index ? { [index.name]: index.ddl(indexed) } : {};
		const catalog = `(INFO FOR TABLE ${table})`;
		return `IF ${catalog}.migrations.progress IS NOT NONE OR (INFO FOR DB).tables.${table} != ${JSON.stringify(current.definition)} OR ${catalog}.fields != ${JSON.stringify(fields)} OR ${catalog}.indexes != ${JSON.stringify(indexes)} OR ${catalog}.events != {} { THROW "Rename catalog changed" };`;
	};
	const check = (bad: string) =>
		`IF array::len((SELECT VALUE id FROM ${table} WHERE ${bad} LIMIT 1)) > 0 { THROW "Rename would lose data" };`;
	const equal = check(
		`!type::is_string(${from}) OR !type::is_string(${to}) OR ${from} != ${to}`,
	);
	// A transform can only see $value, never a sibling. The transient
	// seed cannot escape the transaction: copy every row and check exact
	// equality before either the schema or its history becomes visible.
	const add = (a: string, b: string) => [
		check(`!type::is_string(${a}) OR ${b} IS NOT NONE`),
		`${field(b)} MIGRATE EXISTING ROWS AS rename_${b}_${current.generation} USING "";`,
		copy(table, a, b),
		equal,
	];
	const drop = (name: string) => [
		equal,
		`REMOVE FIELD ${name} ON TABLE ${table};`,
	];
	if (!hasSource) {
		requireStep(
			!index || index.moved,
			"index still refers to a removed column",
		);
		return empty();
	}
	if (phase === "copy") {
		if (hasTarget) return empty();
		requireStep(!index?.moved, "index moved before copy");
		return step(
			op,
			[guard("before", from), ...add(from, to)],
			[guard("both", from), ...drop(to)],
		);
	}
	requireStep(hasTarget, "copy the values first");
	if (phase === "repoint") {
		if (!index || index.moved) return empty();
		return step(
			op,
			[guard("both", from), equal, index.move(to)],
			[guard("both", to), equal, index.move(from)],
		);
	}
	requireStep(
		phase === "retire" && (!index || index.moved),
		"repoint the index before retiring the source",
	);
	return step(
		op,
		[guard("both", to), ...drop(from)],
		[guard("after", to), ...add(to, from)],
	);
}

// Two independently declared fields must never be mistaken for an approved
// partially completed rename, even if they happen to hold the same values.
export function requirePriorStep(
	current: CurrentTable | undefined,
	op: ExistingRows,
	up: readonly string[] | undefined,
) {
	const { from, to, table } = op;
	if (!current?.fields[from] || !current.fields[to]) return;
	const index = Object.keys(current.indexes)[0];
	const moved =
		index &&
		defineIndex(
			table,
			{ name: index, fields: [to], unique: true },
			{ overwrite: true },
		);
	const switching =
		moved &&
		current.indexes[index] ===
			`DEFINE INDEX ${index} ON ${table} FIELDS ${to} UNIQUE`;
	requireStep(
		up?.includes(switching ? moved : copy(table, from, to)),
		"both columns exist without a matching approved step",
	);
}
