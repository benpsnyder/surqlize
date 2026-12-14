import type { Effect, Types } from "effect";
import type { Surreal } from "surrealdb";
import type { QueryConnection } from "../../../src";
import { t, table } from "../../../src";
import {
	type AppliedMigration,
	type DiffOptions,
	type ExistingRows,
	type MigrateFailure,
	type MigrationPlan,
	Migrator,
	migrate,
	plan,
} from "../../../src/migrate";

const to = table("account", { displayName: t.string().was("username") });
const step = {
	kind: "rename-string",
	table: "account",
	from: "username",
	to: "displayName",
	phase: "copy",
} satisfies ExistingRows;
const options = { existingRows: step } satisfies DiffOptions;
type Assert<A extends true> = A;
export function proof(db: QueryConnection, preview: MigrationPlan) {
	const proposal = plan(db, [to], options);
	const apply = migrate(db, [to], options, preview);
	type Fx = ReturnType<typeof Migrator.migrate>;
	type Proof = [
		Assert<Types.Equals<typeof proposal, Promise<MigrationPlan>>>,
		Assert<Types.Equals<typeof apply, Promise<AppliedMigration | null>>>,
		Assert<Types.Equals<Effect.Success<Fx>, AppliedMigration | null>>,
		Assert<Types.Equals<Effect.Services<Fx>, Surreal>>,
		Assert<Types.Equals<Effect.Error<Fx>, MigrateFailure>>,
	];
	// @ts-expect-error no blanket approval
	void plan(db, [to], { existingRows: true });
	// @ts-expect-error one phase only
	void plan(db, [to], { existingRows: { ...step, phase: "all" } });
	// @ts-expect-error type conversion requires a separate authored migration
	void plan(db, [to], { existingRows: { ...step, kind: "convert" } });
	const missing = {
		kind: "rename-string",
		table: "account",
		to: "displayName",
		phase: "copy",
	} as const;
	// @ts-expect-error Explicit source required.
	void plan(db, [to], { existingRows: missing });
	// @ts-expect-error Existing row operations require an approved preview on the Promise port.
	void migrate(db, [to], options);
	// @ts-expect-error Existing row operations require an approved preview on the Effect port.
	Migrator.migrate([to], options);
	return [true, true, true, true, true] satisfies Proof;
}
