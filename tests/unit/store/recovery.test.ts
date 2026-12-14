import { expect, test } from "bun:test";
import { RecordId, SurrealDecodeError, SurrealTimeoutError } from "surrealdb";
import { memoryStorage, type OutboxOp, type OutboxScope } from "../../../src";
import { decode, encode } from "../../../src/store/codec";
import { Outbox } from "../../../src/store/outbox";

const scope = { key: "a", current: () => "a" };
const op = (id = "first", value = 1): OutboxOp => ({
	table: "task",
	id,
	kind: "update",
	data: { value },
});
const row = (id = "first", value = 1) => ({
	id: new RecordId("task", id),
	value,
});
const lost = () => Promise.reject(new Error("answer lost"));
function queue(
	send: (op: OutboxOp) => Promise<unknown>,
	storage = memoryStorage(),
	outboxScope: OutboxScope = scope,
) {
	const requests: OutboxOp[] = [];
	const acknowledged: unknown[] = [];
	const outbox = new Outbox({
		storage,
		outboxScope,
		send(op) {
			requests.push(op);
			return send(op);
		},
		isOnline: () => true,
		isPermanent: () => false,
		retry: { minMs: 5, maxMs: 5 },
		acknowledge(_op, result) {
			acknowledged.push(result);
		},
	});
	return { outbox, requests, acknowledged, storage };
}

async function eventually(ready: () => boolean) {
	for (let i = 0; i < 100; i++) {
		if (ready()) return;
		await new Promise((resolve) => setTimeout(resolve, 2));
	}
	throw new Error("Outbox did not reach the expected state");
}

test("an unknown outcome blocks only that key and requires a current decision", async () => {
	const { outbox, requests, acknowledged, storage } = queue(async (write) => {
		if (write.id === "first" && write.data?.value === 1) return lost();
		return row(String(write.id), Number(write.data?.value));
	});
	const pending = outbox.enqueue(op());
	await eventually(() => outbox.unresolved().length === 1);
	const later = outbox.enqueue(op("first", 2));
	const independent = outbox.enqueue(op("second"));
	expect(await independent).toEqual(row("second"));
	expect(requests.map((x) => x.id)).toEqual(["first", "second"]);
	const issue = outbox.unresolved()[0]!;
	expect(issue.reason).toBe("outcome-unknown");
	expect(decode((await storage.load())[0]!.payload)).toMatchObject({
		phase: "outcome-unknown",
		operationId: issue.operationId,
		scope: "a",
		version: 2,
	});
	await expect(
		outbox.resolve(issue, { decision: "applied", row: row("other") }),
	).rejects.toThrow("match");
	await expect(
		outbox.resolve(issue, {
			decision: "applied",
			row: { id: new RecordId("other", "first") },
		}),
	).rejects.toThrow("match");
	await outbox.resolve(issue, { decision: "applied", row: row("first", 7) });
	await expect(
		outbox.resolve(issue, { decision: "not-applied" }),
	).rejects.toThrow("Stale");
	expect(await pending).toEqual(row("first", 7));
	expect(await later).toEqual(row("first", 2));
	expect(acknowledged).toEqual([
		row("second"),
		row("first", 7),
		row("first", 2),
	]);
	expect(requests.map((x) => x.data?.value)).toEqual([1, 1, 2]);
	expect(await storage.load()).toEqual([]);
});

test("legacy entries require an explicit owner and persist one review identity", async () => {
	const storage = memoryStorage();
	const original = encode(op());
	await storage.put(7, original);
	await expect(queue(lost, storage).outbox.ready).rejects.toThrow("legacy");
	expect(await storage.load()).toEqual([{ seq: 7, payload: original }]);
	const migrated = queue(lost, storage, { ...scope, legacy: "review" });
	await migrated.outbox.ready;
	const issue = migrated.outbox.unresolved()[0]!;
	expect(issue.reason).toBe("legacy");
	migrated.outbox.dispose();
	expect(migrated.outbox.unresolved()).toEqual([]);
	await expect(
		migrated.outbox.resolve(issue, { decision: "discard" }),
	).rejects.toThrow("scope changed");
	const other = queue(lost, storage, { key: "b", current: () => "b" });
	await other.outbox.ready;
	expect(other.outbox.getSnapshot()).toEqual([]);
	expect(other.outbox.unresolved()).toEqual([]);
	expect(other.requests).toEqual([]);
	const restart = queue(async () => row(), storage);
	await restart.outbox.ready;
	expect(restart.outbox.unresolved()).toEqual([issue]);
	expect(restart.requests).toEqual([]);
	await restart.outbox.resolve(issue, { decision: "not-applied" });
	await eventually(() => restart.acknowledged.length === 1);
	expect(restart.requests).toEqual([op()]);
	expect(migrated.requests).toEqual([]);
});

test("a decoder failure after an answered write cannot authorize replay", async () => {
	const { outbox, storage, requests } = queue(() =>
		Promise.reject(
			new SurrealDecodeError({
				statement: 0,
				cause: new Error("unexpected result"),
			}),
		),
	);
	void outbox.enqueue(op());
	await eventually(() => outbox.unresolved().length === 1);
	const issue = outbox.unresolved()[0]!;
	expect(issue.reason).toBe("invalid-result");
	await expect(
		outbox.resolve(issue, { decision: "not-applied" }),
	).rejects.toThrow("cannot be replayed");
	outbox.dispose();
	const next = queue(lost, storage);
	await next.outbox.ready;
	expect(next.outbox.unresolved()).toEqual([issue]);
	await next.outbox.resolve(issue, { decision: "applied", row: row() });
	expect(requests).toHaveLength(1);
	expect(next.requests).toHaveLength(0);
});

test("a stored intent precedes dispatch and survives a restart during send", async () => {
	const gate = Promise.withResolvers<unknown>();
	const original = queue(async () => gate.promise);
	const pending = original.outbox.enqueue(op());
	await eventually(() => original.requests.length === 1);
	const [entry] = await original.storage.load();
	expect(decode(entry!.payload)).toMatchObject({ phase: "sending" });
	const other = queue(lost, original.storage);
	await other.outbox.ready;
	const issue = other.outbox.unresolved()[0]!;
	expect(issue.reason).toBe("outcome-unknown");
	await expect(
		other.outbox.resolve(issue, { decision: "not-applied" }),
	).rejects.toThrow("active");
	gate.resolve(row());
	await pending;
	await expect(
		other.outbox.resolve(issue, { decision: "not-applied" }),
	).rejects.toThrow("revision");
	expect(other.requests).toEqual([]);
});

test("scope changes while claiming prevent dispatch and hide the optimistic row", async () => {
	let owner = "a";
	const storage = memoryStorage();
	const swap = storage.compareAndSwap!;
	storage.compareAndSwap = async (seq, old, next) => {
		const ok = await swap(seq, old, next);
		if (next && JSON.parse(next).phase === "sending") owner = "b";
		return ok;
	};
	const { outbox, requests } = queue(lost, storage, {
		key: "a",
		current: () => owner,
	});
	void outbox.enqueue(op());
	await eventually(() => owner === "b");
	expect(outbox.getSnapshot()).toEqual([]);
	expect(outbox.unresolved()).toEqual([]);
	await expect(outbox.enqueue(op())).rejects.toThrow("scope");
	expect(requests).toEqual([]);
	expect(await storage.load()).toHaveLength(1);
});

test("rejected storage removal keeps the proved revision and never issues another request", async () => {
	const storage = memoryStorage();
	const swap = storage.compareAndSwap!;
	let fail = true;
	storage.compareAndSwap = (seq, old, next) =>
		!next && fail
			? Promise.reject(new Error("remove failed"))
			: swap(seq, old, next);
	const { outbox, requests, acknowledged } = queue(lost, storage);
	const ticket = outbox.enqueue(op());
	await eventually(() => outbox.unresolved().length > 0);
	const issue = outbox.unresolved()[0]!;
	await expect(
		outbox.resolve(issue, { decision: "applied", row: row() }),
	).rejects.toThrow("remove failed");
	expect(acknowledged).toEqual([]);
	const cleanup = outbox.unresolved()[0]!;
	expect(cleanup.reason).toBe("cleanup");
	await expect(
		outbox.resolve(issue, { decision: "not-applied" }),
	).rejects.toThrow("Stale");
	await expect(
		outbox.resolve(cleanup, { decision: "not-applied" }),
	).rejects.toThrow("cannot be replayed");
	fail = false;
	await outbox.resolve(cleanup, { decision: "applied", row: row() });
	expect(await ticket).toEqual(row());
	expect(requests).toHaveLength(1);
});

test("sent timeout is held, discard settles the caller and a stale decision is refused", async () => {
	const { outbox, requests } = queue(() =>
		Promise.reject(new SurrealTimeoutError({ sent: true })),
	);
	const write = outbox.enqueue(op()).catch((error: unknown) => error);
	await eventually(() => outbox.unresolved().length === 1);
	const issue = outbox.unresolved()[0]!;
	await outbox.resolve(issue, { decision: "discard" });
	expect(await write).toEqual(new Error("Outbox write discarded"));
	await expect(
		outbox.resolve(issue, { decision: "not-applied" }),
	).rejects.toThrow("Stale");
	expect(requests).toHaveLength(1);
});

test("two memory owners cannot dispatch a dependent write ahead of a held send", async () => {
	const storage = memoryStorage();
	const gate = Promise.withResolvers<unknown>();
	const first = queue(() => gate.promise, storage);
	const other = queue(async () => row("first", 2), storage);
	await Promise.all([first.outbox.ready, other.outbox.ready]);
	const a = first.outbox.enqueue(op());
	await eventually(() => first.requests.length === 1);
	const b = other.outbox.enqueue(op("first", 2));
	// Let its append and immediate flush finish before releasing the first send.
	await new Promise<void>((resolve) => setImmediate(resolve));
	await other.outbox.flush();
	expect(other.requests).toEqual([]);
	gate.resolve(row());
	await a;
	await other.outbox.flush();
	await b;
	expect(other.requests).toEqual([op("first", 2)]);
	expect(await storage.load()).toEqual([]);
	first.outbox.dispose();
	other.outbox.dispose();
});
