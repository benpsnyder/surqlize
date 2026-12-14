import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Effect, Redacted, Schema, type Types } from "effect";
import { Int, String as Text } from "effect-surrealkit";
import { sequence } from "effect-surrealkit/statement";
import { orm } from "surqlize";
import { orm as effectOrm } from "surqlize/effect";
import { fromTable, kitTransaction } from "surqlize/surrealkit";
import { Database, isWebSocketUrl, Namespace, Surreal } from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { PersonTable, storeLayer } from "./build/generated/index.ts";
import { adultsByCity as generated } from "./build/statements/people/statements.ts";
import { adultsByCity } from "./queries/people/adultsByCity.surql";

assert.deepEqual(adultsByCity, generated);
const Answer = Schema.Array(
	Schema.Struct({ name: PersonTable.fields.name, age: PersonTable.fields.age }),
);
const byCity = sequence(adultsByCity).define({
	params: { minimum: Int, city: Text },
	result: Answer,
});
const lookup = { minimum: 18, city: "Leeds" };
const person = fromTable(PersonTable);
const db = effectOrm(person);
const adults = db
	.select("person")
	.where((p) => p.age.gte(18))
	.return((p) => ({ name: p.name, age: p.age }));
const readAdults = db.execute(adults);
const proof: Types.Equals<
	Effect.Success<typeof readAdults>,
	{ name: string; age: number }[]
> = true;
assert.equal(proof, true);
const evidence: unknown = JSON.parse(
	readFileSync("build/observed.v2.json", "utf8"),
);
const check = storeLayer.check(Effect.succeed(evidence));
const checked = storeLayer.layer(Effect.succeed(evidence));

const url = process.env.SURREAL_URL;
if (
	!url ||
	!isWebSocketUrl(url) ||
	!/^ws:\/\/127\.0\.0\.1:[0-9]+\/rpc$/u.test(url)
)
	throw new Error("Use the disposable loopback runner");
const client = await SurrealClient.connect(url, {
	namespace: Namespace("app"),
	database: Database("main"),
	auth: () => ({ username: "root", password: Redacted.make("root") }),
});
try {
	const promise = orm(client, person);
	await client.runEffect(check);
	await client.query(
		"CREATE person:a SET name='A',age=23,city='Leeds'; CREATE person:b SET name='B',age=17,city='Leeds'; CREATE person:c SET name='C',age=31,city='York';",
	);
	const leeds = [{ name: "A", age: 23 }];
	const all = [...leeds, { name: "C", age: 31 }];
	const result = await client.runEffect(
		Effect.gen(function* () {
			const sdk = yield* Surreal;
			const contract = yield* storeLayer.StoreService;
			assert.equal(contract.tables.person, PersonTable);
			const everyone = yield* sdk.execute(adults.statement());
			return { everyone, leeds: yield* sdk.execute(byCity, lookup) };
		}).pipe(Effect.provide(checked)),
	);
	assert.deepEqual(
		result.everyone.sort((a, b) => a.name.localeCompare(b.name)),
		all,
	);
	assert.deepEqual(result.leeds, leeds);
	assert.deepEqual(await promise.execute(byCity, lookup), leeds);
	assert.deepEqual(
		await promise
			.select("person")
			.where((p) => p.age.gte(18))
			.orderBy("name")
			.return((p) => ({ name: p.name, age: p.age })),
		all,
	);
	// @ts-expect-error a stale caller can still pass a string from JavaScript
	await assert.rejects(promise.execute(byCity, { ...lookup, minimum: "18" }), {
		_tag: "StatementEncodeError",
	});
	assert.throws(() =>
		Schema.decodeUnknownSync(Answer)([{ name: "A", age: "23" }]),
	);
	const canceled = { _tag: "Cancel" } as const;
	await assert.rejects(
		promise.transactionWith(kitTransaction, async (tx) => {
			await tx.run(promise.update("person", "b").set({ age: 18 }));
			assert.equal((await tx.execute(byCity, lookup)).length, 2);
			throw canceled;
		}),
		(reason) => reason === canceled,
	);
	assert.deepEqual(await promise.execute(byCity, lookup), leeds);
	const committed = await client.runEffect(
		db.transactionWith(kitTransaction, (tx) =>
			Effect.gen(function* () {
				assert.deepEqual(yield* tx.execute(byCity, lookup), leeds);
				yield* tx.run(db.update("person", "b").set({ age: 18 }));
				return yield* tx.execute(byCity, lookup);
			}),
		),
	);
	assert.deepEqual(committed, [...leeds, { name: "B", age: 18 }]);
	assert.deepEqual(await promise.execute(byCity, lookup), committed);
	await client.query("REMOVE INDEX by_city ON TABLE person;");
	await assert.rejects(client.runEffect(check), { _tag: "StoreSchemaChanged" });
	await client.query("DEFINE INDEX by_city ON person FIELDS city;");
	await client.runEffect(check);
	console.log(
		"Checked generated projection, query file, both APIs, commit, rollback and drift.",
	);
} finally {
	await client.close();
}
