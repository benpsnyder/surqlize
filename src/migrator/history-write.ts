import { Effect, Predicate } from "effect";
import { RecordId, type Table } from "surrealdb";
import { type MigrateFailure, migratorOrmError, type Send } from "./errors";
import { MIGRATIONS_TABLE } from "./introspect";
import type { AppliedMigration } from "./migrate";

export const HISTORY_MARKER = "__surqlize_head";
const marker = new RecordId(MIGRATIONS_TABLE, HISTORY_MARKER);

export interface HistorySnapshot {
	readonly head: AppliedMigration | null;
	readonly count: number;
	readonly revision: string | null;
}

type Entry = Omit<AppliedMigration, "id">;
type NewEntry = Entry & { ordinal: number; historyChecksum: string };

// Every writer, even on empty history, must contend on the same key. A new
// revision also detects an apply followed by an undo during a preview.
const begin = `BEGIN TRANSACTION;
LET $entries = (SELECT * FROM ${MIGRATIONS_TABLE} WHERE id != $marker ORDER BY ordinal DESC, appliedAt DESC);
LET $actual = (SELECT * FROM ONLY $marker);
IF array::len($entries) != $count OR $entries[0] != $head OR $actual != $metadata OR ($actual = NONE AND $entries[0].ordinal != NONE) {
 THROW "Migration history changed. Inspect the database and plan again."
};
UPSERT $marker CONTENT { revision: <string>rand::uuid(), count: $nextCount } RETURN NONE;`;

function sameStatements(value: unknown, expected: readonly string[]): boolean {
	return (
		Array.isArray(value) &&
		value.length === expected.length &&
		value.every((statement, i) => statement === expected[i])
	);
}

function acknowledged(
	value: unknown,
	expected: Entry,
): value is AppliedMigration & { id: RecordId } {
	return (
		Predicate.isObject(value) &&
		value.id instanceof RecordId &&
		value.id.table.name === MIGRATIONS_TABLE &&
		value.id.id !== HISTORY_MARKER &&
		value.appliedAt === expected.appliedAt &&
		value.checksum === expected.checksum &&
		value.ordinal === expected.ordinal &&
		value.historyChecksum === expected.historyChecksum &&
		sameStatements(value.up, expected.up) &&
		sameStatements(value.down, expected.down)
	);
}

function write(
	send: Send,
	snapshot: HistorySnapshot,
	statements: readonly string[],
	next: NewEntry | null,
	empty: readonly Table[],
): Effect.Effect<AppliedMigration, MigrateFailure> {
	const { head, count, revision } = snapshot;
	const action = next
		? `CREATE ONLY ${MIGRATIONS_TABLE} CONTENT $migration;`
		: "DELETE ONLY $target RETURN BEFORE;";
	// Recheck inside the transaction. A table can gain its first row after the preview.
	const guards = empty.map(
		(_, i) =>
			`IF array::len((SELECT VALUE id FROM $empty${i} LIMIT 1)) > 0 { THROW "Stage the analyzer and full-text index separately. The table is no longer empty." };`,
	);
	const text = [
		begin,
		...guards,
		...statements,
		action,
		"COMMIT TRANSACTION;",
	].join("\n");
	return Effect.gen(function* () {
		const answers = yield* send(text, {
			...Object.fromEntries(empty.map((table, i) => [`empty${i}`, table])),
			marker,
			count,
			metadata: revision === null ? undefined : { id: marker, count, revision },
			head: head ?? undefined,
			nextCount: count + (next ? 1 : -1),
			...(next ? { migration: next } : { target: head?.id }),
		});
		// The framed query ends with the changed row, then COMMIT's empty slot.
		const row = answers.at(-2);
		const expected = next ?? head;
		if (
			!expected ||
			answers.at(-1) !== undefined ||
			!acknowledged(row, expected) ||
			(!next && !row.id.equals(head?.id))
		) {
			return yield* Effect.fail(
				migratorOrmError(
					"Missing or mismatched migration acknowledgement. Inspect the history before retrying.",
				),
			);
		}
		return row;
	});
}

export const applyHistory = (
	send: Send,
	snapshot: HistorySnapshot,
	next: NewEntry,
	statements: readonly string[],
	empty: readonly Table[] = [],
) => write(send, snapshot, statements, next, empty);

export const undoHistory = (
	send: Send,
	snapshot: HistorySnapshot & { readonly head: AppliedMigration },
	empty: readonly Table[] = [],
) => write(send, snapshot, snapshot.head.down, null, empty);
