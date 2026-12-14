import { E as EntityKind, D as DefinableSchema, a as DatabaseEntity } from './entities-DGJHC9qL.cjs';
import { g as OrmError, a1 as QueryConnection } from './classes-CZFX-F68.cjs';
import { Effect } from 'effect';
import { CallFailure, RecordId, Surreal } from 'surrealdb';
import * as effect_Cause from 'effect/Cause';
import * as effect_Types from 'effect/Types';
import 'surrealdb/promise';

/**
 * Reducing `DEFINE` statements to a comparable form.
 *
 * A migration needs to answer one question: does what the schema says match
 * what the database has? Both sides are `DEFINE` statements, but they are
 * spelled differently — SurrealDB rewrites a definition when it stores it, and
 * fills in defaults that were never written.
 *
 * Rather than predict those rewrites, both sides are reduced to the same
 * canonical form and compared. Every rule below was found by writing a
 * statement, reading it back, and diffing the two; they are pinned in
 * tests/integration/canonical.test.ts so a change in SurrealDB surfaces as a
 * failing test rather than a migration that never converges.
 */
/**
 * Reduce a `DEFINE` statement to the form used for comparison.
 *
 * @param statement - A generated or stored `DEFINE` statement
 * @returns A canonical string, comparable with any other canonicalised statement
 */
declare function canonicalise(statement: string): string;
/** Whether two `DEFINE` statements define the same thing. */
declare function equivalent(a: string, b: string): boolean;

/**
 * An {@link OrmError} of no more particular kind, its `_tag` `"OrmError"`: an
 * answer of the database that is not the shape the migrator reads, such as a
 * row of the migrations table that is not a recorded migration.
 */
type MigratorOrmError = OrmError & {
    readonly _tag: "OrmError";
};
declare const MigrationModifiedError_base: new <A extends Record<string, any> = {}>(args: effect_Types.VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => effect_Cause.YieldableError & {
    readonly _tag: "MigrationModifiedError";
} & Readonly<A>;
/**
 * A recorded migration whose statements no longer match the checksum recorded
 * with them, so its `down` may not undo what ran. A rollback refuses it.
 */
declare class MigrationModifiedError extends MigrationModifiedError_base<{
    readonly message: string;
    /** The record of the migration, as the migrations table holds it. */
    readonly migration: {
        readonly id: unknown;
        readonly checksum: string;
    };
    /** The checksum of its `up` as it reads now. */
    readonly actual: string;
}> {
}
declare const IrreversibleMigrationError_base: new <A extends Record<string, any> = {}>(args: effect_Types.VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => effect_Cause.YieldableError & {
    readonly _tag: "IrreversibleMigrationError";
} & Readonly<A>;
/**
 * A recorded migration whose rollback would restore an access method whose key
 * the database hid. Its key cannot be recovered, so a rollback refuses it.
 */
declare class IrreversibleMigrationError extends IrreversibleMigrationError_base<{
    readonly message: string;
    /** The record of the migration, as the migrations table holds it. */
    readonly migration: {
        readonly id: unknown;
    };
    /** The access method the rollback would restore. */
    readonly access: string;
}> {
}
/** What reading the database's schema can fail with. */
type IntrospectFailure = CallFailure | MigratorOrmError;
/**
 * What planning, applying or listing migrations can fail with: the SDK's
 * failures of a call, and an `OrmError` when the database answers a shape the
 * migrator does not read, or the schema cannot be rendered.
 */
type MigrateFailure = CallFailure | MigratorOrmError;
/** What a rollback can fail with: those of a migration, and its two refusals. */
type RollbackFailure = MigrateFailure | MigrationModifiedError | IrreversibleMigrationError;

/** A table as the database currently has it, with its definitions verbatim. */
interface CurrentTable {
    generation?: number;
    name: string;
    /** The `DEFINE TABLE` statement SurrealDB reports. */
    definition: string;
    /** Each field's `DEFINE FIELD` statement, keyed by field path. */
    fields: Record<string, string>;
    /** Each index's `DEFINE INDEX` statement, keyed by index name. */
    indexes: Record<string, string>;
    /** Each event's `DEFINE EVENT` statement, keyed by event name. */
    events: Record<string, string>;
}
/** The database's current schema, as statements rather than parsed structures. */
interface CurrentSchema {
    tables: Record<string, CurrentTable>;
    /** Database-level definitions, keyed by kind and then by name. */
    entities: Record<EntityKind, Record<string, string>>;
}
/**
 * The table migrations are recorded in. Excluded from introspection so it never
 * shows up as drift against a schema that does not declare it.
 */
declare const MIGRATIONS_TABLE = "_migrations";
/**
 * Read the database's current schema.
 *
 * Definitions are kept as the statements SurrealDB reports rather than being
 * parsed into properties. Comparison happens through {@link canonicalise}, so
 * there is nothing to gain from taking them apart — and a parser would be one
 * more thing to keep in step with SurrealDB's output.
 *
 * @param surreal - A session already pointed at the target namespace and database
 * @returns Every table, with its fields, indexes and events
 */
declare function introspect$1(surreal: QueryConnection): Promise<CurrentSchema>;

/**
 * One reviewed 4.x rename of a required string column. Use copy, repoint
 * (only for the declared unique index), then retire. Keep both columns
 * synchronized between approvals or quiesce the writers. Each step has its
 * own transaction and inverse. Roll them back in reverse order.
 */
interface ExistingRows {
    readonly kind: "rename-string";
    readonly table: string;
    readonly from: string;
    readonly to: string;
    readonly phase: "copy" | "repoint" | "retire";
}

/** One change a migration makes, with the statements to apply and undo it. */
interface Change {
    kind: "table.create" | "table.modify" | "table.remove" | "field.create" | "field.modify" | "field.remove" | "field.rename" | "index.create" | "index.modify" | "index.remove" | "event.create" | "event.modify" | "event.remove" | "entity.create" | "entity.modify" | "entity.remove";
    /** What changed, e.g. `user` or `user.email`. */
    target: string;
    /** The statements that apply it. These are what runs, so they hold any key. */
    up: string[];
    /**
     * `up` in the form that is safe to print and to record: a signing key is
     * replaced by a placeholder, and everything else is as it is in `up`.
     */
    display: string[];
    down: string[];
}
/** The result of comparing a schema against a database. */
interface Diff {
    changes: Change[];
    /** Every `up` statement, in order. */
    up: string[];
    /** Every `display` statement, in the same order, for printing and recording. */
    display: string[];
    /** Every `down` statement, in reverse order. */
    down: string[];
}
/** How to treat things in the database that the schema does not mention. */
interface DiffOptions {
    /** Explicit 4.x phase. Review with plan and apply with migrate. */
    existingRows?: ExistingRows;
    /**
     * Drop tables and fields the schema no longer declares.
     *
     * Off by default: a schema is usually a partial view of a database, and
     * dropping whatever it does not mention destroys data. The CLI turns this on
     * explicitly.
     */
    removeMissing?: boolean;
}
/**
 * Compare a set of schemas against the database's current state.
 *
 * @param schemas - The tables and edges the schema declares
 * @param current - The database's current schema, from {@link introspect}
 * @param options - How to treat undeclared tables and fields
 * @returns The changes needed to bring the database in line
 */
declare function diff(definitions: (DefinableSchema | DatabaseEntity)[], current: CurrentSchema, options?: DiffOptions): Diff;

/** A migration that has been applied, as recorded in the database. */
interface AppliedMigration {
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
interface MigrationPlan extends Diff {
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
declare function plan$1(surreal: QueryConnection, schemas: (DefinableSchema | DatabaseEntity)[], options?: DiffOptions): Promise<MigrationPlan>;
/** Existing-row rewrites must carry their reviewed preview on both APIs. */
type Approval<O extends DiffOptions> = O extends {
    existingRows: NonNullable<DiffOptions["existingRows"]>;
} ? [expected: MigrationPlan] : [expected?: MigrationPlan];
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
declare function migrate$1<Options extends DiffOptions = DiffOptions>(surreal: QueryConnection, schemas: (DefinableSchema | DatabaseEntity)[], options?: Options, ...[expected]: Approval<Options>): Promise<AppliedMigration | null>;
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
declare function rollback$1(surreal: QueryConnection, expected?: AppliedMigration): Promise<AppliedMigration | null>;
/**
 * Every migration that has been applied, oldest first.
 *
 * @param surreal - A session pointed at the target namespace and database
 */
declare function applied$1(surreal: QueryConnection): Promise<AppliedMigration[]>;
/**
 * A digest of the statements a migration applied.
 *
 * Recorded so a rollback can tell that the history it is about to reverse is
 * the history that was written — an edited `up` means the `down` no longer
 * undoes it.
 */
declare function checksum(statements: string[]): string;
/**
 * Succeed if a recorded migration can be rolled back as it stands, and fail
 * with the reason it cannot otherwise.
 */
declare const rollbackable: (migration: AppliedMigration) => Effect.Effect<void, MigratorOrmError | MigrationModifiedError | IrreversibleMigrationError>;

/**
 * The migrator as Effects over the SDK's `Surreal` service.
 *
 * Each is the program the Promise function of the same name runs: here it
 * sends through the `Surreal` service a layer provides, and fails with the
 * SDK's tagged errors and the migrator's own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { Surreal } from "surrealdb";
 * import { Migrator } from "surqlize/migrate";
 *
 * const program = Migrator.migrate([user]).pipe(
 *   Effect.catchTag("MigrationModifiedError", () => Effect.succeed(null)),
 * );
 * Effect.runPromise(program.pipe(Effect.provide(Surreal.layerWebSocket(url))));
 * ```
 *
 * @module
 */

/**
 * Work out what a schema would change, without changing anything.
 *
 * @param schemas - The tables and edges the schema declares
 * @param options - How to treat undeclared tables and fields
 */
declare const plan: (schemas: (DefinableSchema | DatabaseEntity)[], options?: DiffOptions) => Effect.Effect<MigrationPlan, MigrateFailure, Surreal>;
/**
 * Bring the database in line with the schema, recording what was done. It
 * succeeds with the migration recorded, or `null` when nothing needed doing.
 *
 * @param schemas - The tables and edges the schema declares
 * @param options - How to treat undeclared tables and fields
 */
declare const migrate: <Options extends DiffOptions = DiffOptions>(schemas: (DefinableSchema | DatabaseEntity)[], options?: Options, ...[expected]: Approval<Options>) => Effect.Effect<AppliedMigration | null, MigrateFailure, Surreal>;
/**
 * Undo the most recent migration. It succeeds with the migration undone, or
 * `null` when there is no history, and fails with `MigrationModifiedError` or
 * `IrreversibleMigrationError` when the migration cannot be undone.
 */
declare const rollback: (expected?: AppliedMigration) => Effect.Effect<AppliedMigration | null, RollbackFailure, Surreal>;
/** Every migration that has been applied, oldest first. */
declare const applied: () => Effect.Effect<AppliedMigration[], MigrateFailure, Surreal>;
/** Read the database's current schema. */
declare const introspect: () => Effect.Effect<CurrentSchema, IntrospectFailure, Surreal>;

declare const effect_applied: typeof applied;
declare const effect_introspect: typeof introspect;
declare const effect_migrate: typeof migrate;
declare const effect_plan: typeof plan;
declare const effect_rollback: typeof rollback;
declare const effect_rollbackable: typeof rollbackable;
declare namespace effect {
  export { effect_applied as applied, effect_introspect as introspect, effect_migrate as migrate, effect_plan as plan, effect_rollback as rollback, effect_rollbackable as rollbackable };
}

export { type AppliedMigration, type Change, type CurrentSchema, type CurrentTable, type Diff, type DiffOptions, type ExistingRows, type IntrospectFailure, IrreversibleMigrationError, MIGRATIONS_TABLE, type MigrateFailure, MigrationModifiedError, type MigrationPlan, effect as Migrator, type MigratorOrmError, type RollbackFailure, applied$1 as applied, canonicalise, checksum, diff, equivalent, introspect$1 as introspect, migrate$1 as migrate, plan$1 as plan, rollback$1 as rollback };
