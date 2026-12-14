import { Effect, Schema, type Types } from "effect";
import { make } from "effect-surrealkit/client";
import { create, param } from "effect-surrealkit/statement";
import { fn, orm, t } from "surqlize";
import { orm as effectOrm } from "surqlize/effect";
import { fromTable } from "surqlize/surrealkit";
import type {
	CallFailure,
	Capability,
	Connection,
	Session,
	Surreal,
	SurrealDecodeError,
	Transaction,
	TransactionHandle,
} from "surrealdb";
import type { PromiseSession, SurrealClient } from "surrealdb/promise";
import { ViewerCreate, ViewerTable } from "./members/viewer.js";

type Assert<A extends true> = A;
interface Lookup {
	readonly lookup: unique symbol;
}
declare const service: Surreal["Service"];
declare const connection: Connection;
declare const session: Session;
declare const decoder: Schema.Codec<number, string, Lookup>;
const decoded = session.run("fn::number", [], { decoder });
const raw = connection.run("fn::number", []);
const typed = service.run("fn::number", [], { decoder: Schema.Number });
export type ServiceChecks = [
	Assert<Types.Equals<Effect.Services<typeof decoded>, Lookup>>,
	Assert<Types.Equals<Effect.Success<typeof decoded>, number>>,
	Assert<
		Types.Equals<Effect.Error<typeof decoded>, CallFailure | SurrealDecodeError>
	>,
	Assert<Types.Equals<Effect.Error<typeof raw>, CallFailure>>,
	Assert<Types.Equals<Effect.Success<typeof typed>, number>>,
];
declare const extra: PromiseSession<Lookup>;
await extra.run("fn::number", [], { decoder });
declare const client: SurrealClient<Capability.Live | Capability.Transactions>;
// @ts-expect-error Absent decoder service.
await client.run("fn::number", [], { decoder });
await client.run("fn::number", [], { decoder: Schema.Number });
const table = fromTable(ViewerTable);
const insert = create(ViewerTable)
	.content(param("item", ViewerCreate))
	.build("insert");
const db = orm(client, table);
const greet = fn("greet", [t.string()], t.string());
const rootResult = db.run(greet, ["world"]);
export type RootResult = Assert<
	Types.Equals<typeof rootResult, Promise<string>>
>;
await db.withSignal(undefined).validated().run(greet, ["world"]);
make(client);
const program = effectOrm(table);
export function region<R>(tx: TransactionHandle<R>) {
	const reading = program.execute(
		program.select("viewer").return((row) => ({ name: row.name })),
		tx,
	);
	const statement = tx.execute(insert, { item: { name: "ok" } });
	type Checks = [
		Assert<Types.Equals<Effect.Services<typeof reading>, Transaction<R>>>,
		Assert<Types.Equals<Effect.Services<typeof statement>, Transaction<R>>>,
		Assert<Types.Equals<Effect.Success<typeof reading>, { name: string }[]>>,
	];
	// @ts-expect-error Native run is a session-only call.
	tx.run("fn::number");
	return [true, true, true] satisfies Checks;
}
program.transaction((tx) =>
	Effect.gen(function* () {
		yield* program.execute(
			program.create("viewer", "a").content({ name: "a" }),
			tx,
		);
		yield* tx.execute(insert, { item: { name: "b" } });
		// @ts-expect-error No native function on Effect transactions.
		tx.run("fn::number");
	}),
);
await client.withTransaction(async (tx) => {
	await tx.execute(insert, [{ item: { name: "c" } }]);
	// @ts-expect-error No native function on Promise transactions.
	tx.run("fn::number");
});
await db.transaction(async (tx) => {
	await tx.create("viewer", "d").content({ name: "d" });
	await tx.surreal.execute(insert, [{ item: { name: "e" } }]);
	// @ts-expect-error No function method on the underlying ORM transaction.
	await tx.surreal.run("fn::greet");
	// @ts-expect-error No function call through the ORM transaction.
	await tx.run(greet, ["world"]);
	// @ts-expect-error No function call through chained views.
	await tx.validated().withSignal(undefined).run(greet, ["world"]);
});
const manual = await db.transaction();
// @ts-expect-error The manual transaction has the same boundary.
await manual.run(greet, ["world"]);
await manual.cancel();
const defaultQuery = program.execute(
	program.select("viewer").return((v) => ({ name: v.name })),
);
const sessionQuery = program.execute(
	program.select("viewer").return((v) => ({ name: v.name })),
	session,
);
export type CheckServiceForms = [
	Assert<Types.Equals<Effect.Services<typeof defaultQuery>, Surreal>>,
	Assert<Types.Equals<Effect.Services<typeof sessionQuery>, never>>,
	Assert<Types.Equals<Effect.Success<typeof sessionQuery>, { name: string }[]>>,
];
