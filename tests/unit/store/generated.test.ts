import { expect, test } from "bun:test";
import { Effect, Layer, Schema, SchemaGetter } from "effect";
import * as Kit from "effect-surrealkit";
import { DateTime, RecordId, Surreal } from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { layer, TestTransport } from "surrealdb/testing";
import {
	createStore,
	memoryStorage,
	OrmError,
	orm,
	t,
	table,
} from "../../../src";
import { decode, encode } from "../../../src/store/codec";
import { fromTable } from "../../../src/surrealkit";
import {
	DocTable,
	IdObjectTable,
	PersonTable,
} from "../../fixtures/surrealkit/example";
import { outboxScope, queued } from "../../helpers/outbox";

const data = { body: "b", title: "t" };
const id = new RecordId("doc", "a");
function connect(
	row: Record<string, unknown> = { id, ...data, status: "open" },
) {
	return SurrealClient.connect(
		Surreal.layer().pipe(
			Layer.provideMerge(
				layer({
					script: {
						query: () =>
							Effect.succeed([{ status: "OK", time: "1ms", result: [row] }]),
					},
				}),
			),
		),
	);
}
const received = Effect.flatMap(TestTransport, (controls) => controls.received);

test("invalid generated keys and bodies never enter the outbox", async () => {
	const client = await connect();
	const store = createStore(
		orm(client, fromTable(DocTable), fromTable(IdObjectTable)),
	);
	try {
		await store.ready;
		const writer = store.table("doc");
		// @ts-expect-error missing required body
		expect(() => writer.create({ title: "only" })).toThrow(OrmError);
		// @ts-expect-error invalid status
		expect(() => writer.update("a", { status: "unknown" })).toThrow(OrmError);
		const forged = { ...data, id: "outside" };
		// @ts-expect-error the record id is supplied separately
		expect(() => writer.create(forged)).toThrow(OrmError);
		// @ts-expect-error the second table takes an object key
		expect(() => store.table("id_object").create({}, { id: "wrong" })).toThrow(
			OrmError,
		);
		expect(store.pending.getSnapshot()).toHaveLength(0);
		expect(await client.runEffect(received)).toHaveLength(0);
	} finally {
		store.dispose();
		await client.close();
	}
});

test("a generated create keeps decoded pending data and runs one encoder on send", async () => {
	let encoded = 0;
	const title = Schema.String.pipe(
		Schema.decodeTo(Schema.Number, {
			decode: SchemaGetter.transform((s: string) => Number(s)),
			encode: SchemaGetter.transform((n: number) => {
				encoded++;
				return String(n);
			}),
		}),
	);
	const doc = fromTable(
		Kit.table({
			...DocTable,
			create: Schema.Struct({ body: Schema.String, title }),
		}),
	);
	const client = await connect();
	const storage = memoryStorage();
	const gate = Promise.withResolvers<void>();
	const store = createStore(orm(client, doc), {
		outboxScope,
		storage,
		gate: () => gate.promise,
	});
	try {
		await store.ready;
		const op = store.table("doc").create({ body: "b", title: 42 }, { id: "a" });
		expect(store.pending.getSnapshot()[0]?.data).toEqual({
			body: "b",
			title: 42,
		});
		expect(decode((await storage.load())[0]!.payload)).toMatchObject({
			operation: {
				table: "doc",
				id: "a",
				kind: "create",
				data: { body: "b", title: 42 },
			},
		});
		expect(encoded).toBe(0);
		gate.resolve();
		await op.committed;
		expect(encoded).toBe(1);
		const calls = await client.runEffect(received);
		expect(calls).toHaveLength(1);
		const [sql, bindings] = calls[0]!.call.params;
		expect(String(sql)).toContain("UPSERT");
		expect(String(sql)).toContain("MERGE");
		expect(Object.values(Object(bindings))).toContainEqual({
			body: "b",
			title: "42",
		});
	} finally {
		store.dispose();
		await client.close();
	}
});

test("invalid restored writes settle without retry and the next create succeeds", async () => {
	const storage = memoryStorage();
	const pending = [
		{
			table: "doc",
			kind: "create",
			id: "old",
			data: { title: "missing body" },
		},
		{ table: "doc", kind: "update", id: "old", data: { status: "unknown" } },
		{ table: "id_object", kind: "create", id: "wrong", data: {} },
		{ table: "doc", kind: "delete", id: undefined },
		{ table: "doc", kind: "create", id: "a", data },
	];
	for (const [i, op] of pending.entries()) await storage.put(i + 1, queued(op));
	const client = await connect();
	const store = createStore(
		orm(client, fromTable(DocTable), fromTable(IdObjectTable)),
		{ outboxScope, storage },
	);
	try {
		await store.ready;
		const created = store.table("doc").create(data, { id: "b" });
		expect((await created.committed)?.status).toBe("open");
		expect(store.pending.getSnapshot()).toHaveLength(0);
		expect(await storage.load()).toHaveLength(0);
		expect(
			(await client.runEffect(received)).map((r) => r.call.method),
		).toEqual(["query", "query"]);
	} finally {
		store.dispose();
		await client.close();
	}
});

test("a refused encoder rejects its caller once and permits following writes", async () => {
	let attempts = 0;
	const title = Schema.String.pipe(
		Schema.decodeTo(Schema.String, {
			decode: SchemaGetter.transform((s: string) => s),
			encode: SchemaGetter.transform((s: string) => {
				if (s === "bad") {
					attempts++;
					throw new Error("encoder failure");
				}
				return s;
			}),
		}),
	);
	const doc = fromTable(
		Kit.table({
			...DocTable,
			create: Schema.Struct({ body: Schema.String, title }),
		}),
	);
	const client = await connect();
	const store = createStore(orm(client, doc));
	try {
		await store.ready;
		const writer = store.table("doc");
		const bad = writer.create({ ...data, title: "bad" }, { id: "bad" });
		const good = writer.create(data, { id: "a" });
		await expect(bad.committed).rejects.toBeInstanceOf(OrmError);
		expect((await good.committed)?.status).toBe("open");
		expect(attempts).toBe(1);
		expect(await client.runEffect(received)).toHaveLength(1);
		expect(store.pending.getSnapshot()).toHaveLength(0);
	} finally {
		store.dispose();
		await client.close();
	}
});

test("create-only fields are admitted for replay and refused by updates", async () => {
	const created_at = new DateTime("2026-01-01T00:00:00.123456789Z");
	const input = {
		created_at,
		name: "Ada",
		email: "ada@example.com",
		bio: null,
		address: { city: "London" },
		score: 50,
	};
	const client = await connect({
		...input,
		id: new RecordId("person", "p"),
		phones: [],
		role: "member",
		tags: new Set(),
		updated_at: created_at,
		touched_at: created_at,
	});
	const db = orm(client, fromTable(PersonTable));
	const store = createStore(db);
	try {
		await store.ready;
		const writer = store.table("person");
		// @ts-expect-error created_at is create-only
		expect(() => writer.update("p", { created_at })).toThrow(OrmError);
		// @ts-expect-error ordinary UPSERT still requires the replacement shape
		expect(() => db.upsert("person", "p").content(input)).toThrow(OrmError);
		await writer.create(input, { id: "p" }).committed;
		const calls = await client.runEffect(received);
		expect(calls).toHaveLength(1);
		expect(Object.values(Object(calls[0]!.call.params[1]))).toContainEqual(
			input,
		);
	} finally {
		store.dispose();
		await client.close();
	}
});

test("the DateTime tag preserves old values and escaped user objects", () => {
	const legacy =
		'{"when":{"$t":"date","v":"2026-01-01T00:00:00.123Z"},"other":{"$t":"undefined"}}';
	expect(encode(decode(legacy))).toBe(legacy);
	const user = { $t: "datetime", v: "not a date" };
	expect(decode(encode(user))).toEqual(user);
	for (const v of [null, 1, "2026-01-01", "invalid"]) {
		expect(() => decode(JSON.stringify({ $t: "datetime", v }))).toThrow();
	}
});
test("an offline generated create replays the full nanosecond key", async () => {
	const readingId = Kit.RecordIdFor("reading", {
		key: Schema.Tuple([Kit.String, Kit.DateTime]),
		parts: ["city", "at"],
	}).pipe(Schema.brand("sample/reading"));
	const reading = fromTable(
		Kit.table({
			...IdObjectTable,
			name: "reading",
			id: readingId,
			idParts: ["city", "at"],
			select: Schema.Struct({
				id: readingId,
				city: Kit.String,
				at: Kit.DateTime,
			}),
		}),
	);
	const at = new DateTime("2026-01-01T00:00:00.123456789Z");
	const id = new RecordId("reading", ["here", at]);
	const client = await connect({ id, city: "here", at });
	const db = orm(client, reading);
	const storage = memoryStorage();
	const gate = Promise.withResolvers<void>();
	const offline = createStore(db, {
		outboxScope,
		storage,
		gate: () => gate.promise,
	});
	try {
		await offline.ready;
		offline.table("reading").create({}, { id: ["here", at] });
		expect(await storage.load()).toHaveLength(1);
		expect(await client.runEffect(received)).toHaveLength(0);
	} finally {
		offline.dispose();
		gate.resolve();
	}
	const sending = Promise.withResolvers<void>();
	const restored = createStore(db, {
		outboxScope,
		storage,
		gate: () => sending.promise,
	});
	try {
		await restored.ready;
		const write = restored.table("reading").create({}, { id: ["there", at] });
		// Untyped callers can mutate the array inside a returned SDK RecordId.
		expect(Reflect.set(write.id.id, 0, "changed")).toBe(true);
		expect(write.id.id[0]).toBe("changed");
		const saved = await storage.load();
		expect(saved).toHaveLength(2);
		expect(decode(saved[1]!.payload)).toMatchObject({
			operation: { id: ["there", at] },
		});
		expect(restored.pending.getSnapshot()[1]?.id).toEqual(["there", at]);
		sending.resolve();
		await write.committed;
		const calls = await client.runEffect(received);
		expect(calls).toHaveLength(2);
		const bound = Object.values(Object(calls[0]!.call.params[1])).find(
			(v) => v instanceof RecordId,
		);
		expect(bound).toEqual(id);
		const sent = Object.values(Object(calls[1]!.call.params[1])).find(
			(v) => v instanceof RecordId,
		);
		expect(sent).toEqual(new RecordId("reading", ["there", at]));
		expect(
			sent instanceof RecordId && Array.isArray(sent.id) && sent.id[1],
		).toBeInstanceOf(DateTime);
		const key =
			bound instanceof RecordId && Array.isArray(bound.id)
				? bound.id[1]
				: undefined;
		expect(key).toBeInstanceOf(DateTime);
		expect(String(key)).toBe(at.toISOString());
		expect(await storage.load()).toHaveLength(0);
	} finally {
		sending.resolve();
		restored.dispose();
		await client.close();
	}
});

test("complete generated and handwritten creates retain UPSERT CONTENT", async () => {
	const client = await connect();
	const doc = table("doc", {
		body: t.string(),
		title: t.string(),
		status: t.string().default("open"),
	});
	const hand = createStore(orm(client, doc));
	const generated = createStore(orm(client, fromTable(DocTable)));
	try {
		await hand.table("doc").create(data, { id: "a" }).committed;
		await generated
			.table("doc")
			.create({ ...data, status: "open" }, { id: "a" }).committed;
		const calls = await client.runEffect(received);
		expect(calls).toHaveLength(2);
		for (const call of calls) {
			expect(String(call.call.params[0])).toContain("UPSERT");
			expect(String(call.call.params[0])).toContain("CONTENT");
		}
	} finally {
		hand.dispose();
		generated.dispose();
		await client.close();
	}
});

test("a generated write takes its own native snapshot before storage is ready", async () => {
	const at = new DateTime("2026-01-01T00:00:00.123456789Z");
	const input = {
		name: "fixture",
		email: "test@example.invalid",
		address: { city: "here" },
		bio: null,
		score: 10,
		tags: new Set(["original"]),
		created_at: at,
	};
	const client = await connect({
		...input,
		id: new RecordId("person", "p"),
		phones: [],
		role: "member",
		updated_at: at,
		touched_at: at,
	});
	const gate = Promise.withResolvers<void>();
	const loading = Promise.withResolvers<void>();
	const storage = memoryStorage();
	const load = storage.load;
	storage.load = async () => {
		await loading.promise;
		return load();
	};
	const store = createStore(orm(client, fromTable(PersonTable)), {
		outboxScope,
		storage,
		gate: () => gate.promise,
	});
	try {
		const write = store.table("person").create(input, { id: "p" });
		input.tags.add("later");
		input.address.city = "later";
		loading.resolve();
		await store.ready;
		const expected = {
			...input,
			tags: new Set(["original"]),
			address: { city: "here" },
		};
		const pending = store.pending.getSnapshot()[0]?.data;
		const stored = decode((await storage.load())[0]!.payload);
		expect(stored).toMatchObject({ operation: { data: expected } });
		expect(pending).toEqual(expected);
		expect(pending?.created_at).toBeInstanceOf(DateTime);
		expect(pending?.created_at).not.toBe(at);
		if (pending?.tags instanceof Set) pending.tags.add("view");
		gate.resolve();
		await write.committed;
		const calls = await client.runEffect(received);
		expect(calls).toHaveLength(1);
		expect(Object.values(Object(calls[0]!.call.params[1]))).toContainEqual(
			expected,
		);
	} finally {
		loading.resolve();
		gate.resolve();
		store.dispose();
		await client.close();
	}
});

test("a later stored create cannot dispatch an earlier unpersisted write", async () => {
	const client = await connect();
	const storage = memoryStorage();
	const put = storage.put;
	const hold = Promise.withResolvers<void>();
	const opened = Promise.withResolvers<void>();
	delete storage.append;
	storage.put = async (seq, payload) => {
		if (seq === 1) await hold.promise;
		await put(seq, payload);
	};
	const store = createStore(orm(client, fromTable(DocTable)), {
		outboxScope,
		storage,
		gate: () => {
			opened.resolve();
			return opened.promise;
		},
	});
	try {
		await store.ready;
		const writer = store.table("doc");
		const earlier = writer.create(data, { id: "bad" });
		const later = writer.create(data, { id: "a" });
		await opened.promise;
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(await client.runEffect(received)).toHaveLength(0);
		const failure = new Error("storage failed");
		const rejected = earlier.committed.catch((error: unknown) => error);
		hold.reject(failure);
		expect(await rejected).toBe(failure);
		expect((await later.committed)?.status).toBe("open");
		expect(await client.runEffect(received)).toHaveLength(1);
		expect(await storage.load()).toHaveLength(0);
		expect(store.pending.getSnapshot()).toHaveLength(0);
	} finally {
		hold.resolve();
		store.dispose();
		await client.close();
	}
});

test("handwritten updates still fold into a pending create", async () => {
	const client = await connect();
	const gate = Promise.withResolvers<void>();
	const doc = table("doc", {
		body: t.string(),
		title: t.string(),
		status: t.string().default("open"),
	});
	const store = createStore(orm(client, doc), { gate: () => gate.promise });
	try {
		await store.ready;
		const writer = store.table("doc");
		const create = writer.create({ ...data, title: "before" }, { id: "a" });
		const update = writer.update("a", { title: data.title });
		expect(store.pending.getSnapshot()).toEqual([
			{ table: "doc", kind: "create", id: "a", data },
		]);
		gate.resolve();
		const [first, second] = await Promise.all([
			create.committed,
			update.committed,
		]);
		expect(first).toBeDefined();
		expect(Object.is(first, second)).toBe(true);
		const calls = await client.runEffect(received);
		expect(calls).toHaveLength(1);
		expect(Object.values(Object(calls[0]!.call.params[1]))).toContainEqual(
			data,
		);
	} finally {
		gate.resolve();
		store.dispose();
		await client.close();
	}
});
