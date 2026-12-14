import { expect, test } from "bun:test";
import {
	indexedDbStorage,
	memoryStorage,
	type OutboxStorage,
} from "../../../src";
import * as outbox from "../../../src/store/outbox";

test("existing storage factories and custom stores keep their public contract", async () => {
	expect(outbox.indexedDbStorage).toBe(indexedDbStorage);
	expect(outbox.memoryStorage).toBe(memoryStorage);
	const { load, put, remove } = memoryStorage();
	const legacy: OutboxStorage = { load, put, remove };
	expect(legacy.compareAndSwap).toBeUndefined();
	await legacy.put(3, "first");
	const original = await legacy.load();
	await legacy.put(3, "replacement");
	expect(original).toEqual([{ seq: 3, payload: "first" }]);
	expect(await legacy.load()).toEqual([{ seq: 3, payload: "replacement" }]);
	await legacy.remove(3);
	await legacy.remove(3);
	expect(await legacy.load()).toEqual([]);
});

test("memory compares the exact current payload, including the empty string", async () => {
	const db = memoryStorage();
	const cas = db.compareAndSwap;
	if (!cas) throw new Error("memory storage lacks compareAndSwap");
	expect(await cas(1, "gone", "new")).toBe(false);
	expect(await cas(1, undefined, "")).toBe(true);
	expect(await cas(1, undefined, "stale")).toBe(false);
	expect(await cas(1, "", "current")).toBe(true);
	expect(await cas(1, "", undefined)).toBe(false);
	expect(await db.load()).toEqual([{ seq: 1, payload: "current" }]);
	expect(await cas(1, "current", undefined)).toBe(true);
	expect(await cas(1, "current", "stale")).toBe(false);
	expect(await db.load()).toEqual([]);
});

test("only one writer can replace or remove the same stored payload", async () => {
	const db = memoryStorage();
	const cas = db.compareAndSwap;
	if (!cas) throw new Error("memory storage lacks compareAndSwap");
	await db.put(1, "old");
	const replaced = cas(1, "old", "new");
	const removed = cas(1, "old", undefined);
	expect(await Promise.all([replaced, removed])).toEqual([true, false]);
	expect(await db.load()).toEqual([{ seq: 1, payload: "new" }]);
	await db.remove(1);
	expect(await cas(1, "new", "stale")).toBe(false);
});
