import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { t, table } from "../../src";
import { type Send, sendThrough } from "../../src/migrator/errors";
import { applyHistory } from "../../src/migrator/history-write";
import {
	applied,
	checksum,
	historyChecksum,
	migrate,
	migrateWith,
	plan,
	rollback,
	rollbackWith,
} from "../../src/migrator/migrate";
import { analyzer } from "../../src/schema/ddl/entities";
import { withTestDb } from "./setup";

const catalog = Schema.Tuple([
	Schema.Struct({ tables: Schema.Record(Schema.String, Schema.String) }),
]);
const keep = table("keep", { body: t.string() });
const later = table("later", { body: t.string() });

/** Run the actual transaction, then drop the acknowledgement at the client boundary. */
const lost =
	(send: Send): Send =>
	(text, bindings) =>
		text.startsWith("BEGIN TRANSACTION;")
			? send(text, bindings).pipe(Effect.as([]))
			: send(text, bindings);

describe("Schema changes and migration history commit together", () => {
	const db = withTestDb({ perTest: true });

	test("an apply or undo failure preserves the previous schema, rows and history", async () => {
		const client = db().surreal;
		await client.query("DEFINE TABLE _migrations SCHEMALESS;");
		const observer = await client.fork();
		try {
			const up = ["DEFINE TABLE keep SCHEMALESS;"];
			const down = ["REMOVE TABLE keep;", "REMOVE TABLE missing;"];
			const entry = {
				ordinal: 1,
				appliedAt: "2027-01-01T00:00:00.000Z",
				up,
				down,
				checksum: checksum(up),
			};
			const snapshot = { head: null, count: 0, revision: null };
			const send = sendThrough(client);
			const write = (statements: string[]) =>
				Effect.runPromise(
					applyHistory(
						send,
						snapshot,
						{ ...entry, historyChecksum: historyChecksum(entry) },
						statements,
					),
				);
			await expect(write([...up, "REMOVE TABLE missing;"])).rejects.toThrow();
			expect(await observer.query("SELECT * FROM _migrations;")).toEqual([[]]);
			const [info] = await observer.query("INFO FOR DB;", { decoder: catalog });
			expect(info.tables.keep).toBeUndefined();

			const first = await write(up);
			await client.query('CREATE keep:one SET body = "kept";');
			await expect(rollback(client)).rejects.toThrow();
			expect(await applied(observer)).toEqual([first]);
			expect(await observer.query("SELECT VALUE body FROM keep;")).toEqual([
				["kept"],
			]);
		} finally {
			await observer.close();
		}
	});

	test("a missing acknowledgement requires independent readback on apply and undo", async () => {
		const client = db().surreal;
		const observer = await client.fork();
		try {
			const send = lost(sendThrough(client));
			await expect(
				Effect.runPromise(migrateWith(send, [keep])),
			).rejects.toThrow(/acknowledgement/);
			expect(await applied(observer)).toHaveLength(1);
			expect((await plan(observer, [keep])).up).toEqual([]);
			expect(await migrate(observer, [keep])).toBeNull();
			await expect(Effect.runPromise(rollbackWith(send))).rejects.toThrow(
				/acknowledgement/,
			);
			expect(await applied(observer)).toEqual([]);
			expect(await rollback(observer)).toBeNull();
			const [info] = await observer.query("INFO FOR DB;", { decoder: catalog });
			expect(info.tables.keep).toBeUndefined();
		} finally {
			await observer.close();
		}
	});

	test("a stale undo cannot remove a replacement table after a concurrent reapply", async () => {
		const client = db().surreal;
		const observer = await client.fork();
		try {
			const original = await migrate(client, [keep]);
			const raw = sendThrough(client);
			const stale: Send = (sql, bindings) =>
				Effect.gen(function* () {
					if (sql.startsWith("BEGIN TRANSACTION;")) {
						yield* Effect.promise(async () => {
							await rollback(observer);
							await migrate(observer, [keep]);
							await observer.query('CREATE keep:one SET body = "replacement";');
						});
					}
					return yield* raw(sql, bindings);
				});
			await expect(Effect.runPromise(rollbackWith(stale))).rejects.toThrow(
				/Migration history changed/,
			);
			const entries = await applied(observer);
			expect(entries).toHaveLength(1);
			expect(String(entries[0]?.id)).not.toBe(String(original?.id));
			expect(await observer.query("SELECT VALUE body FROM keep;")).toEqual([
				["replacement"],
			]);
		} finally {
			await observer.close();
		}
	});

	test("a table populated after the read is checked again before rebuilding its index", async () => {
		const client = db().surreal;
		const observer = await client.fork();
		const old = analyzer("first", { tokenizers: ["BLANK"] });
		const changed = analyzer("first", {
			tokenizers: ["BLANK"],
			filters: ["LOWERCASE"],
		});
		const posts = table("post", { body: t.string() }).index("words", {
			fields: ["body"],
			fulltext: { analyzer: "first" },
		});
		try {
			await migrate(client, [old, posts]);
			const before = await applied(observer);
			const raw = sendThrough(client);
			const populate: Send = (query, bindings) =>
				Effect.gen(function* () {
					if (query.startsWith("BEGIN TRANSACTION;"))
						yield* sendThrough(observer)('CREATE post:one SET body = "Mixed";');
					return yield* raw(query, bindings);
				});
			await expect(
				Effect.runPromise(migrateWith(populate, [changed, posts])),
			).rejects.toThrow(/Stage the analyzer/);
			expect(await applied(observer)).toEqual(before);
			expect(
				await observer.query(
					'SELECT VALUE body FROM post WHERE body @@ "Mixed"; SELECT VALUE body FROM post WHERE body @@ "mixed";',
				),
			).toEqual([["Mixed"], []]);
			expect((await plan(observer, [old, posts])).up).toEqual([]);
		} finally {
			await observer.close();
		}
	});
	test("only one of a simultaneous apply and rollback can change the same revision", async () => {
		const client = db().surreal;
		const observer = await client.fork();
		try {
			await migrate(client, [keep]);
			const ready = Promise.withResolvers<void>();
			let count = 0;
			const together =
				(raw: Send): Send =>
				(text, bindings) =>
					Effect.gen(function* () {
						if (text.startsWith("BEGIN TRANSACTION;")) {
							if (++count === 2) ready.resolve();
							yield* Effect.promise(() => ready.promise);
						}
						return yield* raw(text, bindings);
					});
			const results = await Promise.allSettled([
				Effect.runPromise(
					migrateWith(together(sendThrough(client)), [keep, later]),
				),
				Effect.runPromise(rollbackWith(together(sendThrough(observer)))),
			]);
			expect(count).toBe(2);
			expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
			const created = results[0]?.status === "fulfilled";
			expect(await applied(observer)).toHaveLength(created ? 2 : 0);
			const [info] = await observer.query("INFO FOR DB;", { decoder: catalog });
			expect(
				Object.keys(info.tables)
					.filter((n) => n !== "_migrations")
					.sort(),
			).toEqual(created ? ["keep", "later"] : []);
		} finally {
			await observer.close();
		}
	});
});
