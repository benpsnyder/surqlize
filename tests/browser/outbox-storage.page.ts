import { indexedDbStorage, Outbox } from "../../src/store/outbox";
import { recovery } from "./outbox-recovery.page";

function check(ok: boolean, message: string) {
	if (!ok) throw new Error(message);
}

// Capture success on the real request before the transaction's final event.
// An explicit abort at this point must roll back a write that succeeded.
async function afterSuccess(operation: () => Promise<unknown>, abort: boolean) {
	const original = IDBDatabase.prototype.transaction;
	const events: string[] = [];
	IDBDatabase.prototype.transaction = function (...args) {
		const tx = original.apply(this, args);
		tx.addEventListener("complete", () => events.push("complete"));
		tx.addEventListener("abort", () => events.push("abort"));
		tx.addEventListener(
			"success",
			(event) => {
				if (!(event.target instanceof IDBRequest)) return;
				const result: unknown = event.target.result;
				if (
					result instanceof IDBCursor ||
					(result === null && tx.mode === "readwrite")
				)
					return;
				events.push("success");
				if (abort) tx.abort();
			},
			true,
		);
		return tx;
	};
	try {
		await operation().then(
			() => events.push("resolved"),
			(error: unknown) => {
				check(
					error instanceof DOMException && error.name === "AbortError",
					"Unexpected transaction error",
				);
				events.push("rejected");
			},
		);
		const expected = abort
			? "success,abort,rejected"
			: "success,complete,resolved";
		check(
			events.join() === expected,
			`Expected ${expected}, saw ${events.join()}`,
		);
	} finally {
		IDBDatabase.prototype.transaction = original;
	}
}

// A prior release stored the encoded string under its number in version one.
function seed(name: string) {
	return new Promise<void>((resolve, reject) => {
		const request = indexedDB.open(name, 1);
		request.onupgradeneeded = () => {
			request.result.createObjectStore("ops").put("old", 1);
		};
		request.onsuccess = () => {
			request.result.close();
			resolve();
		};
		request.onerror = () => reject(request.error);
	});
}

async function verify() {
	const name = "outbox-fixture";
	await seed(name);
	const first = indexedDbStorage(name);
	const second = indexedDbStorage(name);
	check((await first.load())[0]?.payload === "old", "Lost version-one row");
	await afterSuccess(() => first.put(1, "uncommitted"), true);
	await afterSuccess(() => first.remove(1), true);
	await afterSuccess(() => first.load(), true);
	const append = first.append;
	if (!append) throw new Error("IndexedDB lacks atomic append");
	await afterSuccess(() => append("aborted"), true);
	const fold = first.appendOrReplace;
	if (!fold) throw new Error("Missing tail comparison");
	await afterSuccess(
		() => fold("new", { seq: 1, expected: "old", replacement: "folded" }),
		true,
	);
	await afterSuccess(
		() => fold("new", { seq: 1, expected: "wrong", replacement: "folded" }),
		true,
	);
	const left = first.compareAndSwap;
	const right = second.compareAndSwap;
	if (!left || !right) throw new Error("IndexedDB lacks compareAndSwap");
	await afterSuccess(() => left(2, undefined, "aborted"), true);
	await afterSuccess(() => left(1, "old", "aborted"), true);
	await afterSuccess(() => left(1, "old", undefined), true);
	const snapshot = await second.load();
	check(
		snapshot.length === 1 && snapshot[0]?.payload === "old",
		"Aborted changes became visible",
	);
	await afterSuccess(() => left(1, "old", "committed"), false);
	check(
		(await second.load())[0]?.payload === "committed",
		"Missing committed replacement",
	);
	await afterSuccess(() => first.put(1, "replaced"), false);
	await afterSuccess(() => first.load(), false);
	check(
		(await second.load())[0]?.payload === "replaced",
		"Direct put did not replace the old value",
	);
	await afterSuccess(() => first.remove(1), false);
	await first.remove(1);
	check(!(await left(1, "replaced", "stale")), "Removed item came back");
	const inserted = await Promise.all([
		left(1, undefined, ""),
		right(1, undefined, "second"),
	]);
	check(inserted[0] !== inserted[1], "Two writers claimed the same key");
	const winner = inserted[0] ? "" : "second";
	check((await first.load())[0]?.payload === winner, "Incorrect insert winner");
	const [replaced, removed] = await Promise.all([
		left(1, winner, "new"),
		right(1, winner, undefined),
	]);
	check(replaced !== removed, "Two writers changed the same value");
	check(!(await left(1, winner, "stale")), "Stale replacement succeeded");
	check(!(await right(1, winner, undefined)), "Stale removal succeeded");
	const reopened = await indexedDbStorage(name).load();
	check(
		replaced
			? reopened.length === 1 && reopened[0]?.payload === "new"
			: reopened.length === 0,
		"Wrong state on reopen",
	);
	check(snapshot[0]?.payload === "old", "A prior snapshot changed");
}

async function editFailure() {
	const storage = indexedDbStorage("fold-failure");
	const sent: string[] = [];
	const saved = Promise.withResolvers<void>();
	const last = Promise.withResolvers<void>();
	let count = 0,
		online = false;
	const q = new Outbox({
		storage,
		outboxScope: { key: "a", current: () => "a" },
		isOnline: () => online,
		isPermanent: () => false,
		retry: { minMs: 60000, maxMs: 60000 },
		acknowledge: () => {},
		onWrite: () => {
			if (++count === 1) saved.resolve();
			else last.resolve();
		},
		send: async (op) => {
			sent.push(String(op.data?.value));
			return op.data?.value;
		},
	});
	try {
		await q.ready;
		const edit = (value: string) =>
			q.enqueue({ kind: "update", table: "item", id: "one", data: { value } });
		const original = edit("original");
		await saved.promise;
		const before = await storage.load();
		await afterSuccess(() => edit("failed"), true);
		check(
			JSON.stringify(await storage.load()) === JSON.stringify(before),
			"Aborted fold changed storage",
		);
		check(
			q.getSnapshot().length === 1 &&
				q.getSnapshot()[0]?.data?.value === "original",
			"Aborted edit replaced the optimistic row",
		);
		const newest = edit("newest");
		await last.promise;
		online = true;
		await q.flush();
		check(
			(await Promise.all([original, newest])).join() === "newest,newest" &&
				sent.join() === "newest",
			"Earlier caller lost on edit failure",
		);
	} finally {
		q.dispose();
	}
}

const result = await verify()
	.then(editFailure)
	.then(recovery)
	.then(
		() => "passed",
		(error: unknown) => String(error),
	);
await fetch("/result", { method: "POST", body: result });
