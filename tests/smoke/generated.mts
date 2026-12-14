import type { Effect, Scope } from "effect";
import { type Orm, type QueryConnection, type Store, t, table } from "surqlize";
import {
	makeStore,
	orm,
	type QueryFailure,
	type StoreCapability,
} from "surqlize/effect";
import { type MigrationPlan, plan } from "surqlize/migrate";
import { fromTable } from "surqlize/surrealkit";
import type { Surreal } from "surrealdb";
import { ViewerTable } from "./members/viewer.js";
import type { Equal, Expect } from "./type-check.mjs";

const viewer = fromTable(ViewerTable);
declare const connection: QueryConnection;
// @ts-expect-error generated tables retain their Kit owner in the built declarations
await plan(connection, [viewer]);
const local = table("local_viewer", { name: t.string() });
const migration = plan(connection, [local]);
export type Planned = Expect<Equal<typeof migration, Promise<MigrationPlan>>>;

const db = orm(viewer);
const selected = db.select("viewer").return((row) => ({ name: row.name }));
const result = db.execute(selected);
const store = makeStore(db);

export type Selected = Expect<
	Equal<typeof result, Effect.Effect<{ name: string }[], QueryFailure, Surreal>>
>;
export type Stored = Expect<
	Equal<
		typeof store,
		Effect.Effect<
			Store<Orm<[typeof viewer]>>,
			never,
			Surreal | StoreCapability | Scope.Scope
		>
	>
>;

// @ts-expect-error Unknown table.
db.select("missing");
// @ts-expect-error The generated viewer name is a string.
db.create("viewer").content({ name: 3 });
// @ts-expect-error Unknown field in the projection callback.
db.select("viewer").return((row) => ({ missing: row.missing }));
