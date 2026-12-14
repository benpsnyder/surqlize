import { expect, test } from "bun:test";
import { Effect } from "effect";
import {
	defineSchema,
	defineTable,
	generateSchema,
	orm,
	t,
	table,
} from "surqlize";
import { fromStore, fromTable } from "surqlize/surrealkit";
import {
	type CurrentSchema,
	diff,
	Migrator,
	migrate,
	plan,
} from "../../../src/migrate";
import { PersonTable, store } from "../../fixtures/surrealkit/example";
import { testClient } from "../client";

const person = fromTable(PersonTable);
const tables = fromStore(store);
const fetch = person.withFetch("manager");
const computed = fetch.computed("shout", t.string(), (row) =>
	row.name.uppercase(),
);
const client = await testClient();
const db = orm(client, person, tables.team, tables.member_of);
const local = table("local", { title: t.string() });
const owned = /owned by SurrealKit/;

test("descriptor tables remain queryable but DDL belongs to the external owner", async () => {
	expect(db.select("person").toString()).toContain("SELECT");
	expect(defineTable(local)).toContain("SCHEMAFULL");
	expect(generateSchema(orm(client, local)).statements).toHaveLength(2);
	const mixed = orm(client, local, person);
	// @ts-expect-error a single external table blocks the mixed DDL
	expect(() => generateSchema(mixed)).toThrow(owned);
	// @ts-expect-error a descriptor cannot be defined
	expect(() => defineTable(person)).toThrow(owned);
	// @ts-expect-error a derived table remains owned
	expect(() => defineSchema(computed.comment("external"))).toThrow(owned);
	// @ts-expect-error relations from a store are also external
	expect(() => defineTable(tables.member_of)).toThrow(owned);
	// @ts-expect-error schema generation refuses even a mixed registry
	expect(() => generateSchema(db)).toThrow(owned);
	// @ts-expect-error computed definitions cannot be applied directly
	expect(() => computed.computedStatements(db)).toThrow(owned);
	// @ts-expect-error implicit table selection must not bypass ownership
	expect(() => db.defineComputed()).toThrow(owned);
	expect(() =>
		// @ts-expect-error even removeMissing cannot grant ownership
		diff([local, fetch], {} as CurrentSchema, { removeMissing: true }),
	).toThrow(owned);
	let calls = 0;
	const port = {
		query: async () => {
			calls++;
			return [];
		},
	};
	// @ts-expect-error planning cannot accept an external table
	await expect(plan(port, [person])).rejects.toThrow(owned);
	// @ts-expect-error a mixed migration is refused before any request
	await expect(migrate(port, [local, person])).rejects.toThrow(owned);
	expect(calls).toBe(0);
	// @ts-expect-error the Effect planner has the same constraint
	const planned = Migrator.plan([person]);
	// @ts-expect-error the Effect migrator has the same constraint
	const applied = Migrator.migrate([computed]);
	expect((await client.runEffect(Effect.flip(planned))).message).toMatch(owned);
	expect((await client.runEffect(Effect.flip(applied))).message).toMatch(owned);
});
