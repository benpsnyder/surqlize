import { Effect } from "effect";

type Tail = { seq: number; expected: string; replacement: string };

/** Where pending writes are kept, so that they survive a reload. */
export interface OutboxStorage {
	/**
	 * Allow consecutive waiting edits to share an atomic tail replacement.
	 * Opt in only when the replacement is committed as a unit, a rejected
	 * transaction leaves the prior row intact, and no individual edit needs
	 * a separate validation or commit hook. Other stores save one edit at a time.
	 */
	readonly groupPendingEdits?: boolean;
	/** Every stored write, in any order. */
	load(): Promise<ReadonlyArray<{ seq: number; payload: string }>>;
	/** Allocate a position after all existing rows and write it atomically. */
	append?(payload: string): Promise<number>;
	/** Replace an unchanged final row, or append payload after the current
	 * tail, in one transaction. A reused position alone is not a match. */
	appendOrReplace?(
		payload: string,
		tail: Tail,
	): Promise<{ seq: number; replaced: boolean }>;
	/** Hold the operation while dispatching or reconciling, across browser tabs. */
	withClaim?<A>(id: string, work: () => Promise<A>): Promise<A | undefined>;
	/** Store a write, or replace the one with this `seq`. */
	put(seq: number, payload: string): Promise<void>;
	remove(seq: number): Promise<void>;
	/**
	 * Change one entry atomically, only if its current payload exactly matches
	 * `expected`. An undefined expectation means absent, an undefined next
	 * value removes the entry. A mismatch leaves storage unchanged and returns
	 * false. A failed commit rejects.
	 */
	compareAndSwap?(
		seq: number,
		expected: string | undefined,
		next: string | undefined,
	): Promise<boolean>;
}

/** Pending writes kept in memory only: lost with the page, but works everywhere. */
export function memoryStorage(): OutboxStorage {
	const entries = new Map<number, string>();
	let last = 0;
	return {
		load: () =>
			Promise.resolve([...entries].map(([seq, payload]) => ({ seq, payload }))),
		append: (payload) => {
			entries.set(++last, payload);
			return Promise.resolve(last);
		},
		put: (seq, payload) => {
			last = Math.max(last, seq);
			entries.set(seq, payload);
			return Promise.resolve();
		},
		remove: (seq) => {
			entries.delete(seq);
			return Promise.resolve();
		},
		compareAndSwap: (seq, expected, next) => {
			if (entries.get(seq) !== expected) return Promise.resolve(false);
			if (next === undefined) entries.delete(seq);
			else {
				last = Math.max(last, seq);
				entries.set(seq, next);
			}
			return Promise.resolve(true);
		},
	};
}

/**
 * Pending writes kept in IndexedDB, so they are still there after a reload and
 * are sent when the store next starts. Needs a browser (or a runtime with an
 * `indexedDB` global).
 */
export function indexedDbStorage(name = "surqlize-outbox"): OutboxStorage {
	if (!globalThis.navigator?.locks)
		throw new Error("IndexedDB outboxes require Web Locks in a secure context");
	const STORE = "ops";

	const open = Effect.runSync(
		Effect.cached(
			Effect.callback<IDBDatabase, unknown>((resume) => {
				const request = indexedDB.open(name, 1);
				request.onupgradeneeded = () => request.result.createObjectStore(STORE);
				request.onsuccess = () => resume(Effect.succeed(request.result));
				request.onerror = () => resume(Effect.fail(request.error));
			}),
		),
	);

	// A successful request can still roll back. Only the transaction knows
	// whether its requests committed, including a comparison that changed nothing.
	const run = (
		mode: IDBTransactionMode,
		start: (store: IDBObjectStore) => void,
	) =>
		Effect.runPromise(
			Effect.flatMap(open, (db) =>
				Effect.callback<void, unknown>((resume) => {
					const tx = db.transaction(STORE, mode);
					tx.oncomplete = () => resume(Effect.void);
					tx.onabort = () =>
						resume(
							Effect.fail(
								tx.error ??
									new DOMException("Outbox transaction aborted", "AbortError"),
							),
						);
					start(tx.objectStore(STORE));
				}),
			),
		);

	const append = async (payload: string, tail?: Tail) => {
		let seq = 0;
		let replaced = false;
		await run("readwrite", (store) => {
			const request = tail
				? store.openCursor(null, "prev")
				: store.openKeyCursor(null, "prev");
			request.onsuccess = () => {
				const row = request.result;
				if (
					tail &&
					row?.key === tail.seq &&
					"value" in row &&
					row.value === tail.expected
				) {
					replaced = true;
					seq = tail.seq;
					store.put(tail.replacement, seq);
					return;
				}
				seq = Number(row?.key ?? 0) + 1;
				if (!Number.isSafeInteger(seq) || seq <= 0) {
					store.transaction.abort();
					return;
				}
				store.add(payload, seq);
			};
		});
		return { seq, replaced };
	};

	return {
		groupPendingEdits: true,
		load: async () => {
			const rows: { seq: number; payload: string }[] = [];
			await run("readonly", (store) => {
				const request = store.openCursor();
				request.onsuccess = () => {
					const cursor = request.result;
					if (!cursor) return;
					rows.push({ seq: Number(cursor.key), payload: String(cursor.value) });
					cursor.continue();
				};
			});
			return rows;
		},
		append: async (payload) => (await append(payload)).seq,
		appendOrReplace: append,
		withClaim: async (id, work) =>
			await navigator.locks.request(
				`surqlize:outbox:${name}:${id}`,
				{ ifAvailable: true },
				async (lock) => (lock ? work() : undefined),
			),
		put: (seq, payload) => run("readwrite", (store) => store.put(payload, seq)),
		remove: (seq) => run("readwrite", (store) => store.delete(seq)),
		compareAndSwap: async (seq, expected, next) => {
			let matched = false;
			await run("readwrite", (store) => {
				// Compare the current row and issue its write in the same transaction.
				const request = store.openCursor(seq);
				request.onsuccess = () => {
					const row = request.result;
					matched =
						expected === undefined ? row === null : row?.value === expected;
					if (!matched) return;
					if (next === undefined) store.delete(seq);
					else store.put(next, seq);
				};
			});
			return matched;
		},
	};
}
