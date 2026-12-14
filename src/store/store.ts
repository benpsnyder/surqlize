import {
	Deferred,
	Effect,
	Schema as EffectSchema,
	Exit,
	Fiber,
	SchemaParser,
	Stream,
} from "effect";
import {
	isTransactionConflict,
	RecordId,
	SurrealEncodeError,
	toSurqlString,
} from "surrealdb";
import { OrmError, TypeParseError } from "../error";
import type { LiveMessage, LiveSignal } from "../query/live";
import {
	applyContent,
	applyMerge,
	type CreateInput,
} from "../query/modification-methods";
import { isServerFailure } from "../query/request";
import type { SelectQuery } from "../query/select";
import {
	checkWrite,
	inputFor,
	type OperationInput,
	type WritableKeys,
} from "../schema/arguments";
import {
	descriptorOf,
	type HasDescriptor,
	type IdOf,
	type KeyNamesOf,
	type KeyOf,
	recordFor,
} from "../schema/descriptor-key";
import { bindModelContexts, hydrateModelRow } from "../schema/model";
import { ModelType } from "../schema/model-type";
import type { Orm } from "../schema/orm";
import type { WorkableContext } from "../utils";
import { storeCreate, storeWrites } from "./create";
import { recordKeyOf } from "./identity";
import { matchesWhere } from "./match";
import {
	memoryStorage,
	Outbox,
	type OutboxOp,
	type OutboxStorage,
} from "./outbox";
import type { OutboxScope } from "./outbox-recovery";
import {
	applyOverlayWithMaterializer,
	mergeFields,
	type OverlayMaterializer,
} from "./overlay";
import {
	type ConnectionSignal,
	QueryStore,
	type QueryStoreSources,
	type StoreSnapshot,
} from "./query-store";

/** A shared or persistent queue always requires an explicit owner.
 * A private memory queue uses a fresh key unless one is supplied. */
export type StoreOptions = (
	| { storage: OutboxStorage; outboxScope: OutboxScope }
	| { storage?: undefined; outboxScope?: OutboxScope }
) & {
	/**
	 * Where connection events come from. Defaults to the connection of the ORM
	 * when it is a `SurrealClient`, whose `statusChanges()` it follows. Without
	 * one, the store cannot tell when the connection dropped and so does not
	 * refresh after a reconnect.
	 */
	connection?: ConnectionEvents;
	/** Abort when changing principal, session or connection installation. Make
	 * a new Store for the next installation. A quiet query then drops its view
	 * immediately, without waiting for any network event. */
	lifetime?: AbortSignal;
	/** How long a query keeps running after its last subscriber leaves. Default 100. */
	idleMs?: number;
	/** How long to wait for further changes before a recovery read. Default 20. */
	debounceMs?: number;
	/** The first and the longest wait before sending a write again. Default 500 and 30000. */
	retry?: { minMs?: number; maxMs?: number };
	/**
	 * Holds the store off the database until it resolves, for a connection that
	 * has to be signed in first. Until then the store registers no live query,
	 * reads nothing and sends no write; a write made meanwhile is queued and shown
	 * at once, and one kept in `storage` from an earlier session waits too.
	 *
	 * It is called the first time something needs the connection: the first
	 * subscriber of a query, a write, or `refetch()`. Never when the store is made,
	 * never again once it has resolved, and never twice at once. A write kept in
	 * `storage` does not call it by itself; it waits for one of those. If it
	 * rejects, queries report the error, writes stay queued and are not rejected,
	 * and the next write, `refetch()`, or subscriber of a query that is not running
	 * calls it again; a query that failed to start is started over by `refetch()`
	 * or a new subscriber. It is not called again after a reconnect.
	 */
	gate?: () => Promise<void>;
};

/** What a write call returns: the record it is about, and when the database has settled it. */
export type Write<Tb extends string, Row> = {
	/** The id of the record, known straight away, including for a create that was given none. */
	id: Row extends { id: infer I extends RecordId<Tb> } ? I : RecordId<Tb>;
	/**
	 * Resolves with the stored record once the database accepts the write, or
	 * `undefined` for a delete. Rejects if the database refuses it, in which case
	 * the change is taken back. While offline it stays pending, and the write is
	 * sent when the connection returns. A missing acknowledgement requires
	 * reconciliation through `store.pending`.
	 */
	committed: Promise<Row | undefined>;
};

/** What the store listens to: a `SurrealClient`'s changes of status, as events. */
export type ConnectionEvents = {
	subscribe(
		event: "connected" | "reconnecting" | "disconnected",
		listener: () => void,
	): () => void;
};

export type QueryOptions<T> = {
	/** Order the rows of an unfiltered query. Filtered queries order themselves with `.orderBy()`. */
	sort?: (a: T, b: T) => number;
};

type Row<Q> = Awaited<Q> extends readonly (infer R)[] ? R : Awaited<Q>;

type ClientFilter = {
	where: Record<string, unknown> | undefined;
	ordered: boolean;
};

const isConnectionEvents = (value: unknown): value is ConnectionEvents =>
	typeof (value as ConnectionEvents | undefined)?.subscribe === "function";

/** The part of a `SurrealClient` that says how its connection is. */
type StatusSource = {
	statusChanges(options?: {
		signal?: AbortSignal;
	}): AsyncIterable<"connecting" | "connected" | "reconnecting" | "closed">;
};

const isStatusSource = (value: unknown): value is StatusSource =>
	typeof (value as StatusSource | undefined)?.statusChanges === "function";

/**
 * The events of a client's connection, read from its `statusChanges()`. The
 * first status it gives is the state now, which is not an event, so it is
 * passed over; `closed` is a disconnection.
 */
function statusEvents(source: StatusSource): ConnectionEvents {
	return {
		subscribe(event, listener) {
			const following = Effect.runFork(
				followStatus(source, (happened) => {
					if (happened === event) listener();
				}),
			);
			return () => {
				Effect.runFork(Fiber.interrupt(following));
			};
		},
	};
}

/** Call `onEvent` for each change of `source`'s status after the first, until interrupted. */
const followStatus = (
	source: StatusSource,
	onEvent: (event: "connected" | "reconnecting" | "disconnected") => void,
): Effect.Effect<void> =>
	Stream.fromAsyncIterable(source.statusChanges(), (error) => error).pipe(
		Stream.drop(1),
		Stream.runForEach((status) =>
			Effect.sync(() => {
				if (status !== "connecting")
					onEvent(status === "closed" ? "disconnected" : status);
			}),
		),
		// The stream ends when the subscription is stopped or the client closes.
		Effect.ignore,
	);

/** A stable key for a query: its text and what it binds. */
function keyOf(text: string, bindings: unknown): string {
	return `${text}\u0000${keyOfValue(bindings, [])}`;
}

/**
 * A string for a binding, different for values that differ. Each kind of
 * container is tagged, so that a `Set` and an array of the same items do not
 * share a key, and bytes are written out. A value of the SDK (a record id, a
 * decimal, a datetime) is written as SurrealQL, which keeps it apart from the
 * text and the number it prints as, and does not depend on a class name that a
 * bundler may have changed. Any other instance of a class is told apart by its
 * class name only, so two of one class share a key. Never throws.
 */
function keyOfValue(value: unknown, parents: object[]): string {
	switch (typeof value) {
		case "string":
			return JSON.stringify(value);
		case "bigint":
			return `${value}n`;
		case "symbol":
			return `symbol(${value.description ?? ""})`;
		case "function":
			return `function(${value.name})`;
		case "object":
			break;
		default:
			return String(value);
	}
	if (value === null) return "null";
	if (parents.includes(value)) return "[circular]";
	const inner = [...parents, value];
	const each = (items: Iterable<unknown>) =>
		[...items].map((item) => keyOfValue(item, inner)).join(",");

	if (Array.isArray(value)) return `[${each(value)}]`;
	if (value instanceof Set) return `set[${each(value)}]`;
	if (value instanceof Map)
		return `map[${[...value].map(([k, v]) => `${keyOfValue(k, inner)}=>${keyOfValue(v, inner)}`).join(",")}]`;
	if (value instanceof ArrayBuffer) return `buffer(${hex(value)})`;
	if (ArrayBuffer.isView(value))
		return `${value.constructor.name}(${hex(value.buffer, value.byteOffset, value.byteLength)})`;
	if (value instanceof Date) return `date(${value.getTime()})`;
	const proto = Object.getPrototypeOf(value);
	if (proto === Object.prototype || proto === null) {
		const entries = Object.entries(value).map(
			([k, v]) => `${JSON.stringify(k)}:${keyOfValue(v, inner)}`,
		);
		return `{${entries.join(",")}}`;
	}
	try {
		const text = toSurqlString(value);
		if (!text.startsWith("[object ")) return text;
	} catch {
		// No form of its own: told apart by its class below.
	}
	return `class(${(value as object).constructor?.name ?? "unknown"})`;
}

const hex = (buffer: ArrayBufferLike, offset = 0, length?: number): string =>
	Array.from(new Uint8Array(buffer, offset, length), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");

function writeKey(op: OutboxOp): string {
	return recordKeyOf(new RecordId(op.table, op.id as never));
}

/**
 * The key of a row, or `undefined` for one that is not a record: a projection
 * need not select `id`, or return an object at all.
 */
function recordKey(row: unknown): string | undefined {
	const id = (row as { id?: unknown } | null | undefined)?.id;
	return id === undefined || id === null ? undefined : recordKeyOf(id);
}

/**
 * Live views of queries. Ask for a query with {@link Store.query} and
 * subscribe to the {@link QueryStore} it returns; asking for the same query
 * again returns the same store, so every component that shows it shares one
 * live subscription.
 *
 * ```ts
 * const store = createStore(db);
 * const open = store.query("task", (q) => q.where({ done: false }));
 *
 * const stop = open.subscribe(() => render(open.getSnapshot()));
 * ```
 */
export class Store<O extends Orm> {
	// Strong references exist only while a query owns resources. A UI may
	// keep a handle through an idle stop and remount it much later.
	readonly #stores = new Map<QueryStore<unknown>, () => void>();
	readonly #cache = new Map<string, WeakRef<QueryStore<unknown>>>();
	readonly #forget = new FinalizationRegistry<string>((key) => {
		if (!this.#cache.get(key)?.deref()) this.#cache.delete(key);
	});
	readonly #listeners = new Set<(signal: ConnectionSignal) => void>();
	#connectionEpoch = 0;
	readonly #scope: OutboxScope | undefined;
	readonly #managedRestart: boolean;
	readonly #sortIds = new WeakMap<object, number>();
	#sortId = 0;
	#disposed = false;
	readonly #idleMs: number;
	readonly #debounceMs: number;
	readonly #connection: ConnectionEvents | undefined;
	readonly #outbox: Outbox;
	readonly #gate: (() => Promise<void>) | undefined;
	#gateOpen: boolean;
	/** The call of the gate in progress, if there is one. */
	#opening: Deferred.Deferred<void, unknown> | undefined;

	/**
	 * Writes that have not been accepted by the database yet, oldest first. The
	 * same array is returned until it changes.
	 */
	readonly pending: Pick<
		Outbox,
		"subscribe" | "getSnapshot" | "unresolved" | "resolve" | "flush"
	>;

	/** Resolves once the writes of an earlier session have been loaded from storage. */
	readonly ready: Promise<void>;

	constructor(
		readonly db: O,
		options: StoreOptions = {},
	) {
		this.#scope = options.outboxScope && { ...options.outboxScope };
		this.#idleMs = options.idleMs ?? 100;
		this.#debounceMs = options.debounceMs ?? 20;
		const candidate = options.connection ?? db.surreal;
		this.#managedRestart = !options.connection && isStatusSource(candidate);
		this.#connection = isConnectionEvents(candidate)
			? candidate
			: isStatusSource(candidate)
				? statusEvents(candidate)
				: undefined;
		this.#gate = options.gate;
		this.#gateOpen = options.gate === undefined;
		if (options.storage && !options.outboxScope)
			throw new TypeError("An explicit outboxScope is required with storage");
		const key = options.outboxScope?.key ?? crypto.randomUUID();
		this.#outbox = new Outbox({
			outboxScope: options.outboxScope ?? { key, current: () => key },
			storage: options.storage ?? memoryStorage(),
			canFold: (table) => !descriptorOf(this.db.tables?.[table]),
			send: (op) => this.#send(op),
			acknowledge: (op, row) => this.#acknowledge(op, row),
			readback: (op, row) => {
				if (op.kind === "delete") return undefined;
				const db: Orm = this.db;
				this.#writeTable(op.table);
				const [record] = db.select(op.table).parseResult([row]);
				return record;
			},
			// A write that lost a race with another one was not applied, and sending it
			// again cannot count it twice, so it is not a refusal. Only a server that
			// reports the conflict in a structured way (3.1.0 or later) is recognised.
			isPermanent: (error) =>
				!isTransactionConflict(error) &&
				(isServerFailure(error) ||
					error instanceof OrmError ||
					error instanceof TypeParseError ||
					error instanceof SurrealEncodeError),
			isOnline: () =>
				(this.#connection === undefined || this.#online) && this.#gateOpen,
			onWrite: () => {
				if (!this.#gateOpen) Effect.runFork(Effect.ignore(this.#open()));
			},
			retry: {
				minMs: options.retry?.minMs ?? 500,
				maxMs: options.retry?.maxMs ?? 30_000,
			},
		});
		this.pending = this.#outbox;
		this.ready = this.#outbox.ready;
		this.#watchConnection();
		this.#watchLifetime(options.lifetime);
	}
	#watchLifetime(lifetime?: AbortSignal): void {
		if (lifetime?.aborted) this.dispose();
		else if (lifetime) {
			const stop = () => this.dispose();
			lifetime.addEventListener("abort", stop, { once: true });
			this.#unwatch.push(() => lifetime.removeEventListener("abort", stop));
		}
	}

	#online = true;
	#unwatch: (() => void)[] = [];

	/** Keep track of the connection, and send waiting writes when it returns. */
	#watchConnection(): void {
		const connection = this.#connection;
		if (!connection) return;
		this.#unwatch.push(
			connection.subscribe("connected", () => {
				this.#online = true;
				const epoch = ++this.#connectionEpoch;
				// Flush once per connection, before releasing any waiting read.
				Effect.runFork(
					Effect.ensuring(
						this.#outbox.flushEffect,
						Effect.sync(() => {
							if (epoch === this.#connectionEpoch)
								for (const notify of this.#listeners) notify("connected");
						}),
					),
				);
			}),
		);
		for (const event of ["reconnecting", "disconnected"] as const) {
			this.#unwatch.push(
				connection.subscribe(event, () => {
					this.#online = false;
					this.#connectionEpoch++;
					for (const notify of this.#listeners) notify("disconnected");
				}),
			);
		}
	}

	/**
	 * Stop everything the store started: its listeners on the connection, the
	 * sending of the writes that are still waiting, and every running query, even
	 * one that is subscribed. For a store made for a short-lived scope, such as a
	 * request or a test, so that it does not outlive it. A write that is on its
	 * way ends as the database answers, but none is sent or retried after it.
	 * The pending view becomes empty. Stored entries survive disposal.
	 * A new owner of the same queue must
	 * reconcile any uncertain outcomes before the affected records can advance.
	 */
	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		this.#connectionEpoch++;
		for (const off of this.#unwatch) off();
		this.#unwatch = [];
		this.#outbox.dispose();
		for (const stop of [...this.#stores.values()]) stop();
		this.#cache.clear();
	}

	readonly #leases = new Set<Promise<void>>();

	/** Dispose immediately and wait for every outstanding live registration to close. */
	async close(): Promise<void> {
		this.dispose();
		await Promise.all(this.#leases);
	}

	async #watch(
		open: () => Promise<
			(() => void | Promise<void>) & { close?(): Promise<void> }
		>,
	): Promise<() => void> {
		let release!: () => void;
		const lease = new Promise<void>((done) => {
			release = done;
		});
		this.#leases.add(lease);
		const finish = () => {
			this.#leases.delete(lease);
			release();
		};
		try {
			const stop = await open();
			return () => {
				void Promise.resolve(stop.close ? stop.close() : stop()).then(
					finish,
					finish,
				);
			};
		} catch (error) {
			finish();
			throw error;
		}
	}

	/**
	 * Open the gate, if there is one and it is not open yet. Only one call to it
	 * is made at a time, and a failed one is forgotten, so the next need tries
	 * again. Writes that were held are sent once it has opened.
	 */
	#open(): Effect.Effect<void, unknown> {
		return Effect.suspend(() => {
			if (this.#gateOpen) return Effect.void;
			if (this.#opening === undefined) {
				const opening = Deferred.makeUnsafe<void, unknown>();
				this.#opening = opening;
				const gate = this.#gate;
				Effect.runFork(
					Effect.tryPromise({
						try: () => gate?.() ?? Promise.resolve(),
						catch: (error) => error,
					}).pipe(
						Effect.exit,
						Effect.flatMap((exit) =>
							Effect.sync(() => {
								this.#opening = undefined;
								if (Exit.isSuccess(exit)) {
									this.#gateOpen = true;
									Effect.runFork(this.#outbox.flushEffect);
								}
								Deferred.doneUnsafe(opening, exit);
							}),
						),
					),
				);
			}
			return Deferred.await(this.#opening);
		});
	}

	/** `run`, after the gate has opened. Not wrapped at all when there is no gate. */
	#gated<T, E>(run: Effect.Effect<T, E>): Effect.Effect<T, unknown> {
		const ready = Effect.suspend(
			(): Effect.Effect<T, unknown> =>
				this.#disposed ||
				(this.#scope && this.#scope.current() !== this.#scope.key)
					? Effect.fail(new OrmError("Store installation is no longer active"))
					: run,
		);
		if (!this.#gate) return ready;
		return Effect.andThen(this.#open(), ready);
	}

	#writeTable(tb: string): { readonly tb: string } | undefined {
		if (this.db.tables && !Object.hasOwn(this.db.tables, tb))
			throw new OrmError("Unregistered store table");
		return this.db.tables?.[tb];
	}

	/** A reloaded entry is untrusted. A missing id must never select the whole table. */
	#writeQuery(op: OutboxOp): { execute(): Promise<readonly unknown[]> } {
		const db: Orm = this.db;
		const schema = this.#writeTable(op.table);
		const id = recordFor(schema ?? { tb: op.table }, op.id);
		if (op.kind === "delete") return db.delete(id);
		const data = op.data;
		checkFields(schema, op.kind, data);
		if (op.kind === "update") return db.update(id).merge(data);
		if (op.kind !== "create") throw new OrmError("Invalid stored write kind");
		// Keep the assigned key and UPSERT semantics. The fresh builder takes the
		// generated CREATE input once, without passing it through UPDATE's CONTENT codec.
		const query = db.upsert(id);
		const descriptor = descriptorOf(schema);
		if (!descriptor) return query.content(data);
		const encoded = inputFor(this.db.tables, op.table, "create", data);
		checkFields(schema, "create", encoded);
		// CONTENT removes an omitted default on an existing record. Preserve it
		// while still letting the database supply it on first insert.
		const omittedDefault = Object.entries(descriptor.presence).some(
			([key, field]) =>
				field.create === "optional" &&
				field.content === "required" &&
				!Object.hasOwn(encoded, key),
		);
		if (omittedDefault) applyMerge(query, encoded);
		else applyContent(query, encoded);
		query[storeCreate] = true;
		return query;
	}

	#send(op: OutboxOp): Effect.Effect<unknown, unknown> {
		const built = Effect.try({
			try: () => {
				const query = this.#writeQuery(op);
				storeWrites.add(query);
				return query;
			},
			catch: (error) =>
				error instanceof OrmError
					? error
					: new OrmError("Invalid stored write", { cause: error }),
		});
		return Effect.flatMap(built, (query) =>
			Effect.tryPromise({
				try: () => query.execute(),
				catch: (error) => error,
			}),
		).pipe(
			Effect.flatMap(([row]) =>
				op.kind === "delete"
					? Effect.void
					: row === undefined
						? Effect.fail(
								new OrmError(
									`${op.table}:${String(op.id)} does not exist, so it cannot be updated`,
								),
							)
						: Effect.succeed(row),
			),
		);
	}

	/** Record the result of an accepted write in every running query of its table. */
	#acknowledge(op: OutboxOp, row: unknown): void {
		const key = writeKey(op);
		for (const query of this.#stores.keys()) {
			if (query.table === op.table) query.acknowledge({ key, row });
		}
	}

	/**
	 * Make writes to a table. Each applies to every query of the table at once,
	 * and is sent to the database in order.
	 *
	 * ```ts
	 * const tasks = store.table("task");
	 * const { id, committed } = tasks.create({ title: "Write docs", done: false });
	 * tasks.update(id, { done: true });
	 * await committed;
	 * ```
	 *
	 * Generated writes run separately, in order. Handwritten tables fold pending
	 * updates by top-level field, with the last write to each field winning.
	 */
	table<Tb extends keyof O["tables"] & string>(tb: Tb): TableWriter<O, Tb> {
		return new TableWriter(tb, this.#outbox, this.#writeTable(tb));
	}

	/**
	 * Every record of a table, kept current from the table's live notifications.
	 */
	query<Tb extends keyof O["tables"] & string>(
		tb: Tb,
		build?: undefined,
		options?: QueryOptions<RowOf<O, Tb>>,
	): QueryStore<RowOf<O, Tb>>;

	/**
	 * The result of a query built from `SELECT FROM <table>`: filtered, ordered,
	 * limited, projected or with `FETCH`. Any change to the table runs it again,
	 * because a live query cannot say when a record stops matching a filter.
	 */
	query<Tb extends keyof O["tables"] & string, Q extends PromiseLike<unknown>>(
		tb: Tb,
		build: (q: SelectQuery<O, WorkableContext<O>, Tb>) => Q,
	): QueryStore<Row<Q>>;

	query(
		tb: string,
		build?: (q: never) => unknown,
		options: QueryOptions<never> = {},
		// biome-ignore lint/suspicious/noExplicitAny: the overloads give the row type
	): QueryStore<any> {
		const db = this.db as Orm;
		const select = (db.select as (tb: string) => unknown)(tb);
		const query = (build ? build(select as never) : select) as {
			execute(): PromiseLike<unknown>;
			signal?(signal: AbortSignal): { execute(): PromiseLike<unknown> };
			prepare(): { query: string; bindings: unknown };
			entry?: unknown;
			readonly storeProjection?: ReadonlyMap<string, string>;
			readonly storeRow?: "whole" | "fetched" | "projected";
		};
		// A query whose rows are model instances shows its waiting writes as
		// instances too, each built by the model and bound to this ORM. A
		// model's hydrate() must take a partial row: a waiting create lacks what
		// the database would fill in.
		const rowSchema = query.entry;
		const hydrate = (row: Record<string, unknown>) => {
			if (!(rowSchema instanceof ModelType)) return row;
			const model = hydrateModelRow(
				rowSchema.model,
				rowSchema.tb,
				rowSchema.usesModelBase,
				row,
			);
			bindModelContexts(model, rowSchema, db);
			return model;
		};
		const materializer: OverlayMaterializer<unknown> | undefined =
			rowSchema instanceof ModelType
				? {
						create: (row) => hydrate(row),
						update: (row, data) => {
							if (!(row instanceof rowSchema.model)) return undefined;
							const record = Object.fromEntries(
								Object.entries(row).filter(
									([, value]) => typeof value !== "function",
								),
							);
							return hydrate({
								...mergeFields(record, data),
								id: (row as { id: unknown }).id,
							});
						},
					}
				: undefined;
		// A query that is a plain filter can be checked against records on the
		// client, which lets a local write enter or leave the result at once.
		const filter = build
			? (
					query as { clientFilter?: () => ClientFilter | undefined }
				).clientFilter?.()
			: undefined;
		const refetch = build !== undefined || query.storeRow === "fetched";
		const prepared = query.prepare();
		const comparator = options.sort;
		if (comparator && !this.#sortIds.has(comparator))
			this.#sortIds.set(comparator, ++this.#sortId);
		const sort = comparator ? this.#sortIds.get(comparator) : 0;
		const key = `${sort}\u0000${refetch ? "refetch" : "direct"}\u0000${keyOf(prepared.query, prepared.bindings)}`;

		const existing = this.#cache.get(key)?.deref();
		if (existing) return existing;

		let stop = () => {};
		const sources: QueryStoreSources<unknown> = {
			fetch: this.#gated(
				Effect.map(
					Effect.tryPromise({
						try: (signal) => (query.signal?.(signal) ?? query).execute(),
						catch: (error) => error,
					}),
					(result) =>
						Array.isArray(result) ? result : result == null ? [] : [result],
				),
			),
			live: (handler, observe) =>
				this.#gated(
					Effect.tryPromise({
						try: () =>
							this.#watch(() =>
								(
									db.live as (tb: string) => {
										subscribe(
											h: (m: LiveMessage<unknown>) => void,
											observe: (signal: LiveSignal) => void,
										): Promise<() => void>;
									}
								)(tb).subscribe(handler, observe),
							),
						catch: (error) => error,
					}),
				),
		};
		const store = new QueryStore<unknown>(
			{
				table: tb,
				mode: refetch ? "refetch" : "direct",
				storeRow: query.storeRow,
				projection: query.storeProjection,
				managedRestart: this.#managedRestart,
				active: () =>
					!this.#disposed &&
					(!this.#scope || this.#scope.current() === this.#scope.key),
				overlay: {
					apply: (rows, direct) => {
						const ops = this.#outbox.forTable(tb);
						if (direct)
							return applyOverlayWithMaterializer(
								rows,
								ops,
								recordKey,
								true,
								undefined,
								materializer,
							);
						if (!filter)
							return applyOverlayWithMaterializer(
								rows,
								ops,
								recordKey,
								false,
								undefined,
								materializer,
							);
						return applyOverlayWithMaterializer(
							rows,
							ops,
							recordKey,
							(row) =>
								!filter.ordered &&
								matchesWhere(filter.where, row, { partial: true }) === true,
							(row) => matchesWhere(filter.where, row) !== false,
							materializer,
						);
					},
					pendingKeys: () => this.#outbox.forTable(tb).map(writeKey),
					subscribe: this.#outbox.subscribe,
				},
				membership: filter
					? (row) => matchesWhere(filter.where, row)
					: undefined,
				insertable: filter ? !filter.ordered : false,
				// A row with no key is the record of no write.
				keyOf: (row) => recordKey(row) ?? "",
				keyOfId: recordKeyOf,
				sort: options.sort as ((a: unknown, b: unknown) => number) | undefined,
				onConnection:
					this.#connection && ((listener) => this.#listen(listener)),
				onStart: () => {
					this.#stores.set(store, stop);
				},
				onDispose: () => {
					this.#stores.delete(store);
				},
				registerStop: (stopQuery) => {
					stop = stopQuery;
				},
				idleMs: this.#idleMs,
				debounceMs: this.#debounceMs,
			},
			sources,
		);
		this.#cache.set(key, new WeakRef(store));
		this.#forget.register(store, key);
		return store;
	}

	#listen(listener: (signal: ConnectionSignal) => void): () => void {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}
}

type Schema<
	O extends Orm,
	Tb extends keyof O["tables"] & string,
> = O["tables"][Tb]["schema"];
type RowOf<
	O extends Orm,
	Tb extends keyof O["tables"] & string,
> = O["tables"][Tb] extends HasDescriptor
	? O["tables"][Tb]["type"]
	: Schema<O, Tb>["infer"];

type WriterId<S> = KeyOf<S> | IdOf<S>;

const newId = (): string => globalThis.crypto.randomUUID().replaceAll("-", "");

function checkFields(
	schema: { readonly tb: string } | undefined,
	kind: "create" | "update",
	data: unknown,
): asserts data is Record<string, unknown> {
	if (!data || typeof data !== "object" || Array.isArray(data))
		throw new OrmError("Invalid store write data");
	if (
		Object.hasOwn(data, "id") ||
		Object.keys(data).some((key) => key.startsWith("id."))
	)
		throw new OrmError("A store write takes its id separately");
	if (schema)
		checkWrite(
			{ [schema.tb]: schema },
			schema.tb,
			{ _content: data },
			kind === "create" ? "create" : "merge",
		);
}

/** Validate decoded inputs before they become visible. Persist them in their original form. */
function checkInput(
	schema: unknown,
	kind: "create" | "update",
	data: unknown,
): void {
	const descriptor = descriptorOf(schema);
	if (!descriptor) return;
	const operation = kind === "create" ? "create" : "merge";
	const codec = descriptor[operation];
	if (
		!codec ||
		Exit.isFailure(
			SchemaParser.decodeUnknownExit(EffectSchema.toType(codec), {
				onExcessProperty: "error",
			})(data),
		)
	)
		throw new OrmError(`Invalid generated ${operation} input`);
}

/** Writes to one table, made through {@link Store.table}. */
export class TableWriter<O extends Orm, Tb extends keyof O["tables"] & string> {
	constructor(
		private readonly tb: Tb,
		private readonly outbox: Outbox,
		private readonly schema?: { readonly tb: string },
	) {}

	#write(
		kind: OutboxOp["kind"],
		input: unknown,
		data?: Record<string, unknown>,
	) {
		const id = recordFor(this.schema ?? { tb: this.tb }, input);
		if (kind !== "delete") {
			checkFields(this.schema, kind, data);
			checkInput(this.schema, kind, data);
		}
		const committed = this.outbox.enqueue({
			table: this.tb,
			id: id.id,
			kind,
			data,
		}) as Promise<RowOf<O, Tb> | undefined>;
		return { id, committed } as Write<Tb, RowOf<O, Tb>>;
	}

	/**
	 * For a table that accepts string keys the store can generate an id before
	 * the database sees it. Other key types require an explicit id.
	 */
	create(
		data: OperationInput<
			O["tables"][Tb],
			"create",
			CreateInput<Schema<O, Tb>, "accept">
		> &
			WritableKeys<O["tables"][Tb], "create">,
		...args: string extends KeyOf<O["tables"][Tb]>
			? [options?: { id?: KeyOf<O["tables"][Tb]> }]
			: [options: { id: KeyOf<O["tables"][Tb]> }]
	): Write<Tb, RowOf<O, Tb>> {
		return this.#write(
			"create",
			args[0]?.id === undefined ? newId() : args[0].id,
			data as Record<string, unknown>,
		);
	}

	/** Change fields of a record. Other fields are left as they are. */
	update(
		id: WriterId<O["tables"][Tb]>,
		data: OperationInput<
			O["tables"][Tb],
			"merge",
			Partial<Omit<RowOf<O, Tb>, KeyNamesOf<O["tables"][Tb]> | "id">>
		> &
			WritableKeys<O["tables"][Tb]>,
	): Write<Tb, RowOf<O, Tb>> {
		return this.#write("update", id, data as Record<string, unknown>);
	}

	/** Delete a record. Deleting one that does not exist is not an error. */
	delete(id: WriterId<O["tables"][Tb]>): Write<Tb, RowOf<O, Tb>> {
		return this.#write("delete", id);
	}
}

/**
 * Create a {@link Store} over an ORM.
 *
 * The bound is `Orm<any>`, which any ORM meets at once: checking an ORM of
 * given tables against `Orm` itself relates their tables to `AnyTable[]`, which
 * TypeScript 7 reports as infinitely circular (TS5114).
 */
// biome-ignore lint/suspicious/noExplicitAny: an ORM of any tables
export function createStore<O extends Orm<any>>(
	db: O,
	options?: StoreOptions,
): Store<O> {
	return new Store(db, options);
}

export type { StoreSnapshot };
