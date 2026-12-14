// Compile only, against the built package. Run generate-keys.mjs first.

import { type Effect, Schema } from "effect";
import type { NamedKeyOf, RecordKeyOf } from "effect-surrealkit/statement";
import { orm, t, table } from "surqlize";
import { orm as effectOrm } from "surqlize/effect";
import { fromStore, fromTable, type KeyInput } from "surqlize/surrealkit";
import type { Capability } from "surrealdb";
import {
	BoundExcluded,
	BoundIncluded,
	DateTime,
	RecordId,
	RecordIdRange,
	Uuid,
} from "surrealdb";
import type { SurrealClient } from "surrealdb/promise";
import { store } from "./corpus/_store.js";
import type { DrawnFromId, OrgId, PersonId, SampleId } from "./corpus/ids.js";
import { type ReadingId, ReadingTable } from "./corpus/reading.js";
import type { Equal, Expect } from "./type-check.mjs";

type Tables = typeof store.tables;
type ValidKeys = {
	[K in keyof Tables]: Equal<
		KeyInput<Tables[K]>,
		RecordKeyOf<Tables[K]> | NamedKeyOf<Tables[K]>
	>;
};
export type AllGeneratedKeys = Expect<Equal<ValidKeys[keyof Tables], true>>;

const tables = fromStore(store);
const reading = fromTable(ReadingTable);
const program = effectOrm({ reading });
declare const client: SurrealClient<Capability.All>;
const db = orm(client, tables);
const at = new DateTime("2026-01-01T00:00:00.123456789Z");
const uuid = new Uuid("01923599-93d8-74df-a268-3308edbdff89");
const named: NamedKeyOf<typeof ReadingTable> = { at, city: "here" };
const key: RecordKeyOf<typeof ReadingTable> = ["here", at];
// The SDK keeps an explicitly typed tuple. An unannotated array loses arity.
const pair: [string, DateTime] = ["here", at];
const triple: [Uuid, number, DateTime] = [uuid, 5, at];
const rid = new RecordId("reading", pair);
const sid = new RecordId("sample", triple);
const hydrated = Schema.decodeUnknownSync(ReadingTable.id)(rid);
const lower = new BoundIncluded(pair);
const upper = new BoundExcluded<[string, DateTime]>([
	hydrated.id[0],
	hydrated.id[1],
]);
const range = new RecordIdRange("reading", lower, upper);
const widened = new RecordId("reading", ["here", at]);
const reversed: [DateTime, string] = [at, "here"];
const wrong = new RecordId("reading", reversed);
const extra = { ...named, unexpected: 1 };
const plainArray = ["here", at];
const widenedRange = new RecordIdRange(
	"reading",
	new BoundIncluded(widened.id),
	undefined,
);
const badUpper = new RecordIdRange(
	"reading",
	undefined,
	new BoundExcluded(reversed),
);
const wrongSampleKey: [string, number, DateTime] = ["not a UUID", 5, at];
const wrongSample = new RecordId("sample", wrongSampleKey);
const mixed = [
	{ id: rid, celsius: 18 },
	{ id: wrong, celsius: 19 },
];
const badRange = new RecordIdRange(
	"reading",
	new BoundIncluded(reversed),
	undefined,
);

export type Keys = [
	Expect<Equal<typeof hydrated, ReadingId>>,
	Expect<Equal<typeof reading._fields.id.infer, ReadingId>>,
	Expect<Equal<typeof tables.reading._fields.id.infer, ReadingId>>,
	Expect<Equal<typeof rid.id, [string, DateTime]>>,
	Expect<Equal<typeof widened.id, (string | DateTime)[]>>,
];
program.create("reading", ["here", at]).content({ celsius: 18 });
program.create("reading", named).content({ celsius: 18 });
program.select("reading", key);
program.select(hydrated);
program.select(range);
program.update("reading", key);
program.upsert("reading", named);
program.delete(hydrated);
program.live(hydrated);
db.select("reading", { city: "here", at });
db.select("reading", named);
db.create("reading", key).content({ celsius: 18 });
db.select(["reading", "sample"]);
db.select(rid);
db.select(hydrated);
db.update(rid);
db.update("reading", named);
db.update(hydrated);
db.upsert("reading", key);
db.upsert(hydrated);
db.delete("reading", named);
db.delete(hydrated);
db.live("reading", key);
db.live(hydrated);
db.upsert(rid);
db.delete(rid);
db.live(rid);
db.select(range);
db.select(new RecordIdRange("reading", lower, undefined));
db.select(new RecordIdRange("reading", undefined, upper));
db.insert("reading", [
	{ id: rid, celsius: 18 },
	{ id: hydrated, celsius: 19 },
]);
const values = db.insert("reading").fields(["id", "celsius"]);
values.values([rid, 18], [hydrated, 19]);
db.relate("drawn_from", [rid, hydrated], sid);
db.relate("drawn_from", db.select("reading"), db.select("sample"));
db.select("drawn_from", [uuid, uuid]);
db.select("id_object", { region: "north", n: 1 });
db.select("id_union", 3);
db.select("id_union", "west");
db.select("id_uuid", uuid);
const person = new RecordId("person", "a");
db.relate("member_of", person, new RecordId("org", "b"));
db.relate("member_of", person, new RecordId("team", "b"));

const aliases = program.execute(
	program.select(hydrated).return((row) => ({ key: row.id, stamp: row.at })),
);
const projected = db
	.select(rid)
	.return((row) => ({ key: row.id, place: row.city }));
const fetched = db.select("person").fetch("manager", "manager.org");
type Manager = NonNullable<Awaited<typeof fetched>[number]["manager"]>;
type Edge = typeof tables.drawn_from.type;
export type Rows = [
	Expect<
		Equal<Effect.Success<typeof aliases>, { key: ReadingId; stamp: DateTime }[]>
	>,
	Expect<Equal<Awaited<typeof projected>, { key: ReadingId; place: string }[]>>,
	Expect<Equal<Manager["id"], PersonId>>,
	Expect<Equal<NonNullable<Manager["org"]>["id"], OrgId>>,
	Expect<Equal<Edge["id"], DrawnFromId>>,
	Expect<Equal<Edge["in"], ReadingId>>,
	Expect<Equal<Edge["out"], SampleId>>,
];

// @ts-expect-error The original short-key regression.
program.create("reading", ["here"]).content({ celsius: 18 });
// @ts-expect-error The original reversed-key regression.
program.create("reading", [at, "here"]).content({ celsius: 18 });
// @ts-expect-error No empty key.
program.create("reading", []);
// @ts-expect-error A DateTime is required.
program.create("reading", ["here", "2026-01-01"]);
// @ts-expect-error No extra component.
program.create("reading", ["here", at, 1]);
// @ts-expect-error The timestamp is missing.
program.select("reading", { city: "here" });
// @ts-expect-error Named input has an extra own key.
program.create("reading", extra);
// @ts-expect-error The handle must retain its component order.
program.select(wrong);
// @ts-expect-error The range must retain its component order.
program.select(badRange);
// @ts-expect-error A widened positional array no longer proves its length.
program.create("reading", plainArray);
// @ts-expect-error An SDK array loses arity.
program.update(widened);
// @ts-expect-error Reversed record id components.
program.upsert(wrong);
// @ts-expect-error A scalar cannot delete a reading.
program.delete("reading", "here");
// @ts-expect-error Named keys must be exact even in a variable.
program.live("reading", extra);
// @ts-expect-error Key components cannot be written as content.
program.create("reading", pair).content({ celsius: 18, city: "there" });
// @ts-expect-error Named parts cannot be merged.
program.update("reading").merge({ at });
// @ts-expect-error Unknown projected field.
db.select(rid).return((row) => ({ missing: row.missing }));
// @ts-expect-error Unknown relation.
db.select("person").fetch("absent");
// @ts-expect-error Unregistered record table.
db.select(new RecordId("absent", pair));
// @ts-expect-error No proof of arity survives widening.
db.select(widened);
// @ts-expect-error Reversed key components.
db.select(wrong);
// @ts-expect-error Reversed key components.
db.update(wrong);
// @ts-expect-error Reversed key components.
db.delete(wrong);
// @ts-expect-error Reversed key components.
db.upsert(wrong);
// @ts-expect-error Reversed key components.
db.live(wrong);
// @ts-expect-error A scalar cannot address this tuple-key table.
db.update("reading", "here");
// @ts-expect-error Short live key.
db.live("reading", ["here"]);
// @ts-expect-error Wrong timestamp type.
db.upsert("reading", { city: "here", at: 1 });
// @ts-expect-error Excess property through a variable.
db.select("reading", extra);
// @ts-expect-error Excess property on a literal.
db.create("reading", { city: "here", at, extra: 1 });
declare const ambiguous: "reading" | "sample";
// @ts-expect-error A key for just one arm cannot address an unknown table.
db.select(ambiguous, pair);
// @ts-expect-error Incorrect range lower bound.
db.select(badRange);
// @ts-expect-error The inferred array lost its width.
db.select(widenedRange);
// @ts-expect-error Incorrect range upper bound.
db.select(badUpper);
// @ts-expect-error A bad second record invalidates all rows.
db.insert("reading", mixed);
// @ts-expect-error A bad VALUES row also invalidates the batch.
values.values([rid, 18], [wrong, 19]);
// @ts-expect-error Reversed relation direction.
db.relate("drawn_from", sid, rid);
// @ts-expect-error One malformed source in a list.
db.relate("drawn_from", [rid, wrong], sid);
// @ts-expect-error A sample key starts with a UUID.
db.relate("drawn_from", rid, wrongSample);
// @ts-expect-error A different registered table is not an allowed target.
db.relate("member_of", person, rid);
// @ts-expect-error An edge id needs two UUIDs.
db.select("drawn_from", [uuid]);
const extraObject = { region: "north", n: 1, other: true };
// @ts-expect-error A stored object key has an exact shape.
db.select("id_object", extraObject);
// @ts-expect-error Missing object member.
db.select("id_object", { region: "north" });
// @ts-expect-error Wrong scalar variant.
db.select("id_union", uuid);
// @ts-expect-error A UUID string is not a UUID.
db.select("id_uuid", "01923599-93d8-74df-a268-3308edbdff89");

const custom = effectOrm(
	table("custom", { id: t.string(), value: t.string() }),
);
custom.create("custom", "abc").content({ value: "x" });
custom.select("custom", { arbitrary: "retained" });
const plain = orm(client, table("plain", { value: t.string() }));
plain.create("plain", ["abc", 1]).content({ value: "x" });
plain.select("plain", { arbitrary: 123 });
plain.update(new RecordId("plain", uuid));
plain.upsert("plain", 9007199254740993n);
plain.delete("plain", 0);
// @ts-expect-error Another table is not registered.
plain.select(new RecordId("reading", pair));
// @ts-expect-error A boolean is never an SDK key.
plain.select("plain", true);

// Expression endpoints obey the same table direction as an SDK record.
db.relate("drawn_from", db.value(rid), db.value(sid));
// @ts-expect-error Reversing record expressions is not an alternate direction.
db.relate("drawn_from", db.value(sid), db.value(rid));
// @ts-expect-error Subqueries also have a declared source table.
db.relate("drawn_from", db.select("sample"), db.select("reading"));
// @ts-expect-error The second field is a float.
values.values([rid, "incorrect"]);
// @ts-expect-error The named city is derived even next to a writable field.
db.update("reading").merge({ celsius: 1, city: "other" });
// @ts-expect-error A mixed SET cannot change a named id component.
db.update("reading").set({ celsius: 1, city: "other" });
// @ts-expect-error An UPSERT can neither replace nor merge the key.
db.upsert("reading").merge({ celsius: 1, at });
// @ts-expect-error A key argument cannot be explicitly undefined.
db.delete("reading", undefined);

// @ts-expect-error A named key field is not removable.
db.update("reading").unset(["city"]);
// @ts-expect-error created_at is create-only.
db.update("person").set({ created_at: at });
// @ts-expect-error A calculated field cannot be removed.
db.update("person").unset(["display_typed"]);

// @ts-expect-error A literal expression cannot carry a truncated key.
db.value(new RecordId("reading", ["here"]));
// @ts-expect-error A row expression must carry a valid key too.
db.value({ id: wrong });
// @ts-expect-error ID cannot be rebound by a second column.
db.insert("reading").fields(["id", "celsius", "id"]);
// @ts-expect-error The named city cannot be assigned on conflict.
db.insert("reading").onDuplicate({ celsius: 1, city: "other" });
