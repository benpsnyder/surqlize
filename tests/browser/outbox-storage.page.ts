import { indexedDbStorage, Outbox } from "../../src/store/outbox";
import { restore } from "../../src/store/outbox-recovery";
import { checkOutboxQuota } from "./outbox-quota";
import { checkOutboxRaces } from "./outbox-races";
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

async function groupedAbort() {
	const scope = { key: "group-abort", current: () => "group-abort" };
	const storage = indexedDbStorage("group-abort");
	const observer = indexedDbStorage("group-abort");
	const { append, appendOrReplace: fold, compareAndSwap } = storage;
	if (!append || !fold || !compareAndSwap)
		throw new Error("Missing atomic storage");
	const value = (payload: string) =>
		restore(payload, scope)?.operation.data?.value;
	const appended: unknown[] = [];
	const proposed: unknown[][] = [];
	const sent: unknown[] = [];
	const acknowledged: unknown[] = [];
	let transitions = 0;
	let writes = 0;
	let online = false;
	const durable = Promise.withResolvers<void>();
	storage.append = (payload) => {
		appended.push(value(payload));
		return append(payload);
	};
	storage.compareAndSwap = (...args) => {
		transitions++;
		return compareAndSwap(...args);
	};
	storage.appendOrReplace = async (payload, tail) => {
		proposed.push([
			value(tail.expected),
			value(payload),
			value(tail.replacement),
		]);
		if (proposed.length !== 1) return fold(payload, tail);

		// Abort the successful put, then read from a separate connection
		// before releasing the next queued edit. Propagate the real rejection.
		let attempted: ReturnType<typeof fold> | undefined;
		await afterSuccess(() => {
			attempted = fold(payload, tail);
			return attempted;
		}, true);
		const rows = await observer.load();
		check(
			rows.length === 1 &&
				rows[0]?.seq === tail.seq &&
				rows[0].payload === tail.expected,
			"Grouped abort changed the original row",
		);
		if (!attempted) throw new Error("Missing replacement attempt");
		return attempted;
	};
	const queue = new Outbox({
		storage,
		outboxScope: scope,
		isOnline: () => online,
		isPermanent: () => false,
		retry: { minMs: 60000, maxMs: 60000 },
		onWrite: () => {
			if (++writes === 3) durable.resolve();
		},
		send: async (op) => {
			sent.push(op.data?.value);
			return op.data?.value;
		},
		acknowledge: (_, row) => {
			acknowledged.push(row);
		},
	});
	try {
		await queue.ready;
		const edit = (value: number) =>
			queue.enqueue({
				kind: "update",
				table: "item",
				id: "one",
				data: { value },
			});
		const first = edit(1);
		const second = edit(2);
		const third = edit(3);
		const fourth = edit(4);
		const results = Promise.allSettled([first, second, third, fourth]);
		await durable.promise;
		const rows = await observer.load();
		check(
			JSON.stringify(proposed) === "[[1,2,4],[3,4,4]]" &&
				appended.join() === "1,3" &&
				writes === 3 &&
				transitions === 0,
			"Unexpected grouped replacement attempts or writes",
		);
		check(
			rows.map(({ payload }) => value(payload)).join() === "1,4" &&
				queue
					.getSnapshot()
					.map((op) => op.data?.value)
					.join() === "1,4",
			"Grouped abort lost the original or the recovered edits",
		);
		online = true;
		await queue.flush();
		const [a, b, c, d] = await results;
		check(
			a.status === "fulfilled" &&
				a.value === 1 &&
				b.status === "rejected" &&
				b.reason instanceof DOMException &&
				b.reason.name === "AbortError" &&
				c.status === "fulfilled" &&
				c.value === 4 &&
				d.status === "fulfilled" &&
				d.value === 4,
			"Wrong callers settled after grouped abort",
		);
		check(
			sent.join() === "1,4" &&
				acknowledged.join() === "1,4" &&
				writes === 3 &&
				transitions === 6 &&
				(await observer.load()).length === 0,
			"Grouped abort replay or cleanup mismatch",
		);
	} finally {
		queue.dispose();
	}
}

async function burst() {
	const storage = indexedDbStorage("pending-update-burst");
	const append = storage.appendOrReplace;
	if (!append) throw new Error("Missing tail comparison");
	let transactions = 0;
	storage.appendOrReplace = (payload, tail) => {
		transactions++;
		return append(payload, tail);
	};
	let saved = 0;
	let online = false;
	const durable = Promise.withResolvers<void>();
	const sent: unknown[] = [];
	const q = new Outbox({
		storage,
		outboxScope: { key: "burst", current: () => "burst" },
		isOnline: () => online,
		isPermanent: () => false,
		retry: { minMs: 60000, maxMs: 60000 },
		acknowledge: () => {},
		onWrite: () => {
			if (++saved === 128) durable.resolve();
		},
		send: async (op) => {
			sent.push(op.data);
			return op.data;
		},
	});
	try {
		await q.ready;
		const pending = Array.from({ length: 128 }, (_, n) =>
			q.enqueue({
				kind: "update",
				table: "task",
				id: "a",
				data: {
					...(n === 0
						? Object.fromEntries(
								Array.from({ length: 11 }, (_, i) => [`field${i}`, 1000]),
							)
						: {}),
					[`field${n % 11}`]: 1000 + n,
					last: 1000 + n,
					nested: { [String(1000 + n)]: 1000 + n },
				},
			}),
		);
		await durable.promise;
		check((await storage.load()).length === 1, "Lost the ready tail");
		check(
			transactions === 4,
			`Expected four tail transactions, got ${transactions}`,
		);
		online = true;
		await q.flush();
		const values = await Promise.all(pending);
		check(
			sent.length === 1 && values.every((row) => row === sent[0]),
			"Split callers",
		);
		const expected = Object.fromEntries(
			Array.from({ length: 11 }, (_, i) => [
				`field${(117 + i) % 11}`,
				1117 + i,
			]),
		);
		const value = sent[0] as Record<string, unknown>;
		check(
			Object.entries(expected).every(([key, n]) => value[key] === n) &&
				value.last === 1127 &&
				JSON.stringify(value.nested) === '{"1127":1127}',
			"Changed field order or nested merge semantics",
		);
		check((await storage.load()).length === 0, "Stale stored burst");
	} finally {
		q.dispose();
	}
}

const result = await verify()
	.then(editFailure)
	.then(groupedAbort)
	.then(burst)
	.then(checkOutboxRaces)
	.then(checkOutboxQuota)
	.then(recovery)
	.then(
		() => "passed",
		(error: unknown) => String(error),
	);
await fetch("/result", { method: "POST", body: result });
