import { expect, test } from "bun:test";
import {
	applyOverlay,
	createStore,
	memoryStorage,
	orm,
	t,
	table,
} from "../../src";
import { fromTable } from "../../src/surrealkit";
import { DocTable, PersonTable } from "../fixtures/surrealkit/example";
import { outboxScope, queued } from "../helpers/outbox";
import { withTestDb } from "./setup";

const getDb = withTestDb({
	setup: async ({ surreal }) => {
		await surreal.query(`DEFINE TABLE doc SCHEMAFULL;
			DEFINE FIELD body ON doc TYPE string;
			DEFINE FIELD title ON doc TYPE string;
			DEFINE FIELD status ON doc TYPE string DEFAULT 'open';
			DEFINE FIELD note ON doc TYPE option<string>;
			DEFINE FIELD source ON doc TYPE string DEFAULT 'new' READONLY;
			DEFINE TABLE audit SCHEMALESS;
			DEFINE EVENT history ON doc WHEN $after.id = doc:replay THEN { CREATE audit SET action = $event; };`);
	},
});
const doc = fromTable(DocTable);
const handwritten = table("doc", {
	body: t.string(),
	title: t.string(),
	status: t.string().default("open"),
});
const data = { body: "text", title: "title" };
test("a store create lets the server supply defaults for both kinds of table", async () => {
	const { surreal } = getDb();
	const hand = createStore(orm(surreal, handwritten));
	const generated = createStore(orm(surreal, doc).validated());
	try {
		const a = hand.table("doc").create(data, { id: "hand" });
		const b = generated.table("doc").create(data, { id: "generated" });
		expect((await a.committed)?.status).toBe("open");
		expect((await b.committed)?.status).toBe("open");
		expect(generated.pending.getSnapshot()).toHaveLength(0);
		expect(hand.pending.getSnapshot()).toHaveLength(0);
	} finally {
		hand.dispose();
		generated.dispose();
	}
});
test("replaying a generated create keeps the assigned id and accepts subsequent writes", async () => {
	const { surreal } = getDb();
	const db = orm(surreal, doc);
	await surreal.query(
		`CREATE doc:replay SET title = 'before', body = 'text', note = 'keep', status = 'closed', source = 'original';`,
	);
	const storage = memoryStorage();
	await storage.put(
		1,
		queued({ table: "doc", kind: "create", id: "replay", data }),
	);
	const store = createStore(db, { outboxScope, storage });
	try {
		await store.ready;
		const later = store.table("doc").create(data, { id: "next" });
		await later.committed;
		const row = await db.select("doc", "replay").only();
		expect(row?.status).toBe("closed");
		const [rows, events] =
			await surreal.query(`SELECT note, source FROM doc:replay;
			SELECT VALUE action FROM audit ORDER BY action;`);
		expect(rows).toEqual([{ note: "keep", source: "original" }]);
		expect(events).toEqual(["CREATE", "UPDATE"]);
		expect(row?.title).toBe(data.title);
		expect(await storage.load()).toHaveLength(0);
	} finally {
		store.dispose();
	}
});

test("queued generated creates, removals and nested merges settle in order", async () => {
	const { surreal } = getDb();
	await surreal.query(`DEFINE TABLE person SCHEMALESS;
		DEFINE FIELD created_at ON person TYPE datetime DEFAULT time::now();
		DEFINE FIELD updated_at ON person TYPE datetime DEFAULT time::now();
		DEFINE FIELD touched_at ON person TYPE datetime DEFAULT time::now();
		DEFINE FIELD role ON person TYPE string DEFAULT 'member';
		DEFINE FIELD phones ON person TYPE array DEFAULT [];
		DEFINE FIELD tags ON person TYPE set<string> DEFAULT <set>[];
		DEFINE TABLE person_history SCHEMALESS;
		DEFINE EVENT track ON person THEN {CREATE person_history SET action = $event;};`);
	const gate = Promise.withResolvers<void>();
	const storage = memoryStorage();
	const db = orm(surreal, fromTable(PersonTable));
	const store = createStore(db, {
		gate: () => gate.promise,
		outboxScope,
		storage,
	});
	try {
		await store.ready;
		const input = {
			name: "fixture",
			email: "test@example.invalid",
			address: { city: "here" },
			bio: null,
			score: 10,
			nickname: "note",
		};
		const writer = store.table("person");
		const create = writer.create(input, { id: "p" });
		const remove = writer.update("p", { nickname: undefined });
		const patch = { address: { zip: "new" } };
		const update = writer.update("p", patch);
		const next = writer.update("p", { address: { district: "near" } });
		input.address.city = "changed";
		patch.address.zip = "changed";
		const saved = await storage.load();
		const [preview] = applyOverlay<{
			id: unknown;
			address: unknown;
			nickname?: string;
		}>([], store.pending.getSnapshot(), (row) => String(row.id), true);
		gate.resolve();
		const [created, removed, updated, final] = await Promise.all([
			create.committed,
			remove.committed,
			update.committed,
			next.committed,
		]);
		expect(saved).toHaveLength(4);
		expect(created?.nickname).toBe("note");
		expect(removed?.nickname).toBeUndefined();
		expect(updated?.address).toEqual({ city: "here", zip: "new" });
		const address = { city: "here", zip: "new", district: "near" };
		expect(final?.address).toEqual(address);
		expect(preview?.address).toEqual(address);
		expect(preview).not.toHaveProperty("nickname");
		const row = await db.select("person", "p").only();
		expect(row?.address).toEqual(address);
		expect(row?.nickname).toBeUndefined();
		expect(
			await surreal.query(
				"SELECT VALUE action FROM person_history ORDER BY action",
			),
		).toEqual([["CREATE", "UPDATE", "UPDATE", "UPDATE"]]);
		expect(await storage.load()).toHaveLength(0);
	} finally {
		gate.resolve();
		store.dispose();
	}
});
