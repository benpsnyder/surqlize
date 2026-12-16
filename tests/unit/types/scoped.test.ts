import { expect, test } from "bun:test";
import { Context, Effect, Schema, type Types } from "effect";
import type {
	StatementScopeError,
	StatementUnsupported,
} from "effect-surrealkit/client";
import { make } from "effect-surrealkit/statement";
import { orm, t, table } from "surqlize";
import { orm as effectOrm } from "surqlize/effect";
import { kitTransaction } from "surqlize/surrealkit";
import {
	type Capability,
	type ExecuteFailure,
	type Surreal,
	statement,
	type TransactionFailure,
} from "surrealdb";
import { testClient } from "../client";

class Bind extends Context.Service<Bind, string>()("test/bind") {}
class Decode extends Context.Service<Decode, number>()("test/decode") {}
const bind = (x: string, y: number) =>
	Effect.map(Bind, (s) => ({ value: s + x, y }));
const decode = (rows: readonly unknown[]) =>
	Effect.flatMap(Decode, (n) =>
		typeof rows[0] === "string"
			? Effect.succeed(n + 1)
			: Effect.fail({ _tag: "DecodeFailed" } as const),
	);
const foreign = statement({
	text: "RETURN $value",
	bind,
	decode,
	classify: false,
});
const kit = make({
	name: "probe",
	sql: "RETURN $n",
	params: { n: Schema.Number },
	result: Schema.Number,
	writes: false,
});
const sample = table("sample", { n: t.number() });
const db = effectOrm(sample);
function same<T extends true>(ok: T) {
	return ok;
}
test("transactionWith retains the services, failures and scope of the producer", async () => {
	const call = db.transactionWith(kitTransaction, (tx) =>
		tx.execute(foreign, "hello", 1),
	);
	type Expected = ExecuteFailure<
		ReturnType<typeof bind>,
		ReturnType<typeof decode>,
		false
	>;
	expect(same<Types.Equals<Effect.Success<typeof call>, number>>(true)).toBe(
		true,
	);
	same<
		Types.Equals<
			Effect.Services<typeof call>,
			Bind | Decode | Surreal | Capability.Transactions
		>
	>(true);
	same<
		Types.Equals<
			Effect.Error<typeof call>,
			Expected | TransactionFailure | StatementScopeError | StatementUnsupported
		>
	>(true);
	const typed = db.transactionWith(kitTransaction, (tx) =>
		tx.run(db.select("sample").return((x) => ({ n: x.n }))),
	);
	same<Types.Equals<Effect.Success<typeof typed>, { n: number }[]>>(true);
	const client = await testClient();
	const p = orm(client, sample);
	const bound = () =>
		p.transactionWith(kitTransaction, (tx) => tx.execute(kit, { n: 1 }));
	same<Types.Equals<ReturnType<typeof bound>, Promise<number>>>(true);
	// @ts-expect-error scope must not escape
	db.transactionWith(kitTransaction, (tx) => Effect.succeed(tx));
	// @ts-expect-error scoped method must not escape
	db.transactionWith(kitTransaction, (tx) => Effect.succeed(tx.execute));
	db.transactionWith(kitTransaction, (tx) =>
		// @ts-expect-error deferred model read must not escape
		Effect.succeed(tx.run(db.select("sample"))),
	);
	db.transactionWith(kitTransaction, (tx) => {
		// @ts-expect-error the second argument is required
		tx.execute(foreign, "hello");
		// @ts-expect-error run accepts an ORM query, never a native function name
		tx.run("fn::increment");
		// @ts-expect-error no terminal controls are lent
		tx.commit();
		// @ts-expect-error the parameter is a number
		tx.execute(kit, { n: "bad" });
		return Effect.void;
	});
	const negative = () =>
		p.transactionWith(kitTransaction, async (tx) => {
			// @ts-expect-error Promise execution cannot supply custom services
			await tx.execute(foreign, "hello", 2);
		});
	void negative;
	await client.close();
});
