import { Effect } from "effect";
import { type CallFailure, Table } from "surrealdb";
import { verifiedServer } from "../utils/server-version";
import { type MigrateFailure, migratorOrmError, type Send } from "./errors";
import { type CurrentSchema, introspectWith } from "./introspect";

type Release = Effect.Effect<string | undefined, CallFailure>;

const stage = () =>
	migratorOrmError(
		"Stage the analyzer and full-text index separately. Create a new analyzer, switch the index, verify search and only then retire the old analyzer.",
	);

// The renderer and INFO each supply one definition per string. Keep quoted
// names intact and stop at COMMENT so prose cannot supply an index clause.
function words(statement: string): string[] {
	const tokens: string[] =
		statement.match(/`(?:[^`\\]|\\.)*`|⟨(?:[^⟩\\]|\\.)*⟩|[^\s;]+/gu) ?? [];
	const end = tokens.indexOf("COMMENT");
	return end < 0 ? tokens : tokens.slice(0, end);
}

function name(token: string | undefined) {
	if (!token) return undefined;
	if (token.startsWith("`") || token.startsWith("⟨"))
		return token.slice(1, -1).replace(/\\(.)/gu, "$1");
	return token;
}

function analyzer(statement: string) {
	if (!statement.startsWith("DEFINE ANALYZER ")) return undefined;
	const tokens = words(statement);
	return name(tokens[tokens[2] === "OVERWRITE" ? 3 : 2]);
}

function dependency(statement: string) {
	if (!statement.startsWith("DEFINE INDEX ")) return undefined;
	const tokens = words(statement);
	const on = tokens.indexOf("ON");
	const clause = tokens.indexOf("ANALYZER", on + 1);
	if (on < 0 || clause < 0) return undefined;
	const table = name(
		tokens[on + 1] === "TABLE" ? tokens[on + 2] : tokens[on + 1],
	);
	const using = name(tokens[clause + 1]);
	return table && using
		? { table, using, overwrite: tokens[2] === "OVERWRITE" }
		: undefined;
}

function changes(statements: readonly string[]) {
	const names = new Set(
		statements.map(analyzer).filter((value) => value !== undefined),
	);
	const tables = new Set<string>();
	const overwrites = new Set<string>();
	for (const statement of statements) {
		const index = dependency(statement);
		if (index?.overwrite) overwrites.add(index.table);
		if (index && names.has(index.using)) tables.add(index.table);
	}
	return { names, tables, overwrites };
}

function inUse(schema: CurrentSchema, names: ReadonlySet<string>) {
	const tables = new Set<string>();
	for (const table of Object.values(schema.tables)) {
		for (const statement of Object.values(table.indexes)) {
			const index = dependency(statement);
			if (index && names.has(index.using)) tables.add(table.name);
		}
	}
	return tables;
}

type Changes = ReturnType<typeof changes>;

function targets(
	schema: CurrentSchema,
	up: Changes,
	down: Changes,
	release: string | undefined,
) {
	const tables = inUse(schema, up.names);
	const supports = (floor: string) => verifiedServer(release, floor);
	if (!supports("4.0.0")) {
		for (const table of [...up.tables, ...down.tables]) tables.add(table);
	}
	// On 3.0.5 rolling back an in-place full-text rebuild can restore the
	// catalog while leaving the new terms in the previous index.
	if (!supports("3.1.6")) {
		for (const table of [...up.overwrites, ...down.overwrites])
			tables.add(table);
	}
	return [...tables].filter((table) => Object.hasOwn(schema.tables, table));
}

/**
 * A 3.x index builder reads the last committed analyzer. A failed build
 * can leave an unusable index even after the catalog rolls back. Changing
 * an analyzer in place can also leave the old terms on both 3.x and 4.x.
 * Check the inverse too, before removing a definition needed to restore it.
 */
export const checkSearch = (
	send: Send,
	forward: readonly string[],
	inverse: readonly string[],
	version?: Release,
	current?: CurrentSchema,
): Effect.Effect<readonly Table[], MigrateFailure> =>
	Effect.gen(function* () {
		const up = changes(forward);
		const down = changes(inverse);
		if (
			!up.names.size &&
			!down.names.size &&
			!up.overwrites.size &&
			!down.overwrites.size
		)
			return [];
		const schema = current ?? (yield* introspectWith(send));
		const release = version && (yield* version);
		const empty = targets(schema, up, down, release).map(
			(name) => new Table(name),
		);
		for (const target of empty) {
			const [rows] = yield* send("SELECT VALUE id FROM $target LIMIT 1;", {
				target,
			});
			if (!Array.isArray(rows) || rows.length)
				return yield* Effect.fail(stage());
		}
		return empty;
	});
