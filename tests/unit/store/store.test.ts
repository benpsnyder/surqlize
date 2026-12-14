import { describe, expect, test } from "bun:test";
import {
	DateTime,
	Decimal,
	RecordId,
	SurrealConnectionUnavailableError,
	SurrealQueryError,
	SurrealThrownError,
	Uuid,
} from "surrealdb";
import {
	createStore,
	memoryStorage,
	orm,
	type StoreOptions,
	type SurrealConnection,
	t,
	table,
} from "../../../src";
import type { Orm } from "../../../src/schema/orm";
import type { ConnectionEvents } from "../../../src/store";
import { encode } from "../../../src/store/codec";
import { outboxScope, queued } from "../../helpers/outbox";

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

const doc = table("doc", {
	tags: t.set(t.string()),
	any: t.any(),
	raw: t.bytes(),
});

/** A store over an ORM that is not connected: asking for a query only renders it. */
function render() {
	const db = orm({} as SurrealConnection, doc);
	const store = createStore(db);
	return {
		store,
		any: (value: unknown) =>
			store.query("doc", (q) => q.where({ any: { eq: value as never } })),
	};
}

describe("Store query keys", () => {
	test("queries that bind different sets are different stores", () => {
		const { store } = render();
		const a = store.query("doc", (q) => q.where({ tags: new Set(["a"]) }));
		const b = store.query("doc", (q) => q.where({ tags: new Set(["b"]) }));
		expect(a).not.toBe(b);
		expect(a).toBe(
			store.query("doc", (q) => q.where({ tags: new Set(["a"]) })),
		);
	});

	test("a set, an array and a map are told apart from each other and from an object", () => {
		const { any } = render();
		const stores = [
			any(new Set(["a"])),
			any(["a"]),
			any(new Map([["a", 1]])),
			any({ a: 1 }),
			any(new Set([1])),
			any(new Set(["1"])),
		];
		expect(new Set(stores).size).toBe(stores.length);
	});

	test("a set inside an array or an object is told apart", () => {
		const { any } = render();
		expect(any([new Set(["a"])])).not.toBe(any([new Set(["b"])]));
		expect(any({ x: new Set(["a"]) })).not.toBe(any({ x: new Set(["b"]) }));
		expect(any({ x: new Set(["a"]) })).toBe(any({ x: new Set(["a"]) }));
	});

	test("bytes and array buffers are told apart by content", () => {
		const { any } = render();
		const bytes = (...n: number[]) => new Uint8Array(n);
		expect(any(bytes(1, 2))).toBe(any(bytes(1, 2)));
		expect(any(bytes(1, 2))).not.toBe(any(bytes(1, 3)));
		expect(any(bytes(1, 2).buffer)).toBe(any(bytes(1, 2).buffer));
		expect(any(bytes(1, 2).buffer)).not.toBe(any(bytes(1, 3).buffer));
		// The same bytes in another container are another kind of value.
		expect(any(bytes(1, 2))).not.toBe(any(bytes(1, 2).buffer));
		expect(any(bytes(1, 2))).not.toBe(any([1, 2]));
	});

	test("SDK values are told apart from the text and number they print as", () => {
		const { any } = render();
		const iso = "2026-01-02T03:04:05.000Z";
		const uuid = "018f2c80-5b77-7a52-8f1a-4a3c8c1c5d11";
		expect(any(new Date(iso))).toBe(any(new Date(iso)));
		expect(any(new Date(iso))).not.toBe(any(iso));
		expect(any(new RecordId("a", "b"))).toBe(any(new RecordId("a", "b")));
		expect(any(new RecordId("a", "b"))).not.toBe(any("a:b"));
		expect(any(new RecordId("a", "b"))).not.toBe(any(new RecordId("a", "c")));
		expect(any(new Uuid(uuid))).not.toBe(any(uuid));
		expect(any(new Decimal("1.5"))).not.toBe(any(new Decimal("1.6")));
		expect(any(new Decimal("1.5"))).not.toBe(any(1.5));
		expect(any(new DateTime("2026-01-01T00:00:00.000000001Z"))).not.toBe(
			any(new DateTime("2026-01-01T00:00:00.000000002Z")),
		);
	});

	test("kinds of class are told apart, and a value that cannot be rendered does not throw", () => {
		const { any } = render();
		class A {}
		class B {}
		expect(any(new A())).not.toBe(any(new B()));

		// A bigint made `JSON.stringify` throw. It is another value than the number.
		expect(any(5n)).toBe(any(5n));
		expect(any(5n)).not.toBe(any(5));
		expect(any(5n)).not.toBe(any("5"));

		const loop: Record<string, unknown> = { a: 1 };
		loop.self = loop;
		expect(() => any(loop)).not.toThrow();
		expect(() => any(Symbol("s"))).not.toThrow();
		expect(() => any(() => 1)).not.toThrow();
		expect(() => any(Object.create(null))).not.toThrow();
		expect(any(Symbol("a"))).not.toBe(any(Symbol("b")));
	});
});

/** A connection that counts what is subscribed to it and what has left. */
function countingConnection() {
	const state = { subscribed: 0, left: 0 };
	const connection: ConnectionEvents = {
		subscribe() {
			state.subscribed++;
			return () => {
				state.left++;
			};
		},
	};
	return { connection, state };
}

/**
 * An ORM that answers from memory: no rows, a live query that can be counted,
 * and writes that fail as `failure` says, by default as a dropped connection does.
 */
function fakeDb(
	failure: (attempt: number) => Error | undefined = () =>
		new SurrealConnectionUnavailableError({ reason: "closed" }),
) {
	const state = { liveOpened: 0, liveClosed: 0, reads: 0, writes: 0 };
	const write = () => {
		const chain = {
			content: () => chain,
			merge: () => chain,
			execute: async () => {
				const error = failure(++state.writes);
				if (error) throw error;
				return [{ id: "x" }];
			},
		};
		return chain;
	};
	const db = {
		select: (tb: string) => ({
			prepare: () => ({ query: `SELECT * FROM ${tb}`, bindings: {} }),
			execute: async () => {
				state.reads++;
				return [];
			},
		}),
		live: () => ({
			subscribe: async () => {
				state.liveOpened++;
				return () => {
					state.liveClosed++;
				};
			},
		}),
		upsert: write,
		update: write,
		delete: write,
	};
	return { db: db as never, state };
}

describe("Store.dispose", () => {
	test("leaves the connection it was listening to", () => {
		const { connection, state } = countingConnection();
		const { db } = fakeDb();
		const store = createStore(db, { connection });
		expect(state.subscribed).toBeGreaterThan(0);
		expect(state.left).toBe(0);
		store.dispose();
		expect(state.left).toBe(state.subscribed);
	});

	test("leaves the connection after the queries that listened to it, too", async () => {
		const { connection, state } = countingConnection();
		const { db } = fakeDb();
		const store = createStore(db, { connection, idleMs: 1000 });
		store.query("doc").subscribe(() => {});
		await tick();
		store.dispose();
		expect(state.left).toBe(state.subscribed);
	});

	test("stops the queries that are running, even while subscribed", async () => {
		const { db, state } = fakeDb();
		const store = createStore(db, { idleMs: 1000 });
		const all = store.query("doc");
		all.subscribe(() => {});
		await tick();
		expect(all.getSnapshot().status).toBe("success");
		expect(state.liveOpened).toBe(1);
		expect(state.liveClosed).toBe(0);

		store.dispose();
		expect(state.liveClosed).toBe(1);
		// The stopped query is forgotten: asking again makes a new one.
		expect(store.query("doc")).not.toBe(all);
	});

	test("a query that was about to go idle does not stop again later", async () => {
		const { db } = fakeDb();
		const store = createStore(db, { idleMs: 30 });
		store.query("doc").subscribe(() => {})();
		store.dispose();
		const again = store.query("doc");
		await tick(60);
		// The idle timer of the first query would remove its key, and this one with it.
		expect(store.query("doc")).toBe(again);
	});

	test("a disposed query that stops later leaves the query that replaced it alone", async () => {
		const { db } = fakeDb();
		const store = createStore(db, { idleMs: 20 });
		const old = store.query("doc");
		store.dispose();
		const fresh = store.query("doc");
		expect(fresh).not.toBe(old);

		// Someone still holds the old query: when its last subscriber leaves, it
		// stops, and that must not forget the key that now belongs to `fresh`.
		old.subscribe(() => {})();
		await tick(60);
		expect(store.query("doc")).toBe(fresh);
	});

	test("stops retrying a write that cannot be sent", async () => {
		const { db, state } = fakeDb();
		const storage = memoryStorage();
		const store = createStore<Orm>(db, {
			storage,
			outboxScope,
			retry: { minMs: 5, maxMs: 5 },
		});
		void store
			.table("doc")
			.create({} as never)
			.committed.catch(() => {});
		await tick(40);
		expect(state.writes).toBeGreaterThan(1);

		store.dispose();
		const writes = state.writes;
		await tick(40);
		expect(state.writes).toBe(writes);
		// The queue survives, but the retired view cannot expose its payload.
		expect(store.pending.getSnapshot()).toEqual([]);
		expect(await storage.load()).toHaveLength(1);
	});
});

const queryError = (message: string, kind?: string) =>
	new SurrealQueryError({
		code: -32000,
		message,
		details: kind === undefined ? undefined : ({ kind } as never),
		statement: undefined,
	});

const conflict = () =>
	queryError(
		"Transaction conflict: Write conflict, retry the transaction",
		"TransactionConflict",
	);

describe("Store write failures", () => {
	const write = (db: never) =>
		createStore<Orm>(db, { retry: { minMs: 5, maxMs: 5 } })
			.table("doc")
			.update("x", {} as never) as { committed: Promise<unknown> };

	test("a retryable conflict is not a refusal: the write is sent again", async () => {
		const { db, state } = fakeDb((attempt) =>
			attempt < 3 ? conflict() : undefined,
		);
		await expect(write(db).committed).resolves.toEqual({ id: "x" });
		expect(state.writes).toBe(3);
	});

	test("any other refusal from the database still drops the write", async () => {
		for (const error of [
			new SurrealThrownError({
				code: -32000,
				message: "refused",
				details: undefined,
				statement: undefined,
			}),
			queryError("x", "NotExecuted"),
			queryError("Transaction conflict: retry"),
		]) {
			const { db, state } = fakeDb(() => error);
			await expect(write(db).committed).rejects.toBe(error);
			expect(state.writes).toBe(1);
		}
	});
});

/** A gate that the test opens, or fails, when it chooses, and that counts its calls. */
function controlledGate() {
	const gate = {
		calls: 0,
		open: () => {},
		fail: (_error: Error) => {},
		fn: () => {
			gate.calls++;
			return new Promise<void>((resolve, reject) => {
				gate.open = resolve;
				gate.fail = reject;
			});
		},
	};
	return gate;
}

/** Counts how a promise ends. */
function settle() {
	const state = {
		calls: 0,
		resolve: () => {
			state.calls++;
		},
		reject: () => {
			state.calls++;
		},
	};
	return state;
}

/** A store over the fake ORM, typed loosely: the tests do not care about rows. */
type LooseStore = {
	query(tb: string): {
		subscribe(listener: () => void): () => void;
		getSnapshot(): {
			status: string;
			error?: unknown;
			data?: readonly unknown[];
		};
		refetch(): Promise<void>;
	};
	table(tb: string): {
		create(data: object): { committed: Promise<unknown> };
	};
	pending: { getSnapshot(): readonly unknown[] };
	ready: Promise<void>;
	dispose(): void;
};
const loose = (db: never, options: StoreOptions = {}) =>
	createStore(db, options) as unknown as LooseStore;

describe("Store gate", () => {
	const subscribe = (store: LooseStore, tb = "doc") =>
		store.query(tb).subscribe(() => {});
	const create = (store: LooseStore, tb = "doc") =>
		store.table(tb).create({}).committed;

	test("is not called by making a store, asking for a query or a writer", async () => {
		const { db } = fakeDb();
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn });
		store.query("doc");
		store.table("doc");
		await store.ready;
		await tick();
		expect(gate.calls).toBe(0);
	});

	test("holds live registration and the first read until it resolves", async () => {
		const { db, state } = fakeDb();
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn, idleMs: 1000 });
		const all = store.query("doc");
		all.subscribe(() => {});
		await tick();
		expect(gate.calls).toBe(1);
		expect(state.liveOpened).toBe(0);
		expect(state.reads).toBe(0);
		expect(all.getSnapshot().status).toBe("loading");

		gate.open();
		await tick();
		expect(state.liveOpened).toBe(1);
		expect(state.reads).toBe(1);
		expect(all.getSnapshot().status).toBe("success");
	});

	test("one call serves every query, and an open gate is not called again", async () => {
		const { db } = fakeDb(() => undefined);
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn, idleMs: 1000 });
		subscribe(store, "a");
		subscribe(store, "b");
		await tick();
		expect(gate.calls).toBe(1);
		gate.open();
		await tick();
		subscribe(store, "c");
		await create(store, "a");
		expect(gate.calls).toBe(1);
	});

	test("holds a write, shows it, and sends it once it resolves", async () => {
		const { db, state } = fakeDb(() => undefined);
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn });
		const committed = create(store);
		await tick();
		expect(gate.calls).toBe(1);
		expect(store.pending.getSnapshot()).toHaveLength(1);
		expect(state.writes).toBe(0);

		gate.open();
		await expect(committed).resolves.toEqual({ id: "x" });
		expect(state.writes).toBe(1);
		expect(store.pending.getSnapshot()).toHaveLength(0);
	});

	test("holds a write loaded from storage, which is sent once it resolves", async () => {
		const { db, state } = fakeDb(() => undefined);
		const storage = memoryStorage();
		await storage.put(
			1,
			queued({ table: "doc", id: "left", kind: "create", data: {} }),
		);
		const gate = controlledGate();
		const store = loose(db, {
			gate: gate.fn,
			outboxScope,
			storage,
			idleMs: 1000,
		});
		await store.ready;
		await tick();
		expect(state.writes).toBe(0);
		expect(store.pending.getSnapshot()).toHaveLength(1);

		// The next thing that needs the connection asks for it.
		subscribe(store);
		await tick();
		gate.open();
		await tick();
		expect(state.writes).toBe(1);
		expect(store.pending.getSnapshot()).toHaveLength(0);
		expect(await storage.load()).toHaveLength(0);
	});

	test("a store disposed while it waits sends nothing when it resolves, and keeps the write for the next store", async () => {
		const { db, state } = fakeDb(() => undefined);
		const storage = memoryStorage();
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn, outboxScope, storage });
		void create(store);
		await tick();
		expect(gate.calls).toBe(1);

		store.dispose();
		gate.open();
		await tick();
		expect(state.writes).toBe(0);
		expect(await storage.load()).toHaveLength(1);
	});

	test("a rejected gate fails a query but never a write, and is called again by the next need", async () => {
		const { db, state } = fakeDb(() => undefined);
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn, idleMs: 1000 });
		const all = store.query("doc");
		all.subscribe(() => {});
		const ended = settle();
		create(store).then(ended.resolve, ended.reject);
		await tick();
		expect(gate.calls).toBe(1);

		gate.fail(new Error("no session"));
		await tick();
		expect(all.getSnapshot()).toMatchObject({
			status: "error",
			error: new Error("no session"),
		});
		// The write is neither sent nor dropped, and not rejected for it.
		expect(state.writes).toBe(0);
		expect(ended.calls).toBe(0);
		expect(store.pending.getSnapshot()).toHaveLength(1);
		// And the store does not call the gate again on its own.
		await tick(30);
		expect(gate.calls).toBe(1);

		// A read asks again.
		const read = all.refetch();
		await tick();
		expect(gate.calls).toBe(2);
		gate.open();
		await read;
		await tick();
		expect(all.getSnapshot().status).toBe("success");
		expect(state.writes).toBe(1);
		expect(ended.calls).toBe(1);
		expect(store.pending.getSnapshot()).toHaveLength(0);
	});

	/** A subscribed query that the gate has refused to start. */
	async function refused() {
		const { db, state } = fakeDb(() => undefined);
		const gate = controlledGate();
		const store = loose(db, { gate: gate.fn, idleMs: 1000 });
		const all = store.query("doc");
		all.subscribe(() => {});
		await tick();
		gate.fail(new Error("no session"));
		await tick();
		expect(all.getSnapshot().status).toBe("error");
		expect(state.liveOpened).toBe(0);
		return { store, all, gate, state };
	}

	test("a query the gate refused to start is started over by refetch(): live, and showing local writes", async () => {
		const { store, all, gate, state } = await refused();

		const read = all.refetch();
		await tick();
		gate.open();
		await read;
		expect(all.getSnapshot().status).toBe("success");
		expect(state.liveOpened).toBe(1);

		// It listens to the pending writes again: this one shows before it is sent.
		void create(store);
		expect(all.getSnapshot().data).toHaveLength(1);
		await tick();
		expect(all.getSnapshot().data).toHaveLength(1);
		expect(state.writes).toBe(1);
		expect(state.liveOpened).toBe(1);
	});

	test("a query the gate refused to start is started over by a new subscriber", async () => {
		const { all, gate, state } = await refused();

		all.subscribe(() => {});
		await tick();
		expect(gate.calls).toBe(2);
		gate.open();
		await tick();
		expect(all.getSnapshot().status).toBe("success");
		expect(state.liveOpened).toBe(1);
	});

	test("refetch() does not start a query again that was disposed", async () => {
		const { db, state } = fakeDb(() => undefined);
		const store = loose(db, { idleMs: 1000 });
		const all = store.query("doc");
		all.subscribe(() => {});
		await tick();
		expect(state.liveOpened).toBe(1);

		store.dispose();
		await all.refetch();
		await tick();
		expect(state.liveOpened).toBe(1);
		expect(state.liveClosed).toBe(1);
	});

	test("a gate that throws, rather than rejects, is called again by the next need", async () => {
		const { db, state } = fakeDb(() => undefined);
		let calls = 0;
		const store = loose(db, {
			gate: () => {
				if (++calls === 1) throw new Error("no session");
				return Promise.resolve();
			},
		});
		const all = store.query("doc");
		all.subscribe(() => {});
		await tick();
		expect(all.getSnapshot().status).toBe("error");

		await create(store);
		expect(calls).toBe(2);
		expect(state.writes).toBe(1);
	});

	test("without a gate nothing waits", async () => {
		const { db, state } = fakeDb(() => undefined);
		const store = loose(db, { idleMs: 1000 });
		subscribe(store);
		await tick(0);
		expect(state.liveOpened).toBe(1);
		await create(store);
		expect(state.writes).toBe(1);
	});
});
test("direct sorts share only the same comparator", () => {
	const { store } = render();
	const ascending = () => 1,
		descending = () => -1;
	const a = store.query("doc", undefined, { sort: ascending });
	expect(store.query("doc", undefined, { sort: ascending })).toBe(a);
	expect(store.query("doc", undefined, { sort: descending })).not.toBe(a);
	expect(store.query("doc")).not.toBe(a);
	store.dispose();
});
test("a scope change during registration cannot show a result or leave a lease", async () => {
	const { db, state } = fakeDb();
	let key = "first";
	const store = createStore(db, { outboxScope: { key, current: () => key } });
	const view = store.query("doc");
	const stop = view.subscribe(() => {});
	key = "second";
	await tick();
	expect(view.getSnapshot().status).not.toBe("success");
	expect(state.liveOpened).toBe(state.liveClosed);
	stop();
	store.dispose();
});
test("disposing a Store also retires cached query handles", async () => {
	const { db, state } = fakeDb();
	const store = createStore(db);
	const view = store.query("doc");
	const stop = view.subscribe(() => {});
	await tick();
	store.dispose();
	stop();
	const off = view.subscribe(() => {});
	await tick();
	off();
	expect(state.liveOpened).toBe(1);
	expect(state.liveClosed).toBe(1);
	expect(state.reads).toBe(1);
});
test("close waits for a pending registration and its asynchronous stop exactly once", async () => {
	const { db } = fakeDb();
	const started = Promise.withResolvers<void>();
	const installed = Promise.withResolvers<void>();
	const killed = Promise.withResolvers<void>();
	let stops = 0;
	Object.defineProperty(db, "live", {
		value: () => ({
			subscribe: async () => {
				started.resolve();
				await installed.promise;
				return () => {
					stops++;
					return killed.promise;
				};
			},
		}),
	});
	const store = createStore(db);
	const off = store.query("doc").subscribe(() => {});
	await started.promise;
	let closed = false;
	const done = store.close().then(() => {
		closed = true;
	});
	await tick();
	expect(closed).toBe(false);
	installed.resolve();
	await tick();
	expect(stops).toBe(1);
	expect(closed).toBe(false);
	killed.resolve();
	await done;
	await store.close();
	off();
	expect(stops).toBe(1);
});
test("a retained handle can remount after idle without orphaning its live registration", async () => {
	const { db, state } = fakeDb();
	const store = createStore(db, { idleMs: 0 });
	const old = store.query("doc");
	const off = old.subscribe(() => {});
	await tick();
	off();
	await tick();
	const again = old.subscribe(() => {});
	await tick();
	const same = store.query("doc") === old;
	store.dispose();
	again();
	expect(state.liveOpened).toBe(2);
	expect(state.liveClosed).toBe(2);
	expect(same).toBe(true);
});
test("one store watches each connection event once across queries", async () => {
	const { db } = fakeDb();
	const { connection, state } = countingConnection();
	const store = createStore(db, { connection });
	const off = store.query("doc").subscribe(() => {});
	const other = store.query("other").subscribe(() => {});
	await tick();
	expect(state.subscribed).toBe(3);
	off();
	other();
	await store.close();
	expect(state.left).toBe(3);
});
test("an installation lifetime ends a quiet subscription and clears the prior view", async () => {
	const { db, state } = fakeDb();
	const installation = new AbortController();
	const store = createStore(db, { lifetime: installation.signal });
	const query = store.query("doc");
	const seen: string[] = [];
	const off = query.subscribe(() => seen.push(query.getSnapshot().status));
	await tick();
	installation.abort();
	await tick();
	expect(seen).toEqual(["success", "loading"]);
	expect(state.liveClosed).toBe(1);
	off();
	await store.close();
});

test("closing hides stored writes and ends pending subscriptions without discarding the queue", async () => {
	const { db } = fakeDb();
	const storage = memoryStorage();
	await storage.put(1, queued({ table: "doc", id: "a", kind: "delete" }));
	const lifetime = new AbortController();
	const options = {
		storage,
		outboxScope,
		gate: () => new Promise<void>(() => {}),
	};
	const store = createStore(db, { ...options, lifetime: lifetime.signal });
	await store.ready;
	expect(store.pending.getSnapshot()).toHaveLength(1);
	const seen: number[] = [];
	store.pending.subscribe(() => seen.push(store.pending.getSnapshot().length));
	lifetime.abort();
	await store.close();
	expect(seen).toEqual([0]);
	const empty = store.pending.getSnapshot();
	expect(empty).toEqual([]);
	expect(store.pending.getSnapshot()).toBe(empty);
	const closed = createStore(db, { ...options, lifetime: lifetime.signal });
	await closed.ready;
	expect(closed.pending.getSnapshot()).toEqual([]);
	const reopened = createStore(db, options);
	await reopened.ready;
	expect(reopened.pending.getSnapshot()).toMatchObject([{ id: "a" }]);
	await reopened.close();
	expect(await storage.load()).toHaveLength(1);
});

test("a late load has no subscribers and cannot adopt a retired owner's legacy queue", async () => {
	const { db } = fakeDb();
	const storage = memoryStorage();
	const legacy = encode({ table: "doc", id: "a", kind: "delete" });
	await storage.put(1, legacy);
	const release = Promise.withResolvers<void>();
	const store = createStore(db, {
		storage: {
			...storage,
			load: async () => {
				await release.promise;
				return storage.load();
			},
		},
		outboxScope: { ...outboxScope, legacy: "review" },
	});
	const seen: number[] = [];
	const listen = () => seen.push(store.pending.getSnapshot().length);
	store.pending.subscribe(listen);
	await store.close();
	seen.length = 0;
	store.pending.subscribe(listen);
	release.resolve();
	await store.ready;
	expect(seen).toEqual([]);
	expect(store.pending.getSnapshot()).toEqual([]);
	expect(store.pending.unresolved()).toEqual([]);
	expect(await storage.load()).toEqual([{ seq: 1, payload: legacy }]);
});

test("closing during cleanup still settles the write without notifying the retired owner twice", async () => {
	const { db } = fakeDb(() => undefined);
	const storage = memoryStorage();
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const cas = storage.compareAndSwap!;
	storage.compareAndSwap = async (seq, expected, next) => {
		if (next === undefined) {
			entered.resolve();
			await release.promise;
		}
		return cas(seq, expected, next);
	};
	const store = createStore<Orm>(db, { storage, outboxScope });
	await store.ready;
	const write = store.table("doc").delete("x");
	await entered.promise;
	const seen: number[] = [];
	store.pending.subscribe(() => seen.push(store.pending.getSnapshot().length));
	await store.close();
	expect(seen).toEqual([0]);
	release.resolve();
	await write.committed;
	expect(seen).toEqual([0]);
	expect(await storage.load()).toEqual([]);
});

test("a late queue save cannot open the connection gate after close", async () => {
	const { db, state } = fakeDb();
	const storage = memoryStorage();
	const saved = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const append = storage.append!;
	storage.append = async (payload) => {
		entered.resolve();
		await release.promise;
		const seq = await append(payload);
		saved.resolve();
		return seq;
	};
	let opens = 0;
	const store = createStore<Orm>(db, {
		storage,
		outboxScope,
		gate: async () => {
			opens++;
		},
	});
	await store.ready;
	void store
		.table("doc")
		.delete("x")
		.committed.catch(() => {});
	await entered.promise;
	await store.close();
	release.resolve();
	await saved.promise;
	await tick();
	expect([opens, state.writes]).toEqual([0, 0]);
	expect(await storage.load()).toHaveLength(1);
	expect(store.pending.getSnapshot()).toEqual([]);
});
