import { describe, expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import type { LiveMessage } from "../../../src";
import {
	type ConnectionSignal,
	QueryStore,
	type QueryStoreDeps,
} from "../../../src";

type Row = { id: string; n: number; extra?: number };

/** A table that tests drive by hand: its rows, its live handler, its connection. */
function fake(options: Partial<QueryStoreDeps<Row>> = {}) {
	const state = {
		rows: [] as Row[],
		handler: undefined as ((m: LiveMessage<Row>) => void) | undefined,
		connection: undefined as ((s: ConnectionSignal) => void) | undefined,
		fetches: 0,
		stops: 0,
		disposed: 0,
		gate: undefined as Promise<void> | undefined,
		failNext: false,
	};
	const deps: QueryStoreDeps<Row> = {
		mode: "direct",
		idleMs: 5,
		debounceMs: 1,
		keyOf: (row) => row.id,
		keyOfId: (id) => String(id),
		fetch: async () => {
			state.fetches++;
			const snapshot = state.rows.map((r) => ({ ...r }));
			await state.gate;
			if (state.failNext) {
				state.failNext = false;
				throw new Error("boom");
			}
			return snapshot;
		},
		live: async (handler) => {
			state.handler = handler;
			return () => {
				state.stops++;
			};
		},
		onConnection: (listener) => {
			state.connection = listener;
			return () => {
				state.connection = undefined;
			};
		},
		onDispose: () => {
			state.disposed++;
		},
		...options,
	};
	const store = new QueryStore<Row>(deps);
	const send = (action: "CREATE" | "UPDATE" | "DELETE", row: Row) =>
		state.handler?.({ action, recordId: row.id, value: row } as never);
	return { store, state, send };
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const data = (store: QueryStore<Row>) => {
	const snap = store.getSnapshot();
	if (snap.status !== "success") throw new Error(`status is ${snap.status}`);
	return snap.data;
};

describe("QueryStore", () => {
	test("starts loading, loads on first subscribe, and does nothing before", async () => {
		const { store, state } = fake();
		state.rows = [{ id: "a", n: 1 }];
		expect(store.getSnapshot().status).toBe("loading");
		await tick();
		expect(state.fetches).toBe(0);

		store.subscribe(() => {});
		await tick();
		expect(data(store)).toEqual([{ id: "a", n: 1 }]);
	});

	test("getSnapshot returns the same object until something changes", async () => {
		const { store, state, send } = fake();
		state.rows = [{ id: "a", n: 1 }];
		store.subscribe(() => {});
		await tick();
		const first = store.getSnapshot();
		expect(store.getSnapshot()).toBe(first);
		send("UPDATE", { id: "a", n: 2 });
		expect(store.getSnapshot()).not.toBe(first);
		expect(data(store)).toEqual([{ id: "a", n: 2 }]);
	});

	test("applies create, update and delete notifications", async () => {
		const { store, send } = fake();
		store.subscribe(() => {});
		await tick();
		send("CREATE", { id: "a", n: 1 });
		send("CREATE", { id: "b", n: 2 });
		send("UPDATE", { id: "a", n: 3 });
		send("DELETE", { id: "b", n: 2 });
		expect(data(store)).toEqual([{ id: "a", n: 3 }]);
	});

	test("a change made while the first query runs is not lost", async () => {
		let release: () => void = () => {};
		const { store, state, send } = fake();
		state.gate = new Promise<void>((r) => {
			release = r;
		});
		state.rows = [
			{ id: "a", n: 1 },
			{ id: "b", n: 1 },
		];
		store.subscribe(() => {});
		await tick();
		// The snapshot was taken before these, so it holds the old values.
		send("UPDATE", { id: "a", n: 2 });
		send("DELETE", { id: "b", n: 1 });
		send("CREATE", { id: "c", n: 9 });
		// The first read already holds its earlier snapshot. A second read
		// observes these same three committed changes.
		state.rows = [
			{ id: "a", n: 2 },
			{ id: "c", n: 9 },
		];
		release();
		await tick();
		expect(data(store)).toEqual([
			{ id: "a", n: 2 },
			{ id: "c", n: 9 },
		]);
	});

	test("sorts a direct result when asked", async () => {
		const { store, state } = fake({ sort: (a, b) => b.n - a.n });
		state.rows = [
			{ id: "a", n: 1 },
			{ id: "b", n: 3 },
			{ id: "c", n: 2 },
		];
		store.subscribe(() => {});
		await tick();
		expect(data(store).map((r) => r.id)).toEqual(["b", "c", "a"]);
	});

	test("notifies subscribers on each change", async () => {
		const { store, send } = fake();
		let calls = 0;
		store.subscribe(() => calls++);
		await tick();
		const before = calls;
		send("CREATE", { id: "a", n: 1 });
		send("CREATE", { id: "b", n: 1 });
		expect(calls - before).toBe(2);
	});

	test("a KILLED notification is an error", async () => {
		const { store, state } = fake();
		store.subscribe(() => {});
		await tick();
		state.handler?.({ action: "KILLED" });
		expect(store.getSnapshot().status).toBe("error");
	});

	test("a failed first load is an error, and refetch recovers", async () => {
		const { store, state } = fake();
		state.failNext = true;
		state.rows = [{ id: "a", n: 1 }];
		store.subscribe(() => {});
		await tick();
		expect(store.getSnapshot().status).toBe("error");
		await store.refetch();
		expect(data(store)).toEqual([{ id: "a", n: 1 }]);
	});

	test("a live query that could not be registered is registered by refetch, and then delivers", async () => {
		let attempts = 0;
		let handler: ((m: LiveMessage<Row>) => void) | undefined;
		const { store, state } = fake({
			live: async (h) => {
				if (++attempts === 1) throw new Error("no session");
				handler = h;
				return () => {
					state.stops++;
				};
			},
		});
		state.rows = [{ id: "a", n: 1 }];
		store.subscribe(() => {});
		await tick();
		expect(store.getSnapshot().status).toBe("error");
		expect(state.fetches).toBe(0);

		await store.refetch();
		expect(attempts).toBe(2);
		expect(data(store)).toEqual([{ id: "a", n: 1 }]);
		handler?.({
			action: "CREATE",
			recordId: "b",
			value: { id: "b", n: 2 },
		} as never);
		expect(data(store).map((r) => r.id)).toEqual(["a", "b"]);
	});

	describe("connection", () => {
		test("is stale while disconnected and reads again on return", async () => {
			const { store, state, send } = fake();
			state.rows = [{ id: "a", n: 1 }];
			store.subscribe(() => {});
			await tick();

			state.connection?.("disconnected");
			const stale = store.getSnapshot();
			expect(stale.status === "success" && stale.stale).toBe(true);
			expect(data(store)).toEqual([{ id: "a", n: 1 }]);

			// A change made while disconnected was never delivered.
			state.rows = [{ id: "a", n: 5 }];
			state.connection?.("connected");
			await tick();
			const fresh = store.getSnapshot();
			expect(fresh.status === "success" && fresh.stale).toBe(false);
			expect(data(store)).toEqual([{ id: "a", n: 5 }]);

			send("UPDATE", { id: "a", n: 6 });
			expect(data(store)).toEqual([{ id: "a", n: 6 }]);
		});

		test("a connection event while connected changes nothing", async () => {
			const { store, state } = fake();
			store.subscribe(() => {});
			await tick();
			const fetches = state.fetches;
			state.connection?.("connected");
			await tick();
			expect(state.fetches).toBe(fetches);
		});

		test("a failed refresh keeps the data and stays stale", async () => {
			const { store, state } = fake();
			state.rows = [{ id: "a", n: 1 }];
			store.subscribe(() => {});
			await tick();
			state.connection?.("disconnected");
			state.failNext = true;
			state.connection?.("connected");
			await tick();
			const snap = store.getSnapshot();
			expect(snap.status).toBe("success");
			expect(snap.status === "success" && snap.stale).toBe(true);
			expect(data(store)).toEqual([{ id: "a", n: 1 }]);
		});
	});

	describe("lifecycle", () => {
		test("stays running while any subscriber remains, and stops after the idle time", async () => {
			const { store, state } = fake();
			const a = store.subscribe(() => {});
			const b = store.subscribe(() => {});
			await tick();
			expect(state.fetches).toBe(1);
			a();
			await tick(20);
			expect(state.stops).toBe(0);
			b();
			await tick(20);
			expect(state.stops).toBe(1);
			expect(state.disposed).toBe(1);
			expect(store.getSnapshot().status).toBe("loading");
		});

		test("unsubscribing and subscribing again at once does not restart it", async () => {
			const { store, state } = fake();
			const off = store.subscribe(() => {});
			await tick();
			off();
			store.subscribe(() => {});
			await tick(20);
			expect(state.stops).toBe(0);
			expect(state.fetches).toBe(1);
			expect(store.getSnapshot().status).toBe("success");
		});

		test("subscribes again after it has stopped", async () => {
			const { store, state } = fake();
			store.subscribe(() => {})();
			await tick(20);
			state.rows = [{ id: "z", n: 1 }];
			store.subscribe(() => {});
			await tick();
			expect(data(store)).toEqual([{ id: "z", n: 1 }]);
		});

		test("an unsubscribe before the live query is registered does not leak it", async () => {
			let resolveLive: (stop: () => void) => void = () => {};
			let stopped = 0;
			const { store } = fake({
				live: () =>
					new Promise((resolve) => {
						resolveLive = resolve;
					}),
			});
			store.subscribe(() => {})();
			await tick(20);
			resolveLive(() => {
				stopped++;
			});
			await tick();
			expect(stopped).toBe(1);
		});
	});

	describe("refetch mode", () => {
		test("reads the query again, once, for a burst of notifications", async () => {
			const { store, state, send } = fake({ mode: "refetch" });
			state.rows = [{ id: "a", n: 1 }];
			store.subscribe(() => {});
			await tick();
			expect(state.fetches).toBe(1);

			state.rows = [{ id: "a", n: 2 }];
			send("UPDATE", { id: "a", n: 2 });
			send("UPDATE", { id: "a", n: 2 });
			send("UPDATE", { id: "a", n: 2 });
			await tick(20);
			expect(state.fetches).toBe(2);
			expect(data(store)).toEqual([{ id: "a", n: 2 }]);
		});

		test("a record that stops matching disappears, though no notification says so", async () => {
			const { store, state, send } = fake({ mode: "refetch" });
			state.rows = [
				{ id: "a", n: 1 },
				{ id: "b", n: 1 },
			];
			store.subscribe(() => {});
			await tick();
			// The query filters on n = 1; `a` changes to n = 2 and leaves the result.
			state.rows = [{ id: "b", n: 1 }];
			send("UPDATE", { id: "a", n: 2 });
			await tick(20);
			expect(data(store)).toEqual([{ id: "b", n: 1 }]);
		});

		describe("acknowledging a write", () => {
			/**
			 * A store over a query that returns `rows`, with its first result loaded.
			 * `settle` is what the outbox does after it acknowledges a write: it
			 * removes the write, which publishes the view.
			 */
			async function loaded(
				rows: Row[],
				options: Partial<QueryStoreDeps<Row>>,
			) {
				let settle: () => void = () => {};
				const made = fake({
					mode: "refetch",
					overlay: {
						apply: (all) => all,
						subscribe: (listener) => {
							settle = listener;
							return () => {};
						},
					},
					...options,
				});
				made.state.rows = rows;
				made.store.subscribe(() => {});
				await tick();
				return { ...made, settle: () => settle() };
			}

			// What the database returns for a write is the whole table row.
			const answer = { id: "a", n: 2, secret: "x" } as unknown as Row;

			test("a result that is not a plain filter keeps its shape", async () => {
				const { store, settle } = await loaded(
					[{ id: "a", n: 1, extra: 20 }],
					{},
				);
				store.acknowledge({ key: "a", row: answer });
				settle();
				// The written field shows; the computed column stays; what the query
				// did not select does not appear.
				expect(data(store)).toEqual([{ id: "a", n: 2, extra: 20 }]);
			});

			test("a plain filter takes the whole row, as its rows are whole rows", async () => {
				const { store, settle } = await loaded([{ id: "a", n: 1 }], {
					membership: () => true,
				});
				store.acknowledge({ key: "a", row: answer });
				settle();
				expect(data(store)).toEqual([answer]);
			});
		});

		test("a notification during a read triggers another read", async () => {
			let release: () => void = () => {};
			const { store, state, send } = fake({ mode: "refetch" });
			state.rows = [{ id: "a", n: 1 }];
			store.subscribe(() => {});
			await tick();

			state.gate = new Promise<void>((r) => {
				release = r;
			});
			state.rows = [{ id: "a", n: 2 }];
			send("UPDATE", { id: "a", n: 2 });
			await tick(10);
			// The read is waiting on the gate; this change happens after it started.
			state.rows = [{ id: "a", n: 3 }];
			send("UPDATE", { id: "a", n: 3 });
			state.gate = undefined;
			release();
			await tick(30);
			expect(data(store)).toEqual([{ id: "a", n: 3 }]);
		});
	});
});

describe("QueryStore over Effects", () => {
	test("reads and watches through Effect sources, and its state is a stream of snapshots", async () => {
		let rows: Row[] = [{ id: "a", n: 1 }];
		let handler: ((m: LiveMessage<Row>) => void) | undefined;
		let fetches = 0;
		const store = new QueryStore<Row>(
			{
				mode: "direct",
				idleMs: 5,
				debounceMs: 1,
				keyOf: (row) => row.id,
				keyOfId: (id) => String(id),
			},
			{
				fetch: Effect.sync(() => {
					fetches++;
					return rows.map((row) => ({ ...row }));
				}),
				live: (h) =>
					Effect.sync(() => {
						handler = h;
						return () => {};
					}),
			},
		);

		const seen = await Effect.runPromise(
			store.changes.pipe(
				Stream.map((snapshot) =>
					snapshot.status === "success"
						? snapshot.data.map((row) => row.n)
						: [],
				),
				Stream.tap((ns) =>
					Effect.sync(() => {
						if (ns.length === 1)
							handler?.({
								action: "CREATE",
								recordId: "b",
								value: { id: "b", n: 2 },
							} as unknown as LiveMessage<Row>);
					}),
				),
				Stream.takeUntil((ns) => ns.length === 2),
				Stream.runCollect,
			),
		);
		expect(Array.from(seen).at(-1)).toEqual([1, 2]);

		rows = [{ id: "c", n: 3 }];
		store.subscribe(() => {});
		await Effect.runPromise(store.refetchEffect);
		const snapshot = store.getSnapshot();
		expect(snapshot.status === "success" && snapshot.data).toEqual([
			{ id: "c", n: 3 },
		]);
		expect(fetches).toBeGreaterThanOrEqual(2);
	});
});

describe("snapshot ownership", () => {
	test("a quiet reconnect supersedes an outstanding read and ignores its late result", async () => {
		const { state, store } = fake();
		const gate = Promise.withResolvers<void>();
		state.rows = [{ id: "a", n: 1 }];
		state.gate = gate.promise;
		const off = store.subscribe(() => {});
		await tick();
		state.connection?.("disconnected");
		state.rows = [{ id: "a", n: 2 }];
		state.gate = undefined;
		state.connection?.("connected");
		await tick();
		const during = store.getSnapshot();
		gate.resolve();
		await tick();
		off();
		expect(during).toMatchObject({
			status: "success",
			stale: false,
			data: [{ id: "a", n: 2 }],
		});
		expect(state.fetches).toBe(2);
		expect(store.getSnapshot()).toEqual(during);
	});
	test("a load completing offline cannot clear staleness or consume the reconnect", async () => {
		const { state, store } = fake();
		state.rows = [{ id: "a", n: 1 }];
		const off = store.subscribe(() => {});
		await tick();
		const gate = Promise.withResolvers<void>();
		state.gate = gate.promise;
		const read = store.refetch();
		await tick();
		state.connection?.("disconnected");
		gate.resolve();
		await read;
		const offline = store.getSnapshot();
		state.rows = [{ id: "a", n: 3 }];
		state.connection?.("connected");
		await tick();
		off();
		expect(offline).toMatchObject({ stale: true, reason: "disconnected" });
		expect(data(store)[0]?.n).toBe(3);
	});
	test("concurrent refetch callers wait for one common result", async () => {
		const { state, store } = fake();
		const off = store.subscribe(() => {});
		await tick();
		const gate = Promise.withResolvers<void>();
		state.gate = gate.promise;
		const read = store.refetch();
		let joined = false;
		const second = store.refetch().then(() => {
			joined = true;
		});
		await tick();
		const premature = joined;
		gate.resolve();
		await Promise.all([read, second]);
		off();
		expect(premature).toBe(false);
		expect(state.fetches).toBe(2);
	});
	test("an acknowledgement during a read invalidates the earlier snapshot", async () => {
		const { state, store } = fake();
		state.rows = [{ id: "a", n: 1 }];
		const seen: number[] = [];
		const off = store.subscribe(() => {
			const snap = store.getSnapshot();
			if (snap.status === "success") seen.push(snap.data[0]?.n ?? 0);
		});
		await tick();
		seen.length = 0;
		const gate = Promise.withResolvers<void>();
		state.gate = gate.promise;
		const read = store.refetch();
		await tick();
		state.rows = [{ id: "a", n: 2 }];
		store.acknowledge({ key: "a", row: state.rows[0] });
		gate.resolve();
		await read;
		off();
		expect(seen).toEqual([2]);
		expect(data(store)[0]?.n).toBe(2);
	});
	test("terminal loss retains the last result, ignores retired callbacks and permits a new subscription", async () => {
		const { state, store } = fake();
		state.rows = [{ id: "a", n: 1 }];
		const off = store.subscribe(() => {});
		await tick();
		const old = state.handler;
		old?.({ action: "KILLED" });
		const killed = store.getSnapshot();
		state.rows = [{ id: "a", n: 2 }];
		await store.refetch();
		old?.({ action: "KILLED" });
		off();
		expect(killed).toMatchObject({
			status: "error",
			reason: "killed",
			stale: true,
			data: [{ id: "a", n: 1 }],
		});
		expect(state.handler).not.toBe(old);
		expect(data(store)[0]?.n).toBe(2);
	});
	test("two subscribers sharing a callback own two leases and one live source", async () => {
		const { state, store } = fake();
		const fn = () => {};
		const off = store.subscribe(fn);
		const last = store.subscribe(fn);
		await tick();
		off();
		off();
		await tick();
		const stops = state.stops;
		last();
		await tick();
		expect(stops).toBe(0);
		expect(state.stops).toBe(1);
		expect(state.fetches).toBe(1);
	});
});
test("an idle subscription releases the signal of a read still pending", async () => {
	const pending = Promise.withResolvers<void>();
	let aborted = false;
	const { store } = fake({
		idleMs: 0,
		fetch: (signal) =>
			new Promise((resolve) => {
				signal.addEventListener("abort", () => {
					aborted = true;
					resolve([]);
				});
				pending.resolve();
			}),
	});
	const off = store.subscribe(() => {});
	await pending.promise;
	off();
	await tick();
	expect(aborted).toBe(true);
	expect(store.getSnapshot().status).toBe("loading");
});
test("gap bursts recover keyless projections and terminal failures retain the last good view", async () => {
	let signal: (s: import("../../../src").LiveSignal) => void = () => {};
	let rows = ["one", "two"];
	let stops = 0;
	let reads = 0;
	const store = new QueryStore<string>({
		mode: "refetch",
		idleMs: 0,
		debounceMs: 1,
		keyOf: () => "",
		keyOfId: String,
		live: async (_, observe) => {
			signal = observe;
			return () => {
				stops++;
			};
		},
		fetch: async () => {
			reads++;
			return rows;
		},
	});
	const off = store.subscribe(() => {});
	await tick();
	rows = ["one", "two", "three"];
	signal({ reason: "gap" });
	signal({ reason: "gap" });
	expect(store.getSnapshot()).toMatchObject({
		stale: true,
		reason: "gap",
		data: ["one", "two"],
	});
	await tick();
	expect(reads).toBe(2);
	for (const reason of ["overflow", "source", "ended"] as const) {
		const error = new Error("offline test");
		signal({ reason, error });
		expect(store.getSnapshot()).toMatchObject({
			status: "error",
			reason,
			stale: true,
			data: rows,
		});
		await store.refetch();
		expect(store.getSnapshot()).toMatchObject({
			status: "success",
			stale: false,
			data: rows,
		});
	}
	off();
	await tick();
	expect(stops).toBe(4);
});
test("a delayed notification cannot replace a newer first snapshot", async () => {
	const { store, state, send } = fake();
	const gate = Promise.withResolvers<void>();
	state.gate = gate.promise;
	state.rows = [{ id: "a", n: 3 }];
	const seen: number[] = [];
	const off = store.subscribe(() => {
		const snap = store.getSnapshot();
		if (snap.status === "success") seen.push(snap.data[0]?.n ?? -1);
	});
	await tick();
	send("UPDATE", { id: "a", n: 2 });
	gate.resolve();
	await tick();
	off();
	expect(seen).toEqual([3]);
	expect(state.fetches).toBe(2);
});

test("repeated GAP keeps one stale snapshot while still invalidating an in-flight refresh", async () => {
	let connection: (state: ConnectionSignal) => void = () => {};
	let gap = () => {};
	let overlay = () => {};
	let pending: string[] = [];
	const reads: string[] = [];
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const first = Promise.withResolvers<void>();
	const last = Promise.withResolvers<void>();
	const store = new QueryStore<string>({
		mode: "refetch",
		idleMs: 0,
		debounceMs: 0,
		managedRestart: true,
		keyOf: String,
		keyOfId: String,
		onConnection: (listen) => {
			connection = listen;
			return () => {};
		},
		live: async (_, notify) => {
			gap = () => notify({ reason: "gap" });
			return () => {};
		},
		overlay: {
			apply: (rows) => [...rows, ...pending],
			subscribe: (listen) => {
				overlay = listen;
				return () => {};
			},
		},
		fetch: async () => {
			const value =
				["before", "superseded", "after"][reads.length] ?? "unexpected";
			reads.push(value);
			if (value === "superseded") {
				entered.resolve();
				await resume.promise;
			}
			return [value];
		},
	});
	const changes: string[] = [];
	const stop = store.subscribe(() => {
		const value = store.getSnapshot();
		if (value.status !== "success") return;
		changes.push([value.reason ?? "current", ...value.data].join(":"));
		if (!value.stale) (value.data[0] === "before" ? first : last).resolve();
	});
	try {
		await first.promise;
		connection("disconnected");
		connection("connected");
		gap();
		const original = store.getSnapshot();
		for (let i = 0; i < 31; i++) gap();
		expect(store.getSnapshot()).toBe(original);
		pending = ["local"];
		overlay();
		const changed = store.getSnapshot();
		expect(changed).toMatchObject({
			stale: true,
			reason: "gap",
			data: ["before", "local"],
		});
		await entered.promise;
		gap();
		expect(store.getSnapshot()).toBe(changed);
		resume.resolve();
		await last.promise;
		expect(reads).toEqual(["before", "superseded", "after"]);
		expect(changes).toEqual([
			"current:before",
			"disconnected:before",
			"gap:before",
			"gap:before:local",
			"current:after:local",
		]);
	} finally {
		resume.resolve();
		stop();
	}
});

test("refresh errors survive overlay changes and a failed restart keeps the last projection", async () => {
	let overlay = () => {};
	const { store, state } = fake({
		mode: "refetch",
		overlay: {
			apply: (rows) => rows,
			subscribe: (listener) => {
				overlay = listener;
				return () => {};
			},
		},
	});
	state.rows = [
		{ id: "a", n: 1 },
		{ id: "b", n: 2 },
	];
	const off = store.subscribe(() => {});
	await tick();
	state.failNext = true;
	await store.refetch();
	const failed = store.getSnapshot();
	if (failed.status !== "success") throw new Error("missing projection");
	expect(failed.error).toBeInstanceOf(Error);
	overlay();
	expect(store.getSnapshot()).toMatchObject({
		stale: true,
		error: failed.error,
		data: state.rows,
	});
	state.handler?.({ action: "KILLED" });
	state.failNext = true;
	await store.refetch();
	expect(store.getSnapshot()).toMatchObject({
		stale: true,
		data: state.rows,
		error: new Error("boom"),
	});
	await store.refetch();
	expect(store.getSnapshot()).toEqual({
		status: "success",
		stale: false,
		data: state.rows,
	});
	off();
});

test("only overlapping keys need a new read and live bursts reuse the pending index", async () => {
	let indexReads = 0;
	let settle = () => {};
	const keys = new Set(["a", "b"]);
	const { state, store, send } = fake({
		overlay: {
			pendingKeys: () => {
				indexReads++;
				return keys;
			},
			apply: (rows) => rows,
			subscribe: (listener) => {
				settle = listener;
				return () => {};
			},
		},
	});
	state.rows = [{ id: "a", n: 0 }];
	const off = store.subscribe(() => {});
	await tick();
	for (let i = 1; i <= 100; i++) send("UPDATE", { id: "a", n: i });
	expect(indexReads).toBe(1);
	keys.delete("a");
	state.rows = [{ id: "a", n: 100 }];
	store.acknowledge({ key: "a", row: { id: "a", n: 1 } });
	settle();
	expect(store.getSnapshot()).toMatchObject({ data: state.rows, stale: true });
	await tick();
	expect(state.fetches).toBe(2);
	expect(store.getSnapshot()).toMatchObject({ data: state.rows, stale: false });
	keys.add("c");
	settle();
	send("UPDATE", { id: "a", n: 101 });
	keys.delete("c");
	store.acknowledge({ key: "c", row: { id: "c", n: 3 } });
	settle();
	await tick();
	expect(state.fetches).toBe(2);
	expect(data(store)).toEqual([
		{ id: "a", n: 101 },
		{ id: "c", n: 3 },
	]);
	off();
});

test("direct bursts keep arrival order and old snapshots across deletes, retries and a quiet read", async () => {
	let publications = 0;
	const { store, state, send } = fake();
	state.rows = Array.from({ length: 1024 }, (_, n) => ({ id: String(n), n }));
	state.rows.push({ id: "1", n: -1 });
	const expected = new Map(state.rows.map((row) => [row.id, row]));
	const initial = [...expected.values()];
	const off = store.subscribe(() => {
		publications++;
	});
	await tick();
	const first = data(store);
	expect(first).toEqual(initial);
	for (let i = 0; i < 256; i++) {
		const id = String((i * 17) % 1024);
		const row = { id, n: i + 1024 };
		send("DELETE", row);
		expected.delete(id);
		send("DELETE", row);
		const next = { id: String((i * 17 + 1) % 1024), n: -i };
		send("UPDATE", next);
		expected.set(next.id, next);
		send("CREATE", row);
		expected.set(id, row);
	}
	expect(publications).toBe(1025);
	expect(data(store)).toEqual([...expected.values()]);
	expect(first).toEqual(initial);

	const gate = Promise.withResolvers<void>();
	state.gate = gate.promise;
	const read = store.refetch();
	await tick();
	expect(state.fetches).toBe(2);
	send("UPDATE", { id: "1", n: 777 });
	state.rows = [{ id: "2", n: 888 }];
	gate.resolve();
	await read;
	expect(state.fetches).toBe(3);
	expect(publications).toBe(1026);
	expect(store.getSnapshot()).toEqual({
		status: "success",
		stale: false,
		data: state.rows,
	});
	send("UPDATE", { id: "1", n: 999 });
	expect(data(store)).toEqual([...state.rows, { id: "1", n: 999 }]);
	off();
});

test("front deletions preserve surviving keys and recycle positions in arrival order", async () => {
	const { store, state, send } = fake();
	state.rows = Array.from({ length: 64 }, (_, n) => ({ id: String(n), n }));
	const off = store.subscribe(() => {});
	await tick();
	const expected = new Map(state.rows.map((row) => [row.id, row]));
	for (const row of state.rows.slice(0, 48)) {
		send("DELETE", row);
		expected.delete(row.id);
	}
	for (const row of state.rows.toReversed()) {
		const changed = { ...row, n: row.n + 64 };
		send("UPDATE", changed);
		expected.set(changed.id, changed);
	}
	expect(data(store)).toEqual([...expected.values()]);
	for (const row of expected.values()) send("DELETE", row);
	expect(data(store)).toEqual([]);
	for (const row of state.rows) send("CREATE", row);
	expect(data(store)).toEqual(state.rows);
	off();
});

test("the first deletion uses current positions without reading row keys again", async () => {
	const keys: string[] = [];
	const { store, state, send } = fake({
		keyOf(row) {
			keys.push(row.id);
			return row.id;
		},
	});
	state.rows = ["a", "b", "a", "c"].map((id, n) => ({ id, n }));
	const off = store.subscribe(() => {});
	await tick();
	const before = data(store);
	expect(Object.isFrozen(before)).toBe(true);
	send("DELETE", { id: "missing", n: 0 });
	send("UPDATE", { id: "a", n: 4 });
	send("CREATE", { id: "d", n: 5 });
	send("DELETE", { id: "b", n: 1 });
	send("CREATE", { id: "b", n: 6 });
	send("UPDATE", { id: "d", n: 7 });
	expect(data(store)).toEqual([
		{ id: "a", n: 4 },
		{ id: "c", n: 3 },
		{ id: "d", n: 7 },
		{ id: "b", n: 6 },
	]);
	expect(before).toEqual([
		{ id: "a", n: 2 },
		{ id: "b", n: 1 },
		{ id: "c", n: 3 },
	]);
	expect(keys).toEqual(["a", "b", "a", "c"]);

	state.rows = [{ id: "b", n: 8 }];
	await store.refetch();
	send("DELETE", { id: "b", n: 8 });
	send("CREATE", { id: "c", n: 9 });
	send("CREATE", { id: "a", n: 10 });
	send("UPDATE", { id: "c", n: 11 });
	expect(data(store)).toEqual([
		{ id: "c", n: 11 },
		{ id: "a", n: 10 },
	]);
	expect(keys).toEqual(["a", "b", "a", "c", "b"]);
	off();
});

test("an acknowledged first deletion preserves arrival order behind a sorted view", async () => {
	const { store, state, send } = fake({
		overlay: {
			apply: (rows) => rows,
			pendingKeys: () => [],
			subscribe: () => () => {},
		},
		sort: (a, b) => a.n - b.n,
	});
	state.rows = ["a", "b", "c"].map((id, i) => ({ id, n: 3 - i }));
	const off = store.subscribe(() => {});
	await tick();
	const first = data(store);
	store.acknowledge({ key: "c" });
	store.acknowledge({ key: "c", row: { id: "c", n: 3 } });
	send("UPDATE", { id: "b", n: 3 });
	expect(data(store).map((row) => row.id)).toEqual(["a", "b", "c"]);
	expect(first).toEqual(state.rows.toReversed());
	expect(state.fetches).toBe(1);
	off();
});

test("consecutive front deletions can be followed by scattered deletions and slot reuse", async () => {
	const { store, state, send } = fake();
	state.rows = Array.from({ length: 12 }, (_, n) => ({ id: String(n), n }));
	const off = store.subscribe(() => {});
	await tick();
	const expected = new Map(state.rows.map((row) => [row.id, row]));
	for (const id of ["0", "1", "2", "7", "11", "3"]) {
		send("DELETE", { id, n: 0 });
		expected.delete(id);
		const row = { id: "5", n: Number(id) + 20 };
		send("UPDATE", row);
		expected.set(row.id, row);
		expect(data(store)).toEqual([...expected.values()]);
	}
	for (const row of state.rows.toReversed()) {
		send("CREATE", row);
		expected.set(row.id, row);
		expect(data(store)).toEqual([...expected.values()]);
	}
	off();
});

test("a drained direct view refills, rotates and refetches without reviving old rows", async () => {
	const { store, state, send } = fake();
	const initial = Array.from({ length: 128 }, (_, n) => ({ id: String(n), n }));
	state.rows = initial;
	const off = store.subscribe(() => {});
	await tick();
	const original = data(store);
	for (const row of original) send("DELETE", row);
	const empty = data(store);
	expect(empty).toEqual([]);

	const a = { id: "99", n: 200 };
	const b = { id: "1", n: 201 };
	const c = { id: "new", n: 202 };
	for (const row of [a, b, c]) send("CREATE", row);
	send("DELETE", a);
	send("CREATE", a);
	expect(data(store)).toEqual([b, c, a]);
	send("DELETE", c);
	send("DELETE", b);
	send("DELETE", c);
	expect(data(store)).toEqual([a]);
	send("DELETE", a);
	expect(data(store)).toEqual([]);

	send("UPDATE", c);
	expect(data(store)).toEqual([c]);
	state.rows = [a, b, { ...a, n: 203 }];
	await store.refetch();
	expect(data(store)).toEqual([{ ...a, n: 203 }, b]);
	expect(empty).toEqual([]);
	expect(original).toEqual(initial);
	off();
});

test("a nearly drained view rotates and indexes only its surviving keys", async () => {
	let keys = 0;
	const { store, state, send } = fake({
		keyOf(row) {
			keys++;
			return row.id;
		},
	});
	state.rows = Array.from({ length: 512 }, (_, n) => ({ id: String(n), n }));
	const off = store.subscribe(() => {});
	await tick();
	const initial = data(store);
	for (const row of initial.slice(0, -2)) send("DELETE", row);
	const pair = data(store);
	expect(pair).toEqual(initial.slice(-2));
	const expected = new Map(pair.map((row) => [row.id, row]));
	// Rotate twice, remove the tail, then force a move in the middle.
	for (const [n, index] of [0, 0, 2, 1, 0, 0, 2, 1].entries()) {
		const row = { id: String(n), n };
		send("CREATE", row);
		expected.set(row.id, row);
		const rows = [...expected.values()];
		const deleted = rows[index]!;
		send("DELETE", deleted);
		expected.delete(deleted.id);
		for (const [id] of expected) {
			const updated = { id, n: n + 100 };
			send("UPDATE", updated);
			expected.set(id, updated);
		}
		expect(data(store)).toEqual([...expected.values()]);
	}
	expect(pair).toEqual(initial.slice(-2));
	expect(keys).toBe(initial.length);
	off();
});

for (const firstDelete of ["near the head", "near the tail", "in the middle"]) {
	test(`first interior deletion ${firstDelete} preserves order across repeated replacements`, async () => {
		const { store, state, send } = fake();
		state.rows = Array.from({ length: 64 }, (_, n) => ({ id: String(n), n }));
		const ready = Promise.withResolvers<void>();
		const off = store.subscribe(ready.resolve);
		await ready.promise;
		const first = data(store);
		const expected = new Map(state.rows.map((row) => [row.id, row]));
		const remove = (id: string) => {
			send("DELETE", { id, n: 0 });
			expected.delete(id);
		};
		// Shift the origin before the first interior deletion.
		remove("0");
		remove("63");
		if (firstDelete === "in the middle") remove("31");
		for (let turn = 0; turn < 4; turn++) {
			const before = [...expected.values()];
			const held = data(store);
			const ends = [before[1], before.at(-2)];
			if (firstDelete === "near the tail") ends.reverse();
			for (const row of ends) {
				if (!row) throw new Error("Missing adjacent row");
				remove(row.id);
				remove(row.id);
				expect(data(store)).toEqual([...expected.values()]);
			}
			for (const row of [before[0], before.at(-1), ...ends.toReversed()]) {
				if (!row) throw new Error("Missing replacement row");
				const next = { id: row.id, n: row.n + 100 };
				send("UPDATE", next);
				expected.set(next.id, next);
			}
			expect(data(store)).toEqual([...expected.values()]);
			expect(held).toEqual(before);
		}
		expect(first).toEqual(state.rows);
		expect(state.fetches).toBe(1);
		off();
	});
}

test("the stream retains each published order through a drain, refill and disconnect", async () => {
	const disposed = Promise.withResolvers<void>();
	const { store, state, send } = fake({ onDispose: disposed.resolve });
	const a = { id: "a", n: 1 };
	const b = { id: "b", n: 2 };
	const c = { id: "c", n: 3 };
	const next = { id: "b", n: 4 };
	state.rows = [a, b, c];
	const seen = await Effect.runPromise(
		store.changes.pipe(
			Stream.filter((view) => view.status === "success"),
			Stream.tap((view) =>
				Effect.sync(() => {
					if (view.data[0]?.id !== "a" || view.data.length !== 3) return;
					send("DELETE", b);
					send("DELETE", a);
					send("DELETE", c);
					send("CREATE", next);
					state.connection?.("disconnected");
					send("CREATE", a);
					state.rows = [c, next];
					state.connection?.("connected");
				}),
			),
			Stream.take(7),
			Stream.runCollect,
		),
	);
	await disposed.promise;
	for (const view of seen) {
		expect(Object.isFrozen(view)).toBe(true);
		expect(Object.isFrozen(view.data)).toBe(true);
	}
	expect(Array.from(seen, (view) => view.data)).toEqual([
		[a, b, c],
		[a, c],
		[c],
		[],
		[next],
		[next],
		[c, next],
	]);
	expect(Array.from(seen).filter((view) => view.stale)).toEqual([
		{ status: "success", data: [next], stale: true, reason: "disconnected" },
	]);
	expect(state.fetches).toBe(2);
	expect(state.stops).toBe(1);
	expect(store.getSnapshot().status).toBe("loading");
});

test("deletions across word boundaries survive repeated window rollover", async () => {
	const { store, state, send } = fake();
	state.rows = Array.from({ length: 132 }, (_, n) => ({ id: String(n), n }));
	const ready = Promise.withResolvers<void>();
	const off = store.subscribe(ready.resolve);
	await ready.promise;
	const expected = new Map(state.rows.map((row) => [row.id, row]));
	const first = data(store);
	const change = (action: "DELETE" | "UPDATE", n: number) => {
		const row = { id: String(n), n: -n };
		send(action, row);
		if (action === "DELETE") expected.delete(row.id);
		else expected.set(row.id, row);
	};
	// With the first row gone, these pairs straddle slots 31/32, 63/64 and 95/96.
	for (const n of [0, 32, 33, 64, 65, 96, 97, 1, 131]) change("DELETE", n);
	for (const n of [31, 34, 63, 66, 95, 98, 130, 131]) change("UPDATE", n);
	expect(data(store)).toEqual([...expected.values()]);
	for (let n = 0; n < 512; n++) {
		const rows = [...expected.values()];
		const index = (n * 37) % rows.length;
		const id = Number(rows[index]!.id);
		change("DELETE", id);
		change("UPDATE", id);
		change("UPDATE", Number(rows[(index + 1) % rows.length]!.id));
		if (n % 31 === 0) expect(data(store)).toEqual([...expected.values()]);
	}
	expect(data(store)).toEqual([...expected.values()]);
	expect(first).toEqual(state.rows);
	expect(state.fetches).toBe(1);
	off();
});

test("an unread view owns its overlay rows before any listener can inspect them", async () => {
	let retained: Row[] = [];
	const { store, state, send } = fake({
		overlay: {
			apply(rows) {
				retained = rows;
				return rows;
			},
			subscribe: () => () => {},
		},
	});
	state.rows = [
		{ id: "a", n: 1 },
		{ id: "b", n: 2 },
	];
	const ready = Promise.withResolvers<void>();
	const off = store.subscribe(ready.resolve);
	await ready.promise;
	retained.length = 0;
	const first = store.getSnapshot();
	expect(first).toBe(store.getSnapshot());
	expect(data(store)).toEqual(state.rows);
	expect(Object.isFrozen(data(store))).toBe(true);
	send("DELETE", state.rows[0]!);
	retained.push({ id: "third", n: 3 });
	expect(data(store)).toEqual([state.rows[1]!]);
	expect(Object.isFrozen(data(store))).toBe(true);
	expect(first).toMatchObject({ data: state.rows });
	off();
});
