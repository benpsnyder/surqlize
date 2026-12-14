import { expect, test } from "bun:test";
import { DateTime, RecordId, type RecordIdValue } from "surrealdb";
import { createStore, memoryStorage, orm, t, table } from "../../src";
import { encode } from "../../src/store/codec";
import { advance, fresh } from "../../src/store/outbox-recovery";
import { outboxScope, queued } from "../helpers/outbox";
import { withTestDb } from "./setup";

const getDb = withTestDb({ perTest: true });
const cases: [string, RecordIdValue, RecordIdValue][] = [
	["small integer", 1n, 1],
	["negative integer", -1, -1n],
	["integer boundary", 2n ** 53n, 2 ** 53],
	["large integer", 2 ** 60, 2n ** 60n],
	["tuple", [1n], [1]],
	["object", { z: 2n, a: 1n }, { a: 1, z: 2 }],
	["timestamp", [new Date(0)], [new DateTime(new Date(0))]],
	[
		"nested record",
		[new RecordId("line item", { n: 1n })],
		[new RecordId("line item", { n: 1 })],
	],
	["string", "1", "1"],
];

for (const [label, id, next] of cases) {
	test(`a pending ${label} keeps its place across storage and server readback`, async () => {
		const { surreal } = getDb();
		const items = table("line item", { title: t.string() });
		const storage = memoryStorage();
		const op = {
			table: "line item",
			id,
			kind: "create" as const,
			data: { title: "first" },
		};
		// The operation committed before its answer was lost. On restart the
		// database can return a different JS representation of the same key.
		await surreal.query(
			"DEFINE TABLE ⟨line item⟩ SCHEMALESS; DEFINE TABLE history SCHEMALESS; DEFINE EVENT track ON ⟨line item⟩ THEN { CREATE history SET title = $after.title; };",
		);
		await surreal.query("CREATE $item SET title = 'first';", {
			bindings: { item: new RecordId(op.table, id) },
		});
		const read = () =>
			surreal.query(
				"SELECT VALUE title FROM ⟨line item⟩; SELECT VALUE title FROM history ORDER BY title;",
			);
		await storage.put(
			1,
			encode(advance(fresh(op, outboxScope.key), "outcome-unknown")),
		);
		await storage.put(
			2,
			queued({ ...op, kind: "update", id: next, data: { title: "second" } }),
		);
		const store = createStore(orm(surreal, items), { storage, outboxScope });
		try {
			await store.ready;
			await store.pending.flush();
			expect(await read()).toEqual([["first"], ["first"]]);
			const issue = store.pending.unresolved()[0]!;
			expect(issue.operation.id).toEqual(id);
			const [row] = await surreal.query("SELECT * FROM ONLY $item;", {
				bindings: { item: new RecordId(op.table, next) },
			});
			await store.pending.resolve(issue, { decision: "applied", row });
			await store.pending.flush();
			expect(await read()).toEqual([["second"], ["first", "second"]]);
			expect(await storage.load()).toEqual([]);
		} finally {
			store.dispose();
		}
	});
}
