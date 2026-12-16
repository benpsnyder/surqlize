import { Cause, Deferred, Effect, Exit, Stream, SubscriptionRef } from "effect";
import type { LiveMessage, LiveSignal } from "../query/live";
import { setNow } from "./state";

/**
 * What a {@link QueryStore} holds. A new object is produced whenever it
 * changes and the same object is returned until then, as
 * `useSyncExternalStore` and similar bindings require.
 *
 * - `loading`: the first result has not arrived.
 * - `success`: `data` is the latest view. When stale, `reason` distinguishes
 *   a disconnect, a registration gap or a refresh. A failed refresh carries its error.
 * - `error`: loading or live delivery ended. A previous view remains available
 *   as stale data for that installation only. Call
 *   {@link QueryStore.refetch} to try again.
 */
export type StoreSnapshot<T> =
	| { readonly status: "loading" }
	| {
			readonly status: "success";
			readonly data: readonly T[];
			readonly stale: boolean;
			readonly reason?: "disconnected" | "gap" | "refresh";
			readonly error?: unknown;
	  }
	| {
			readonly status: "error";
			readonly error: unknown;
			readonly reason?: LiveSignal["reason"] | "killed";
			readonly stale?: true;
			readonly data?: readonly T[];
	  };

/** How a store learns what changed: apply each notification, or ask again. */
export type StoreMode = "direct" | "refetch";

/** The connection events a store reacts to. */
export type ConnectionSignal = "connected" | "disconnected";

export type QueryStoreDeps<T> = {
	/** The table the query reads, to know which writes concern it. */
	table?: string;
	/** A retired installation must not publish or start another read. */
	active?(): boolean;
	/** Native managed streams emit GAP once the replacement registration is live. */
	managedRestart?: boolean;
	/**
	 * `direct`: every notification carries the full record, so it is applied to
	 * the result as it is. Only valid when the result is every record of the
	 * table. `refetch`: the result may depend on a filter, an order or a
	 * projection, so any change to the table runs the query again.
	 *
	 * A live query with a `WHERE` sends nothing when an update makes a record
	 * stop matching, so a filtered result cannot be kept up to date from its
	 * notifications; the store subscribes to the whole table instead.
	 */
	mode: StoreMode;
	/** Whether a write answer has the same shape as a row in this result. */
	projection?: ReadonlyMap<string, string>;
	storeRow?: "whole" | "fetched" | "projected";
	/** Run the query and return its rows. */
	fetch(signal: AbortSignal): Promise<T[]>;
	/** Subscribe to every change of the table. Resolves to a function that stops. */
	live(
		handler: (message: LiveMessage<T>) => void,
		observe: (signal: LiveSignal) => void,
	): Promise<() => void>;
	/** The identity of a record, to apply a notification to the right row. */
	keyOf(row: T): string;
	/** The identity of the record a notification is about. */
	keyOfId(id: unknown): string;
	/** Order the rows of a `direct` result. Rows are otherwise in arrival order. */
	sort?: (a: T, b: T) => number;
	/** Tell the store when the connection drops and returns. */
	onConnection?(listener: (signal: ConnectionSignal) => void): () => void;
	/**
	 * Writes that have been made locally and not yet accepted. They are shown on
	 * top of what the database says, so a change appears at once.
	 */
	overlay?: {
		/**
		 * `rows` with the pending writes applied. `insert` is whether a pending
		 * create may add a row: not when the result is filtered, as the store
		 * cannot tell whether the new record would match.
		 */
		apply(rows: T[], insert: boolean): T[];
		/** Keys whose pending writes may mask a concurrent live change. */
		pendingKeys?(): Iterable<string>;
		/** Call `listener` when the pending writes change. */
		subscribe(listener: () => void): () => void;
	};
	/**
	 * Whether a whole record, as the database returned it, belongs to the result:
	 * `true`, `false`, or `undefined` when that cannot be told. Only for `refetch`
	 * queries that are a plain filter.
	 */
	membership?: (row: T) => boolean | undefined;
	/** Whether a record that comes back from a write may be added to a `refetch` result. */
	insertable?: boolean;
	/** Called once the store has no subscribers and has shut down. */
	onDispose?(): void;
	/** Own a new registration, including when retained through an idle stop. */
	onStart?(): void;
	/**
	 * Called once, as the store is made, with a function that stops it at once,
	 * whether or not anything is still subscribed. For `Store.dispose()` only: a
	 * store otherwise stops itself when the last subscriber leaves.
	 */
	registerStop?(stop: () => void): void;
	/** How long to keep running after the last subscriber leaves. */
	idleMs: number;
	/** How long to wait for further changes before running a `refetch` query again. */
	debounceMs: number;
};

/**
 * How a {@link QueryStore} reads and watches its query, as Effects: the core's
 * form of {@link QueryStoreDeps}' `fetch` and `live`, which the store made by
 * {@link Store.query} gives.
 */
export type QueryStoreSources<T> = {
	/** Run the query: its rows. */
	readonly fetch: Effect.Effect<T[], unknown>;
	/** Subscribe to every change of the table: a function that stops. */
	live(
		handler: (message: LiveMessage<T>) => void,
		observe: (signal: LiveSignal) => void,
	): Effect.Effect<() => void, unknown>;
};

/** What a {@link QueryStore} is given beside how it reads and watches its query. */
export type QueryStoreSettings<T> = Omit<QueryStoreDeps<T>, "fetch" | "live">;

/** The Effects of the Promise functions of `deps`. A Promise is what a caller gives. */
const sourcesOf = <T>(deps: QueryStoreDeps<T>): QueryStoreSources<T> => ({
	fetch: Effect.tryPromise({
		try: (signal) => deps.fetch(signal),
		catch: (error) => error,
	}),
	live: (handler, observe) =>
		Effect.tryPromise({
			try: () => deps.live(handler, observe),
			catch: (error) => error,
		}),
});

const LOADING: StoreSnapshot<never> = Object.freeze({ status: "loading" });

/**
 * A live view of a query, shaped for `useSyncExternalStore`: `subscribe` and
 * `getSnapshot`. Created through {@link Store.query}, which shares one store
 * between everything that asks for the same query.
 *
 * It starts with its first subscriber and stops shortly after the last one
 * leaves, so a component that unmounts and mounts again straight away (React
 * StrictMode does this) does not tear down and set up the live query.
 */
export class QueryStore<T> {
	/** The snapshot: a new one is set whenever it changes. */
	readonly #state: SubscriptionRef.SubscriptionRef<StoreSnapshot<T>> =
		Effect.runSync(SubscriptionRef.make<StoreSnapshot<T>>(LOADING));
	readonly #listeners = new Set<() => void>();
	// Until an interior deletion, a slot is its base index plus offset. Then
	// slots stay stable across shifts and are recycled on deletion. For each
	// base index i, positions[slots[i]] is offset + i. The key lookup thus
	// survives a shift without rewriting the map or asking rows for keys.
	readonly #byKey = new Map<string, number>();
	#slots: number[] = [];
	#positions: number[] = [];
	readonly #free: number[] = [];
	// Map values start at the old origin when the dense index is built.
	#firstSlot = 0;
	#offset = 0;
	/** At most one marker per pending key, regardless of notification volume. */
	#pending = new Map<string, "waiting" | "read" | "live">();
	readonly #sources: QueryStoreSources<T>;

	#running = false;
	/** The live query could not be registered, so the store is not running. */
	#failedToStart = false;
	#stopLive: (() => void) | undefined;
	#stopConnection: (() => void) | undefined;
	#stopOverlay: (() => void) | undefined;
	/** The current rows in arrival order, before pending writes or sorting. */
	#base: T[] = [];
	#idle: ReturnType<typeof setTimeout> | undefined;
	#debounce: ReturnType<typeof setTimeout> | undefined;

	/** There is no ordering cursor between a read and a live event. Keep a
	 * single invalidation bit in place of an unbounded event buffer. */
	#reading = false;
	#read: Deferred.Deferred<void> | undefined;
	#offline = false;
	#awaitGap = false;
	#retired = false;
	readonly #closed = Deferred.makeUnsafe<void>();
	#dirty = false;
	#stale = false;
	#refreshError: unknown;
	#reason: "disconnected" | "gap" | "refresh" = "refresh";
	/** Distinguishes a load that was superseded by a restart. */
	#epoch = 0;

	readonly #deps: QueryStoreSettings<T>;

	/** A store over `deps`, whose `fetch` and `live` are Promises. */
	constructor(deps: QueryStoreDeps<T>);
	/** A store whose query is read and watched by the Effects of `sources`. */
	constructor(deps: QueryStoreSettings<T>, sources: QueryStoreSources<T>);
	constructor(
		deps: QueryStoreSettings<T> | QueryStoreDeps<T>,
		sources?: QueryStoreSources<T>,
	) {
		this.#deps = deps;
		this.#sources = sources ?? sourcesOf(deps as QueryStoreDeps<T>);
		deps.registerStop?.(() => this.#retire());
	}

	/** The table this query reads. */
	get table(): string | undefined {
		return this.#deps.table;
	}

	/** Subscribe to changes of the snapshot. Returns a function that unsubscribes. */
	subscribe = (listener: () => void): (() => void) => {
		if (!this.#active()) return () => {};
		const lease = () => listener();
		this.#listeners.add(lease);
		clearTimeout(this.#idle);
		this.#idle = undefined;
		if (!this.#running) Effect.runFork(this.#start());
		return () => {
			if (!this.#listeners.delete(lease)) return;
			if (this.#listeners.size === 0) this.#scheduleStop();
		};
	};

	/** The current snapshot. The same object is returned until something changes. */
	getSnapshot = (): StoreSnapshot<T> =>
		this.#active() ? SubscriptionRef.getUnsafe(this.#state) : LOADING;

	#active(): boolean {
		if (!this.#retired && this.#deps.active?.() === false) this.#retire();
		return !this.#retired;
	}
	#retire(): void {
		if (this.#retired) return;
		this.#retired = true;
		Deferred.doneUnsafe(this.#closed, Exit.void);
		this.#stop();
		for (const listener of this.#listeners) listener();
		this.#listeners.clear();
	}

	/**
	 * The snapshots, as a `Stream`: the current one, then each new one. Running
	 * it subscribes, which starts the query; ending it unsubscribes, and the
	 * query stops once nothing else holds it.
	 */
	readonly changes: Stream.Stream<StoreSnapshot<T>> = Stream.unwrap(
		Effect.as(
			Effect.acquireRelease(
				Effect.sync(() => this.subscribe(() => {})),
				(unsubscribe) => Effect.sync(unsubscribe),
			),
			SubscriptionRef.changes(this.#state).pipe(
				Stream.interruptWhen(Deferred.await(this.#closed)),
			),
		),
	);

	/**
	 * Run the query again now and replace the result with what it returns. A
	 * query that failed to start has no live subscription yet, so it is started
	 * again instead.
	 */
	refetch(): Promise<void> {
		return Effect.runPromise(this.refetchEffect);
	}

	/** {@link refetch}, as an Effect. */
	get refetchEffect(): Effect.Effect<void> {
		return Effect.suspend(() =>
			this.#failedToStart ? this.#start() : this.#load(),
		);
	}

	#publish(next: StoreSnapshot<T>): void {
		if (!this.#active()) return;
		setNow(this.#state, next);
		for (const listener of [...this.#listeners]) listener();
	}

	// Keep direct rows dense so publishing copies the array without walking
	// the map. Replacing a duplicate keeps its first position, as Map.set does.
	#setRow(key: string, row: T): void {
		const existing = this.#byKey.get(key);
		if (existing !== undefined) {
			const position = this.#positions[existing - this.#firstSlot] ?? existing;
			this.#base[position - this.#offset] = row;
			return;
		}
		// Bound the origin even for a rolling window of deletes and appends.
		if (this.#offset && this.#offset >= this.#base.length) this.#rebase();
		if (!this.#positions.length) {
			this.#byKey.set(key, this.#offset + this.#base.length);
			this.#base.push(row);
			return;
		}
		const slot = this.#free.pop() ?? this.#positions.length;
		this.#byKey.set(key, slot + this.#firstSlot);
		this.#positions[slot] = this.#offset + this.#base.length;
		this.#slots.push(slot);
		this.#base.push(row);
	}

	// Map insertion order is base order, including after replacement or
	// reinsertion. Renumber only surviving keys, without rereading any row.
	#rebase(): void {
		let slot = 0;
		for (const key of this.#byKey.keys()) this.#byKey.set(key, slot++);
		this.#clearIndex();
	}

	// Removing either end keeps the remaining positions contiguous.
	#indexForDeletion(index: number): void {
		if (index === 0 || index === this.#base.length - 1) return;
		// Keep map values stable and index just the survivors.
		this.#firstSlot = this.#offset;
		this.#offset = 0;
		const positions = new Array<number>(this.#base.length).fill(0);
		for (let i = 0; i < positions.length; i++) positions[i] = i;
		this.#positions = positions;
		this.#slots = this.#positions.slice();
	}

	#deleteRow(key: string): void {
		if (this.#deps.mode === "refetch") {
			this.#base = this.#base.filter((row) => this.#deps.keyOf(row) !== key);
			return;
		}
		const slot = this.#byKey.get(key);
		if (slot === undefined) return;
		// A refill starts a new order, with no slots from the drained view.
		if (this.#base.length === 1) {
			this.#clearRows();
			return;
		}
		const index =
			(this.#positions[slot - this.#firstSlot] ?? slot) - this.#offset;
		if (!this.#positions.length) this.#indexForDeletion(index);
		this.#byKey.delete(key);
		if (this.#positions.length) this.#free.push(this.#slots[index]!);
		if (index === 0) {
			if (this.#positions.length) this.#slots.shift();
			this.#base.shift();
			this.#offset++;
			return;
		}
		if (!this.#positions.length) {
			this.#base.pop();
			return;
		}
		this.#slots.splice(index, 1);
		this.#base.splice(index, 1);
		// Advance the origin when fewer positions precede the deleted row.
		// Only one side needs to change, and live slot numbers stay stable.
		const prefix = index < this.#slots.length / 2;
		if (prefix) this.#offset++;
		const end = prefix ? index : this.#slots.length;
		for (let i = prefix ? 0 : index; i < end; i++)
			this.#positions[this.#slots[i]!] = i + this.#offset;
	}

	#clearRows(): void {
		this.#base = [];
		this.#byKey.clear();
		this.#clearIndex();
	}

	#clearIndex(): void {
		this.#free.length = 0;
		this.#positions.length = 0;
		this.#slots.length = 0;
		this.#firstSlot = 0;
		this.#offset = 0;
	}

	/** Publish the result, with the pending writes applied on top of it. */
	#publishView(): void {
		const direct = this.#deps.mode === "direct";
		let data = [...this.#base];
		if (this.#deps.overlay) data = this.#deps.overlay.apply(data, direct);
		if (this.#deps.sort) data.sort(this.#deps.sort);
		this.#publish(
			Object.freeze({
				status: "success",
				data: Object.freeze(data),
				stale: this.#stale,
				...(this.#stale && { reason: this.#reason }),
				...(this.#refreshError !== undefined && { error: this.#refreshError }),
			}),
		);
	}

	/**
	 * Keep the accepted record unless a live change overlapped the write.
	 * Removing the pending write then publishes the new view.
	 *
	 * The result is a whole table row. A `refetch` query that is not a plain
	 * filter may select or compute other columns, so a row it holds keeps its
	 * keys: the result updates the keys the row has and adds none.
	 */
	acknowledge(change: { key: string; row?: unknown }): void {
		// A write acknowledgement is itself an invalidation. Its notification
		// can be missed, and its row cannot tell us an order, limit or projection.
		const observation = this.#pending.get(change.key);
		this.#pending.delete(change.key);
		if (
			this.#running &&
			(this.#deps.mode === "refetch" ||
				!this.#deps.overlay?.pendingKeys ||
				observation === "read" ||
				observation === "live")
		) {
			if (!this.#offline) {
				this.#stale = true;
				this.#reason = "refresh";
			}
			this.#scheduleRefetch();
		} else if (this.#read) this.#dirty = true;
		// The write result may be older than the live row (or deletion)
		// that arrived while storage was clearing the pending operation.
		// Leave that observation in place until the coalesced read settles.
		if (observation === "live") return;
		if (change.row === undefined) {
			this.#deleteRow(change.key);
			return;
		}
		const row = change.row as T;
		if (this.#deps.mode === "direct") {
			this.#setRow(change.key, row);
			return;
		}
		// A filtered result: the row belongs in it only if it passes the filter.
		const member = this.#deps.membership?.(row);
		const present = this.#base.some((r) => this.#deps.keyOf(r) === change.key);
		if (member === false) {
			this.#deleteRow(change.key);
		} else if (present) {
			this.#base = this.#base.map((r) =>
				this.#deps.keyOf(r) === change.key ? this.#accepted(r, row) : r,
			);
		} else if (member === true && this.#deps.insertable) {
			this.#base = [...this.#base, row];
		}
	}

	/** The row `held` becomes when the database accepts a write that returned `row`. */
	#accepted(held: T, row: T): T {
		// The rows of a plain filter are whole table rows, so the result replaces them.
		if (this.#deps.membership || this.#deps.storeRow === "whole") return row;
		// Replacing a fetched model with a raw link (or a shallow clone without
		// the model's private fields) breaks its methods. Keep it until the read.
		if (this.#deps.storeRow === "fetched") return held;
		if (this.#deps.projection) {
			const fields = new Map(Object.entries(held as object));
			for (const [alias, source] of this.#deps.projection) {
				if (Object.hasOwn(row as object, source))
					fields.set(alias, (row as Record<string, unknown>)[source]);
				else fields.delete(alias);
			}
			return Object.fromEntries(fields) as T;
		}
		if (this.#deps.storeRow === "projected") return held;
		const kept = Object.assign(
			Object.create(Object.getPrototypeOf(held)),
			held,
		);
		for (const key of Object.keys(row as object)) {
			if (Object.hasOwn(held as object, key)) {
				kept[key] = (row as Record<string, unknown>)[key];
			}
		}
		return kept;
	}

	#start(): Effect.Effect<void> {
		return Effect.suspend(() => {
			if (!this.#active() || this.#running || !this.#listeners.size)
				return Effect.void;
			this.#deps.onStart?.();
			this.#running = true;
			this.#failedToStart = false;
			const epoch = ++this.#epoch;
			const active = () => epoch === this.#epoch && this.#active();
			this.#stopConnection = this.#deps.onConnection?.((signal) => {
				if (active()) this.#onConnection(signal);
			});
			return this.#sources
				.live(
					(message) => {
						if (active()) this.#onMessage(message);
					},
					(signal) => {
						if (active()) this.#signal(signal);
					},
				)
				.pipe(
					Effect.flatMap((stop) => {
						if (!active()) {
							stop();
							return Effect.void;
						}
						this.#stopLive = stop;

						this.#trackPending();
						this.#stopOverlay = this.#deps.overlay?.subscribe(() => {
							if (!active()) return;
							this.#trackPending();
							if (this.getSnapshot().status === "success") this.#publishView();
						});
						return this.#load();
					}),
					Effect.catchCause((cause) =>
						Effect.sync(() => {
							if (epoch !== this.#epoch) return;
							this.#terminate("source", Cause.squash(cause));
						}),
					),
				);
		});
	}

	// Index only when the queue changes. Notifications need one key lookup,
	// and a failed or discarded write leaves no marker behind.
	#trackPending(): void {
		if (this.#deps.mode !== "direct" || !this.#deps.overlay?.pendingKeys)
			return;
		const previous = this.#pending;
		this.#pending = new Map();
		for (const key of this.#deps.overlay.pendingKeys())
			this.#pending.set(key, previous.get(key) ?? "waiting");
	}

	#load(): Effect.Effect<void> {
		return Effect.suspend(() => {
			if (
				!this.#active() ||
				!this.#running ||
				this.#offline ||
				this.#awaitGap ||
				!this.#stopLive
			)
				return Effect.void;
			if (this.#read) return Deferred.await(this.#read);
			clearTimeout(this.#debounce);
			this.#debounce = undefined;
			const read = Deferred.makeUnsafe<void>();
			this.#read = read;
			const next = this.#readUntilCurrent(read);
			return Effect.ensuring(
				Effect.raceFirst(next, Deferred.await(read)),
				Effect.sync(() => {
					if (this.#read === read) this.#releaseRead();
				}),
			);
		});
	}

	/** Only the installed reader may publish or start a follow-up read. */
	#readUntilCurrent(read: Deferred.Deferred<void>): Effect.Effect<void> {
		this.#dirty = false;
		this.#reading = true;
		return Effect.flatMap(Effect.exit(this.#sources.fetch), (result) => {
			if (read !== this.#read || !this.#active()) return Effect.void;
			this.#reading = false;
			if (!this.#dirty) {
				if (Exit.isSuccess(result)) this.#accept(result.value);
				else this.#failLoad(Cause.squash(result.cause));
			}
			return this.#dirty && this.#read === read
				? this.#readUntilCurrent(read)
				: Effect.void;
		});
	}

	#releaseRead(): void {
		const read = this.#read;
		this.#read = undefined;
		this.#reading = false;
		if (read) Deferred.doneUnsafe(read, Exit.void);
	}

	/** Publish only after a read whose snapshot boundary was quiet. */
	#accept(rows: T[]): void {
		this.#stale = false;
		this.#refreshError = undefined;
		if (this.#deps.mode === "refetch") {
			this.#base = rows;
			this.#publishView();
			return;
		}
		for (const [key, state] of this.#pending)
			if (state === "waiting") this.#pending.set(key, "read");
		this.#clearRows();
		for (const row of rows) this.#setRow(this.#deps.keyOf(row), row);
		this.#publishView();
	}

	#failLoad(error: unknown): void {
		// A refresh that fails keeps the data it has; only a first load is an error.
		const snapshot = this.getSnapshot();
		if (snapshot.status === "success") {
			this.#refreshError = error;
			this.#publishStale("refresh");
		} else
			this.#publish(
				Object.freeze({
					status: "error",
					error,
					...(snapshot.status === "error" &&
						snapshot.data && { data: snapshot.data, stale: true as const }),
				}),
			);
	}

	#publishStale(reason: "gap" | "refresh" | "disconnected"): void {
		this.#stale = true;
		this.#reason = reason;
		const snapshot = this.getSnapshot();
		if (snapshot.status !== "success") return;
		// The data reference is unchanged here. Keep invalidating the read in
		// #signal, but do not notify every subscriber of the same gap again.
		if (reason === "gap" && snapshot.stale && snapshot.reason === reason)
			return;
		this.#publish(
			Object.freeze({
				status: "success",
				data: snapshot.data,
				stale: true,
				reason,
				...(this.#refreshError !== undefined && { error: this.#refreshError }),
			}),
		);
	}

	#terminate(reason: LiveSignal["reason"] | "killed", error: unknown): void {
		const snapshot = this.getSnapshot();
		this.#stopSources();
		this.#failedToStart = true;
		this.#publish(
			Object.freeze({
				status: "error",
				reason,
				error,
				...(snapshot.status !== "loading" &&
					snapshot.data && { data: snapshot.data, stale: true as const }),
			}),
		);
	}

	#signal(signal: LiveSignal): void {
		if (signal.reason !== "gap") {
			this.#terminate(
				signal.reason,
				"error" in signal
					? signal.error
					: new Error("The live subscription ended"),
			);
			return;
		}
		this.#awaitGap = false;
		this.#publishStale("gap");
		if (this.#offline) return;
		this.#scheduleRefetch();
	}

	#onMessage(message: LiveMessage<T>): void {
		if (message.action === "KILLED") {
			this.#terminate(
				"killed",
				new Error("The live subscription was killed by the server"),
			);
			return;
		}
		if (this.#offline || !this.#stopLive || this.#awaitGap) return;
		if (this.#deps.mode === "refetch") {
			this.#scheduleRefetch();
			return;
		}
		const key = this.#deps.keyOfId(message.recordId);
		if (this.#pending.has(key)) this.#pending.set(key, "live");
		if (this.#reading || this.getSnapshot().status !== "success") {
			this.#scheduleRefetch();
			return;
		}
		if (message.action === "DELETE") this.#deleteRow(key);
		else this.#setRow(key, message.value);
		this.#publishView();
	}

	#scheduleRefetch(): void {
		if (this.#read) {
			this.#dirty = true;
			return;
		}
		clearTimeout(this.#debounce);
		this.#debounce = setTimeout(() => {
			this.#debounce = undefined;
			Effect.runFork(this.#load());
		}, this.#deps.debounceMs);
	}

	#onConnection(signal: ConnectionSignal): void {
		if (signal === "disconnected") {
			this.#offline = true;
			// Connected can precede re-registration. Reading in between can miss
			// a change forever. The managed SDK emits GAP even on a quiet table.
			this.#awaitGap = !!this.#stopLive && !!this.#deps.managedRestart;
			this.#releaseRead();
			this.#publishStale("disconnected");
		} else if (this.#offline) {
			this.#offline = false;
			if (!this.#awaitGap) Effect.runFork(this.#load());
		}
	}

	#scheduleStop(): void {
		clearTimeout(this.#idle);
		this.#idle = setTimeout(() => this.#stop(), this.#deps.idleMs);
	}

	#stop(): void {
		clearTimeout(this.#idle);
		this.#idle = undefined;
		this.#stopSources();
		this.#clearRows();
		this.#pending.clear();
		this.#refreshError = undefined;
		this.#stale = false;
		setNow(this.#state, LOADING);
		this.#deps.onDispose?.();
	}

	#stopSources(): void {
		this.#running = false;
		this.#failedToStart = false;
		this.#epoch++;
		clearTimeout(this.#debounce);
		this.#debounce = undefined;
		this.#stopLive?.();
		this.#stopLive = undefined;
		this.#stopConnection?.();
		this.#stopConnection = undefined;
		this.#stopOverlay?.();
		this.#stopOverlay = undefined;
		this.#releaseRead();
		this.#dirty = false;
		this.#offline = false;
		this.#awaitGap = false;
	}
}
