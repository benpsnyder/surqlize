import { Clock, Effect, Predicate } from "effect";
import { type CallFailure, RecordId } from "surrealdb";
import type { QueryConnection } from "../query/request";
import type { DefinableSchema } from "../schema/ddl/define";
import type { DatabaseEntity } from "../schema/ddl/entities";
import { requireLocalDefinitions } from "../schema/ddl/ownership";
import { verifiedServer } from "../utils/server-version";
import { type Diff, type DiffOptions, diff, sequenceRollback } from "./diff";
import {
	attempt,
	IrreversibleMigrationError,
	type MigrateFailure,
	MigrationModifiedError,
	type MigratorOrmError,
	migratorOrmError,
	type RollbackFailure,
	type Send,
	sendThrough,
	serverVersion,
} from "./errors";
import { requirePriorStep } from "./existing-rows";
import {
	applyHistory,
	HISTORY_MARKER,
	type HistorySnapshot,
	undoHistory,
} from "./history-write";
import {
	type CurrentSchema,
	introspectWith,
	MIGRATIONS_TABLE,
} from "./introspect";
import { checkSearch } from "./search";
import { unrestorableAccess } from "./secrets";

/** A migration that has been applied, as recorded in the database. */
export interface AppliedMigration {
	/** When it ran, and what makes it unique: the record SurrealDB stored it as. */
	id: RecordId | string;
	appliedAt: string;
	/** Present together on entries recorded in application order since alpha.7. */
	ordinal?: number;
	historyChecksum?: string;
	/**
	 * The statements that were run, in the form `plan()` reports as `display`: a
	 * signing key is replaced by a placeholder, never recorded.
	 */
	up: string[];
	/** The statements that undo them. */
	down: string[];
	/** A digest of `up` as recorded, so a tampered history can be detected. */
	checksum: string;
}

/** What `plan()` worked out needs doing. */
export interface MigrationPlan extends Diff {
	/** The history used to produce this preview, including an empty history. */
	readonly history: {
		readonly revision: string | null;
		readonly count: number;
		readonly headId: string | null;
	};
	/** Whether there is anything to apply. */
	hasChanges: boolean;
}

/**
 * Work out what a schema would change, without changing anything.
 *
 * @param surreal - A session pointed at the target namespace and database
 * @param schemas - The tables and edges the schema declares
 * @param options - How to treat undeclared tables and fields
 */
export function plan(
	surreal: QueryConnection,
	schemas: (DefinableSchema | DatabaseEntity)[],
	options: DiffOptions = {},
): Promise<MigrationPlan> {
	return Effect.runPromise(planWith(sendThrough(surreal), schemas, options));
}

/** Existing-row rewrites must carry their reviewed preview on both APIs. */
export type Approval<O extends DiffOptions> = O extends {
	existingRows: NonNullable<DiffOptions["existingRows"]>;
}
	? [expected: MigrationPlan]
	: [expected?: MigrationPlan];

/**
 * Bring the database in line with the schema, recording what was done.
 *
 * The changes and the history entry commit in one transaction. After a lost
 * reply, read the schema and history before deciding whether to apply again.
 *
 * @param surreal - A session pointed at the target namespace and database
 * @param schemas - The tables and edges the schema declares
 * @param options - How to treat undeclared tables and fields
 * @param expected - A reviewed preview, required for existing-row changes. A changed plan is refused.
 * @returns The migration that was recorded, or null when nothing needed doing
 */
export function migrate<Options extends DiffOptions = DiffOptions>(
	surreal: QueryConnection,
	schemas: (DefinableSchema | DatabaseEntity)[],
	options?: Options,
	...[expected]: Approval<Options>
): Promise<AppliedMigration | null> {
	return Effect.runPromise(
		migrateWith(
			sendThrough(surreal),
			schemas,
			options,
			expected,
			serverVersion(surreal),
		),
	);
}

/**
 * Undo the most recent migration.
 *
 * Refuses when undoing it would restore an access method whose key the database
 * hid: the key cannot be recovered, and restoring the text the database reports
 * would set it to a value anyone can sign a token with.
 *
 * @param surreal - A session pointed at the target namespace and database
 * @param expected - The optional history entry the caller approved for reversal
 * @returns The migration that was undone, or null when there is no history
 */
export function rollback(
	surreal: QueryConnection,
	expected?: AppliedMigration,
): Promise<AppliedMigration | null> {
	return Effect.runPromise(
		rollbackWith(sendThrough(surreal), expected, serverVersion(surreal)),
	);
}

/**
 * Every migration that has been applied, oldest first.
 *
 * @param surreal - A session pointed at the target namespace and database
 */
export function applied(surreal: QueryConnection): Promise<AppliedMigration[]> {
	return Effect.runPromise(appliedWith(sendThrough(surreal)));
}

/** {@link plan}, sending through `send`. */
export const planWith = (
	send: Send,
	schemas: (DefinableSchema | DatabaseEntity)[],
	options: DiffOptions = {},
): Effect.Effect<MigrationPlan, MigrateFailure> =>
	Effect.gen(function* () {
		yield* attempt(() => requireLocalDefinitions(schemas));
		const { snapshot } = yield* historyWith(send);
		const current = yield* introspectWith(send);
		return yield* planAgainst(current, schemas, options, snapshot);
	});

const planAgainst = (
	current: CurrentSchema,
	schemas: (DefinableSchema | DatabaseEntity)[],
	options: DiffOptions,
	snapshot: HistorySnapshot,
) =>
	Effect.map(
		attempt(() => {
			const result = diff(schemas, current, options);
			const op = options.existingRows;
			if (op) requirePriorStep(current.tables[op.table], op, snapshot.head?.up);
			return result;
		}),
		(result) => ({
			...result,
			hasChanges: result.up.length > 0,
			history: {
				revision: snapshot.revision,
				count: snapshot.count,
				headId: snapshot.head === null ? null : String(snapshot.head.id),
			},
		}),
	);

const changed = () =>
	migratorOrmError(
		"Migration preview changed. Inspect the database and plan again.",
	);

function matchesPlan(pending: MigrationPlan, expected: MigrationPlan) {
	return (
		pending.history.revision === expected.history?.revision &&
		pending.history.count === expected.history.count &&
		pending.history.headId === expected.history.headId &&
		JSON.stringify([pending.up, pending.down]) ===
			JSON.stringify([expected.up, expected.down])
	);
}

function matchesEntry(actual: AppliedMigration, expected: AppliedMigration) {
	const fields = (entry: AppliedMigration) => [
		String(entry.id),
		entry.appliedAt,
		entry.up,
		entry.down,
		entry.checksum,
		entry.ordinal,
		entry.historyChecksum,
	];
	return JSON.stringify(fields(actual)) === JSON.stringify(fields(expected));
}

const reviewedExistingRows = (
	expected?: MigrationPlan,
	version?: Effect.Effect<string | undefined, CallFailure>,
) =>
	Effect.gen(function* () {
		const release = version ? yield* version : undefined;
		if (
			!expected ||
			!verifiedServer(release, "4.0.0") ||
			!/^(?:surrealdb-)?4\./.test(release ?? "")
		)
			return yield* Effect.fail(
				migratorOrmError(
					"Existing rows require a reviewed preview and a 4.x server",
				),
			);
	});

/** {@link migrate}, sending through `send`. Capture the revision before reading the schema. */
export const migrateWith = (
	send: Send,
	schemas: (DefinableSchema | DatabaseEntity)[],
	options: DiffOptions = {},
	expected?: MigrationPlan,
	version?: Effect.Effect<string | undefined, CallFailure>,
): Effect.Effect<AppliedMigration | null, MigrateFailure> =>
	Effect.gen(function* () {
		yield* attempt(() => requireLocalDefinitions(schemas));
		const { snapshot, entries } = yield* historyWith(send);
		if (!entries.every(validForwardChecksum))
			return yield* Effect.fail(
				migratorOrmError(
					"Migration history has been modified since it was applied. Reconcile it before continuing.",
				),
			);
		const current = yield* introspectWith(send);
		const pending = yield* planAgainst(current, schemas, options, snapshot);
		if (expected && !matchesPlan(pending, expected))
			return yield* Effect.fail(changed());
		if (!pending.hasChanges) return null;
		if (options.existingRows) yield* reviewedExistingRows(expected, version);
		const empty = yield* checkSearch(
			send,
			pending.up,
			pending.down,
			version,
			current,
		);
		if (snapshot.revision === null && snapshot.count === 0)
			yield* ensureMigrationsTable(send);
		const ordinal = (snapshot.head?.ordinal ?? 0) + 1;
		if (!Number.isSafeInteger(ordinal))
			return yield* Effect.fail(invalidOrder());
		const now = yield* Clock.currentTimeMillis;
		const entry = {
			ordinal,
			appliedAt: new Date(now).toISOString(),
			up: pending.display,
			down: pending.down,
			checksum: checksum(pending.display),
		};
		return yield* applyHistory(
			send,
			snapshot,
			{ ...entry, historyChecksum: historyChecksum(entry) },
			pending.up,
			empty,
		);
	});

/** Older clients recorded only a wall-clock timestamp. */
export const checkOrder = (history: readonly AppliedMigration[]) =>
	history.length > 1 && history.at(-1)?.ordinal === undefined
		? Effect.fail(invalidOrder())
		: Effect.void;

/** {@link rollback}, sending through `send`. */
export const rollbackWith = (
	send: Send,
	expected?: AppliedMigration,
	version?: Effect.Effect<string | undefined, CallFailure>,
): Effect.Effect<AppliedMigration | null, RollbackFailure> =>
	Effect.gen(function* () {
		const { entries, snapshot } = yield* historyWith(send);
		const last = snapshot.head;
		if (expected && (!last || !matchesEntry(last, expected)))
			return yield* Effect.fail(changed());
		if (!last) return null;
		yield* checkOrder(entries);
		yield* rollbackable(last);
		const empty = yield* checkSearch(send, last.down, [], version);
		return yield* undoHistory(send, { ...snapshot, head: last }, empty);
	});

/** {@link applied}, sending through `send`. */
export const appliedWith = (
	send: Send,
): Effect.Effect<AppliedMigration[], MigrateFailure> =>
	Effect.map(historyWith(send), ({ entries }) => entries);

const historyWith = (send: Send) =>
	Effect.gen(function* () {
		const [rows] = yield* send(
			`SELECT * FROM ${MIGRATIONS_TABLE} ORDER BY ordinal ASC, appliedAt ASC;`,
		).pipe(
			Effect.catchTag("SurrealNotFoundError", (error) =>
				error.details?.kind === "Table" &&
				error.details.details.name === MIGRATIONS_TABLE
					? Effect.succeed([[]])
					: Effect.fail(error),
			),
		);
		return yield* appliedMigrations(rows ?? []);
	});

/**
 * A digest of the statements a migration applied.
 *
 * Recorded so a rollback can tell that the history it is about to reverse is
 * the history that was written — an edited `up` means the `down` no longer
 * undoes it.
 */
export function checksum(statements: string[]): string {
	const input = statements.join("\n");
	// FNV-1a: enough to catch an edited record, and needs no crypto import, which
	// would make this module unusable in a browser.
	let hash = 0x811c9dc5;

	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}

	return hash.toString(16).padStart(8, "0");
}

/** Create the migrations table if it is not there yet. */
const ensureMigrationsTable = (send: Send) =>
	send(`DEFINE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} SCHEMALESS;`);

/** Detect accidental edits to the inverse and ordering as well as the forward text.
 * The existing `checksum(up)` remains usable on both formats. */
export function historyChecksum(
	entry: Pick<AppliedMigration, "appliedAt" | "up" | "down" | "ordinal">,
): string {
	return checksum([
		JSON.stringify([entry.ordinal, entry.appliedAt, entry.up, entry.down]),
	]);
}

/**
 * Throw if a recorded migration cannot be rolled back as it stands.
 *
 * Exported for the CLI, which checks before it shows what a rollback would run.
 *
 * @throws {MigrationModifiedError} If its statements no longer match its checksum
 * @throws {IrreversibleMigrationError} If it would restore a hidden access key
 */
export function assertRollbackable(migration: AppliedMigration): void {
	const refused = refusal(migration);
	if (refused !== undefined) throw refused;
}

/**
 * Succeed if a recorded migration can be rolled back as it stands, and fail
 * with the reason it cannot otherwise.
 */
export const rollbackable = (
	migration: AppliedMigration,
): Effect.Effect<
	void,
	MigratorOrmError | MigrationModifiedError | IrreversibleMigrationError
> =>
	Effect.suspend(() => {
		const refused = refusal(migration);
		return refused === undefined ? Effect.void : Effect.fail(refused);
	});

/** Why a recorded migration cannot be rolled back, if it cannot. */
function refusal(
	migration: AppliedMigration,
):
	| MigratorOrmError
	| MigrationModifiedError
	| IrreversibleMigrationError
	| undefined {
	const actual = checksum(migration.up);
	if (actual !== migration.checksum) {
		return new MigrationModifiedError({
			message:
				`Migration ${migration.id} has been modified since it was applied ` +
				`(expected checksum ${migration.checksum}, got ${actual}). ` +
				"Rolling it back would not undo what actually ran.",
			migration,
			actual,
		});
	}

	// Older histories recorded a destructive inverse instead of a refusal.
	if (
		migration.down.some(
			(line) =>
				line === sequenceRollback ||
				/^\s*(?:DEFINE|REMOVE)\s+SEQUENCE\b/i.test(line),
		)
	)
		return migratorOrmError(
			"Cannot roll back a sequence. Its current counter is unavailable. Recover from a verified backup.",
		);

	// Read from `down` whatever the migration's age: one written before keys were
	// hidden holds the text the database reports, one written since holds a note.
	const hidden = unrestorableAccess(migration.down);
	if (hidden === undefined) return undefined;

	return new IrreversibleMigrationError({
		message:
			`Migration ${migration.id} cannot be rolled back: it would restore the ` +
			`access method ${hidden}, and its keys cannot be read from the database. ` +
			"Restoring it from what the database reports would set its key to the " +
			"text [REDACTED], which anyone can sign a token with. Recreate it by " +
			`hand with a key of your own, then delete this migration from ${MIGRATIONS_TABLE}.`,
		migration,
		access: hidden,
	});
}

const isStrings = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

const invalidOrder = () =>
	migratorOrmError(
		`Cannot determine migration order. Inspect ${MIGRATIONS_TABLE} and reconcile the history with a verified backup before rollback.`,
	);

function markerId(id: unknown) {
	return id instanceof RecordId
		? id.table.name === MIGRATIONS_TABLE && id.id === HISTORY_MARKER
		: id === `${MIGRATIONS_TABLE}:${HISTORY_MARKER}`;
}

type History = { entries: AppliedMigration[]; snapshot: HistorySnapshot };

function historyRevision(
	row: Record<string, unknown>,
	count: number,
	revision: string | null,
): Effect.Effect<string, MigratorOrmError> {
	if (
		revision !== null ||
		Object.keys(row).length !== 3 ||
		typeof row.revision !== "string" ||
		row.revision.length === 0 ||
		row.count !== count
	)
		return Effect.fail(invalidOrder());
	return Effect.succeed(row.revision);
}

function follows(
	previous: AppliedMigration | undefined,
	entry: AppliedMigration,
): boolean {
	if (entry.ordinal !== undefined)
		return entry.ordinal === (previous?.ordinal ?? 0) + 1;
	return (
		previous === undefined ||
		(previous.ordinal === undefined && previous.appliedAt < entry.appliedAt)
	);
}

/** A revision marks every atomic change. Its count catches a later legacy writer. */
const appliedMigrations = (
	rows: unknown,
): Effect.Effect<History, MigratorOrmError> =>
	Effect.gen(function* () {
		if (!Array.isArray(rows))
			return yield* Effect.fail(
				migratorOrmError(
					`Expected the rows of ${MIGRATIONS_TABLE}, got ${typeof rows}`,
				),
			);
		const entries: AppliedMigration[] = [];
		let revision: string | null = null;
		for (const [index, row] of rows.entries()) {
			if (Predicate.isObject(row) && markerId(row.id)) {
				revision = yield* historyRevision(row, rows.length - 1, revision);
				continue;
			}
			const item = yield* migrationRow(row, index);
			if (!follows(entries.at(-1), item))
				return yield* Effect.fail(invalidOrder());
			entries.push(item);
		}
		const head = entries.at(-1) ?? null;
		if (revision === null && head?.ordinal !== undefined)
			return yield* Effect.fail(invalidOrder());
		return { entries, snapshot: { head, count: entries.length, revision } };
	});

function validForwardChecksum(entry: AppliedMigration): boolean {
	return checksum(entry.up) === entry.checksum;
}

function migrationRow(
	value: unknown,
	index: number,
): Effect.Effect<AppliedMigration, MigratorOrmError> {
	const invalid = () =>
		Effect.fail(
			migratorOrmError(
				`Row ${index} of ${MIGRATIONS_TABLE} is not a recorded migration`,
			),
		);
	if (!Predicate.isObject(value)) return invalid();
	const {
		id,
		appliedAt,
		up,
		down,
		checksum,
		ordinal,
		historyChecksum: digest,
	} = value;
	if (
		!(id instanceof RecordId || typeof id === "string") ||
		typeof appliedAt !== "string" ||
		!isStrings(up) ||
		!isStrings(down) ||
		typeof checksum !== "string"
	)
		return invalid();
	const entry = { id, appliedAt, up, down, checksum };
	if (ordinal === undefined && digest === undefined)
		return Effect.succeed(entry);
	if (
		typeof ordinal !== "number" ||
		!Number.isSafeInteger(ordinal) ||
		ordinal < 1 ||
		typeof digest !== "string"
	)
		return Effect.fail(invalidOrder());
	const numbered = { ...entry, ordinal, historyChecksum: digest };
	if (historyChecksum(numbered) !== digest || !validForwardChecksum(numbered))
		return Effect.fail(
			migratorOrmError(
				`Migration ${id} has been modified since it was applied. Verify the history before continuing.`,
			),
		);
	return Effect.succeed(numbered);
}
