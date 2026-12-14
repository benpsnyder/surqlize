import { afterAll, expect, test } from "bun:test";
import { type Effect, Schema, type Types } from "effect";
import * as Kit from "effect-surrealkit";
import { RecordId } from "surrealdb";
import { createStore, orm, TypeParseError } from "../../../src";
import { orm as effectOrm } from "../../../src/effect";
import type { QueryStore } from "../../../src/store";
import { fromTable } from "../../../src/surrealkit";
import {
	MemberTable,
	type MemberVisible,
} from "../../fixtures/surrealkit/members";
import { testClient } from "../client";

const pins = Schema.Array(Kit.String).check(Schema.isMaxLength(3));
const address = Schema.Struct({ tags: pins }).check(
	Schema.makeFilter((v) => v.tags[0] !== "blocked"),
);
const open = Kit.table({
	...MemberTable,
	select: Schema.StructWithRest(
		Schema.Struct({
			id: MemberTable.id,
			pins,
			address,
			saved: Schema.optionalKey(pins),
		}),
		[Schema.Record(Schema.String, Kit.SurrealValue)],
	),
	presence: {
		id: MemberTable.presence.id,
		pins: MemberTable.presence.email,
		address: MemberTable.presence.profile,
		saved: MemberTable.presence.nickname,
	},
});
const client = await testClient();
afterAll(async () => {
	await client.close();
});
const restricted = orm(
	client,
	fromTable(MemberTable, {
		visibility: "visible",
		serverVersion: "surrealdb-4.0.2",
	}),
);
const visible = restricted.select("member");
const store = createStore(restricted);
const stored = store.query("member");
const custom = store.query("member", (query) => query);
afterAll(() => store.dispose());
const all = orm(client, fromTable(open)).select("member");
const one = visible.only();
const unexpanded = visible.fetch("profile").withoutFetch();
const effectDb = effectOrm(
	fromTable(MemberTable, {
		visibility: "visible",
		serverVersion: "surrealdb-4.0.2",
	}),
);
const selected = effectDb.execute(effectDb.select("member"));

const projected = visible.return((row) => ({ handle: row.handle }));
type Check<T extends true> = T;
export type Rows = [
	Check<Types.Equals<typeof stored, QueryStore<MemberVisible>>>,
	Check<Types.Equals<typeof custom, QueryStore<MemberVisible>>>,
	Check<Types.Equals<Awaited<typeof visible>[number], MemberVisible>>,
	Check<Types.Equals<Awaited<typeof one>, MemberVisible>>,
	Check<Types.Equals<Awaited<typeof all>[number], typeof open.select.Type>>,
	Check<Types.Equals<Awaited<typeof unexpanded>[number], MemberVisible>>,
	Check<Types.Equals<Effect.Success<typeof selected>[number], MemberVisible>>,
	Check<Types.Equals<Awaited<typeof projected>[number], { handle: string }>>,
];

test("a projected array retains its generated length check", () => {
	const entry = all.return((row) => ({ pins: row.pins })).entry;
	expect(entry.parse({ pins: ["a", "b", "c"] })).toEqual({
		pins: ["a", "b", "c"],
	});
	expect(() => entry.parse({ pins: ["a", "b", "c", "d"] })).toThrow(
		TypeParseError,
	);
});

test("projected optional and nested fields retain generated checks", () => {
	const entry = all.return((row) => ({
		saved: row.saved,
		card: row.address,
	})).entry;
	const valid = { card: { tags: ["ok"] } };
	expect(entry.parse(valid).card).toEqual(valid.card);
	expect(() => entry.parse({ ...valid, saved: ["a", "b", "c", "d"] })).toThrow(
		TypeParseError,
	);
	expect(() => entry.parse({ card: { tags: ["blocked"] } })).toThrow(
		TypeParseError,
	);
	expect(() => entry.parse({ card: { tags: ["a", "b", "c", "d"] } })).toThrow(
		TypeParseError,
	);
});

test("complete generated reads validate open properties and reject a mixed result", () => {
	const row = {
		id: Schema.decodeUnknownSync(MemberTable.id)(new RecordId("member", "a")),
		pins: ["x"],
		address: { tags: ["a"] },
		saved: undefined,
		extra: "valid",
	};
	const { saved: _none, ...expected } = row;
	for (const invalid of [new Map(), new ArrayBuffer(3)]) {
		expect(() => all.parse([row, { ...row, extra: invalid }])).toThrow(
			TypeParseError,
		);
	}
	expect(all.parse([row])).toStrictEqual([expected]);
	expect(all.only().parse(row)).toStrictEqual(expected);
});
