// JavaScript bypasses the public overloads. Even without input validation,
// no malformed key should reach the SDK or enter an offline write queue.
import { expect, test } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import * as Kit from "effect-surrealkit";
import {
	BoundExcluded,
	BoundIncluded,
	DateTime,
	RecordId,
	RecordIdRange,
	Surreal,
} from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { layer, TestTransport } from "surrealdb/testing";
import { createStore, OrmError, orm } from "../../../src";
import { orm as effectOrm } from "../../../src/effect";
import { fromTable } from "../../../src/surrealkit";
import {
	IdObjectTable,
	MemberOfEdge,
	MemberOfTable,
} from "../../fixtures/surrealkit/example";

const at = new DateTime("2026-01-01T00:00:00.123456789Z");
const id = Kit.RecordIdFor("reading", {
	key: Schema.Tuple([Kit.String, Kit.DateTime]),
	parts: ["city", "at"],
});
const input = Schema.Struct({ celsius: Kit.Float });
const reading = fromTable(
	Kit.table({
		...IdObjectTable,
		name: "reading",
		id,
		idParts: ["city", "at"],
		select: Schema.Struct({
			id,
			city: Kit.String,
			at: Kit.DateTime,
			celsius: Kit.Float,
		}),
		create: input,
		content: input,
		merge: Schema.Struct({ celsius: Schema.optionalKey(Kit.Float) }),
	}),
);
const source = new RecordId("reading", ["here", at]);
const invalid = new RecordId("reading", ["here"]);
const sink = new RecordId("device", "one");
const measured = fromTable(
	Kit.table({
		...MemberOfTable,
		name: "measured",
		id: Kit.RecordIdFor("measured"),
		select: Schema.Struct({
			id: Kit.RecordIdFor("measured"),
			in: id,
			out: Kit.RecordIdAny,
		}),
		edge: Kit.edge({
			...MemberOfEdge,
			table: "measured",
			in: [id],
			out: [Kit.RecordIdAny],
		}),
	}),
);
test("malformed generated inputs never start a request or an optimistic write", async () => {
	const client = await SurrealClient.connect(
		Layer.provideMerge(Surreal.layer(), layer()),
	);
	const controls = await client.runEffect(Effect.service(TestTransport));
	const db = orm(client, reading, measured);
	const store = createStore(db);
	try {
		await store.ready;
		const before = await client.runEffect(controls.received);
		for (const method of [
			"select",
			"create",
			"update",
			"upsert",
			"delete",
			"live",
		]) {
			for (const key of [
				["here"],
				[at, "here"],
				["here", at, 3],
				{ city: "here" },
				{ at, city: "here", extra: 1 },
				{ city: "here", at: at.toString() },
				invalid,
				sink,
			]) {
				expect(() => db[method]("reading", key)).toThrow(OrmError);
			}
		}
		for (const method of ["select", "update", "upsert", "delete", "live"])
			expect(() => db[method](invalid)).toThrow(OrmError);
		expect(() => db.value(invalid)).toThrow(OrmError);
		expect(() => db.value({ id: invalid })).toThrow(OrmError);
		const cycle = [];
		cycle.push(cycle);
		expect(() => db.select("reading", cycle)).toThrow(OrmError);
		const inserted = db
			.insert("reading")
			.fields(["id", "celsius"])
			.values([source, 1]);
		expect(() => inserted.fields(["celsius", "id"])).toThrow(OrmError);
		expect(() => inserted.columns.reverse()).toThrow(TypeError);
		expect(() =>
			db.select(
				new RecordIdRange("reading", new BoundIncluded(["here"]), undefined),
			),
		).toThrow(OrmError);
		expect(() =>
			db.select(
				new RecordIdRange(
					"reading",
					undefined,
					new BoundExcluded([at, "here"]),
				),
			),
		).toThrow(OrmError);
		expect(() => db.relate("measured", [source, invalid], sink)).toThrow(
			OrmError,
		);
		expect(() => db.relate("measured", sink, source)).toThrow(OrmError);
		expect(() =>
			db.insert("reading", [
				{ id: source, celsius: 1 },
				{ id: invalid, celsius: 2 },
			]),
		).toThrow(OrmError);
		expect(() =>
			db
				.insert("reading")
				.fields(["id", "celsius"])
				.values([source, 1], [invalid, 2]),
		).toThrow(OrmError);
		expect(() =>
			db.create("reading", source.id).content({ city: "there", celsius: 1 }),
		).toThrow(OrmError);
		expect(() => db.update(source).merge({ at })).toThrow(OrmError);
		expect(() =>
			db
				.update(source)
				.patch([{ op: "remove", path: "/city" }])
				.prepare(),
		).toThrow(OrmError);
		const writer = store.table("reading");
		expect(() => writer.create({ celsius: 1 })).toThrow(OrmError);
		expect(() => writer.update(sink, { celsius: 1 })).toThrow(OrmError);
		expect(() => writer.delete(invalid)).toThrow(OrmError);
		expect(store.pending.getSnapshot()).toHaveLength(0);
		const key = { at, city: "here" };
		const planned = db.select("reading", key).prepare();
		expect(Object.values(planned.bindings)).toEqual([source]);
		const range = new RecordIdRange(
			"reading",
			new BoundIncluded(key),
			new BoundExcluded(["there", at]),
		);
		const [actual] = Object.values(db.select(range).prepare().bindings);
		expect(actual.begin).toBeInstanceOf(BoundIncluded);
		expect(actual.end).toBeInstanceOf(BoundExcluded);
		expect(actual.begin.value).toEqual(source.id);
		expect(actual.end.value[1]).toBe(at);
		expect(db.relate("measured", source, sink).prepare().query).toContain(
			"RELATE",
		);
		expect(await client.runEffect(controls.received)).toEqual(before);
	} finally {
		store.dispose();
		await client.close();
	}
});

test("a generated query keeps its admitted inputs and checks every VALUES cell", async () => {
	const client = await SurrealClient.connect(
		Layer.provideMerge(Surreal.layer(), layer()),
	);
	const db = orm(client, reading, measured);
	try {
		const key = ["here", at];
		const byKey = db.select("reading", key);
		const byRecord = db.select(new RecordId("reading", key));
		key.pop();
		for (const query of [byKey, byRecord]) {
			const [bound] = Object.values(query.prepare().bindings);
			expect(bound.id).toEqual(["here", at]);
			expect(bound.id[1]).toBe(at);
		}
		expect(() =>
			db
				.insert("reading")
				.fields(["id", "id", "celsius"])
				.values([source, invalid, 1]),
		).toThrow(OrmError);
		expect(() =>
			db.insert("reading").fields(["id", "celsius"]).values([source, "bad"]),
		).toThrow(OrmError);
		expect(() =>
			db.insert("reading").fields(["id", "extra"]).values([source, 1]),
		).toThrow(OrmError);
		expect(() =>
			db.relate("measured", db.value(sink), db.value(source)),
		).toThrow(OrmError);
		expect(() =>
			db.relate("measured", db.select("measured"), db.select("reading")),
		).toThrow(OrmError);
		expect(
			db.relate("measured", db.select("reading"), db.value(sink)).prepare()
				.query,
		).toContain("RELATE");
	} finally {
		await client.close();
	}
});

test("omitted keys, admitted writes and immutable fields remain distinct", async () => {
	const client = await SurrealClient.connect(
		Layer.provideMerge(Surreal.layer(), layer()),
	);
	const controls = await client.runEffect(Effect.service(TestTransport));
	const db = orm(client, reading, measured);
	try {
		const before = await client.runEffect(controls.received);
		for (const builder of [db, db.validated(), effectOrm(reading)]) {
			for (const method of [
				"select",
				"create",
				"live",
				"update",
				"delete",
				"upsert",
			]) {
				expect(() => builder[method]("reading", undefined)).toThrow(OrmError);
				expect(() => builder[method]("reading", source)).toThrow(OrmError);
				expect(() => builder[method]("reading")).not.toThrow();
			}
		}
		expect(() =>
			db
				.validated()
				.create("reading", source.id)
				.content({ celsius: 1 })
				.prepare(),
		).not.toThrow();
		expect(() =>
			db.validated().insert("reading", { id: source, celsius: 1 }).prepare(),
		).not.toThrow();
		for (const field of ["id", "city", "city.x", "at"]) {
			expect(() =>
				db
					.update(source)
					.set({ [field]: 1 })
					.prepare(),
			).toThrow(OrmError);
			expect(() =>
				db
					.insert("reading", { id: source, celsius: 1 })
					.onDuplicate({ [field]: 1 })
					.prepare(),
			).toThrow(OrmError);
			expect(() =>
				db
					.update(source)
					.patch([{ op: "replace", path: `/${field}`, value: 1 }])
					.prepare(),
			).toThrow(OrmError);
		}
		expect(() =>
			db.relate("measured", source, sink).content({ role: 42 }).prepare(),
		).toThrow(OrmError);
		expect(() =>
			db.relate("measured", source, sink).merge({ role: 42 }).prepare(),
		).toThrow(OrmError);
		expect(await client.runEffect(controls.received)).toEqual(before);
	} finally {
		await client.close();
	}
});
