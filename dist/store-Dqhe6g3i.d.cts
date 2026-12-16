import { RecordId } from 'surrealdb';
import { I as LiveMessage, J as LiveSignal, O as Orm, K as OperationInput, Q as CreateInput, W as WritableKeys, X as KeyOf, Y as HasDescriptor, Z as IdOf, _ as KeyNamesOf, $ as SelectQuery, a0 as WorkableContext } from './batch-qxq-srjo.cjs';
import { Effect, Stream } from 'effect';

type Tail = {
    seq: number;
    expected: string;
    replacement: string;
};
/** Where pending writes are kept, so that they survive a reload. */
interface OutboxStorage {
    /**
     * Allow consecutive waiting edits to share an atomic tail replacement.
     * Opt in only when the replacement is committed as a unit, a rejected
     * transaction leaves the prior row intact, and no individual edit needs
     * a separate validation or commit hook. Other stores save one edit at a time.
     */
    readonly groupPendingEdits?: boolean;
    /** Every stored write, in any order. */
    load(): Promise<ReadonlyArray<{
        seq: number;
        payload: string;
    }>>;
    /** Allocate a position after all existing rows and write it atomically. */
    append?(payload: string): Promise<number>;
    /** Replace an unchanged final row, or append payload after the current
     * tail, in one transaction. A reused position alone is not a match. */
    appendOrReplace?(payload: string, tail: Tail): Promise<{
        seq: number;
        replaced: boolean;
    }>;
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
    compareAndSwap?(seq: number, expected: string | undefined, next: string | undefined): Promise<boolean>;
}
/** Pending writes kept in memory only: lost with the page, but works everywhere. */
declare function memoryStorage(): OutboxStorage;
/**
 * Pending writes kept in IndexedDB, so they are still there after a reload and
 * are sent when the store next starts. Needs a browser (or a runtime with an
 * `indexedDB` global).
 */
declare function indexedDbStorage(name?: string): OutboxStorage;

/** An opaque, stable partition for the server, namespace, database and owner.
 * Never use a password, token or other credential as the key. */
type OutboxScope = {
    readonly key: string;
    readonly current: () => string | undefined;
    /** Adopt unscoped writes only after verifying the original owner. */
    readonly legacy?: "review";
};
type OutboxIssue = {
    readonly operationId: string;
    readonly revision: string;
    readonly operation: OutboxOp;
    readonly reason: "legacy" | "outcome-unknown" | "invalid-result" | "cleanup";
};
/** Decide only after independently checking the effect of this exact write.
 * A missing response or a missing row alone cannot establish non-delivery. */
type OutboxResolution = {
    readonly decision: "applied";
    readonly row: unknown;
} | {
    readonly decision: "not-applied";
} | {
    readonly decision: "discard";
};

/** One write waiting to be sent. */
type OutboxOp = {
    table: string;
    /** The id part of the record id, such as `"a1"` in `task:a1`. */
    id: unknown;
    kind: "create" | "update" | "delete";
    /** The fields to write; none for a delete. */
    data?: Record<string, unknown>;
};
/** What {@link Outbox} needs from the store that owns it. */
type OutboxDeps = {
    storage: OutboxStorage;
    outboxScope: OutboxScope;
    /** A generated merge can remove fields or patch a nested object that CREATE requires. */
    canFold?(table: string): boolean;
    /**
     * Send a write to the database: the stored record, if there is one. An
     * Effect, or a Promise that resolves to it.
     */
    send(op: OutboxOp): Effect.Effect<unknown, unknown> | PromiseLike<unknown>;
    /** Called with the result of a write the database accepted, before it leaves the outbox. */
    acknowledge(op: OutboxOp, row: unknown): void;
    /** Re-validate a raw database readback and bind the resulting model. */
    readback?(op: OutboxOp, row: unknown): unknown;
    /** Whether an error means the write was refused, so that retrying cannot help. */
    isPermanent(error: unknown): boolean;
    /** Whether the connection is up. Without a signal, assumed to be. */
    isOnline(): boolean;
    /** Called once a write has been queued and stored, before it is sent. */
    onWrite?(): void;
    /** The first and the longest wait before sending again after a failed attempt. */
    retry: {
        minMs: number;
        maxMs: number;
    };
};
/** Writes are persisted before dispatch. Uncertain outcomes block the same
 * record until reconciliation, even after a restart. */
declare class Outbox {
    #private;
    private readonly deps;
    readonly ready: Promise<void>;
    constructor(deps: OutboxDeps);
    getSnapshot: () => readonly OutboxOp[];
    get changes(): Stream.Stream<readonly OutboxOp[]>;
    subscribe: (listener: () => void) => (() => void);
    forTable(table: string): OutboxOp[];
    /** A snapshot for independent readback. The revision is a one-use decision. */
    unresolved: () => readonly OutboxIssue[];
    /** Resolve only the observed revision. Applications must establish non-delivery
     * independently before choosing to send an operation again. */
    resolve: (issue: OutboxIssue, result: OutboxResolution) => Promise<void>;
    enqueue(op: OutboxOp): Promise<unknown>;
    enqueueEffect(op: OutboxOp): Effect.Effect<unknown, unknown>;
    /** Refresh shared storage and drain eligible writes. */
    flush: () => Promise<void>;
    get flushEffect(): Effect.Effect<void>;
    dispose(): void;
}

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
type StoreSnapshot<T> = {
    readonly status: "loading";
} | {
    readonly status: "success";
    readonly data: readonly T[];
    readonly stale: boolean;
    readonly reason?: "disconnected" | "gap" | "refresh";
    readonly error?: unknown;
} | {
    readonly status: "error";
    readonly error: unknown;
    readonly reason?: LiveSignal["reason"] | "killed";
    readonly stale?: true;
    readonly data?: readonly T[];
};
/** How a store learns what changed: apply each notification, or ask again. */
type StoreMode = "direct" | "refetch";
/** The connection events a store reacts to. */
type ConnectionSignal = "connected" | "disconnected";
type QueryStoreDeps<T> = {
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
    live(handler: (message: LiveMessage<T>) => void, observe: (signal: LiveSignal) => void): Promise<() => void>;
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
type QueryStoreSources<T> = {
    /** Run the query: its rows. */
    readonly fetch: Effect.Effect<T[], unknown>;
    /** Subscribe to every change of the table: a function that stops. */
    live(handler: (message: LiveMessage<T>) => void, observe: (signal: LiveSignal) => void): Effect.Effect<() => void, unknown>;
};
/** What a {@link QueryStore} is given beside how it reads and watches its query. */
type QueryStoreSettings<T> = Omit<QueryStoreDeps<T>, "fetch" | "live">;
/**
 * A live view of a query, shaped for `useSyncExternalStore`: `subscribe` and
 * `getSnapshot`. Created through {@link Store.query}, which shares one store
 * between everything that asks for the same query.
 *
 * It starts with its first subscriber and stops shortly after the last one
 * leaves, so a component that unmounts and mounts again straight away (React
 * StrictMode does this) does not tear down and set up the live query.
 */
declare class QueryStore<T> {
    #private;
    /** A store over `deps`, whose `fetch` and `live` are Promises. */
    constructor(deps: QueryStoreDeps<T>);
    /** A store whose query is read and watched by the Effects of `sources`. */
    constructor(deps: QueryStoreSettings<T>, sources: QueryStoreSources<T>);
    /** The table this query reads. */
    get table(): string | undefined;
    /** Subscribe to changes of the snapshot. Returns a function that unsubscribes. */
    subscribe: (listener: () => void) => (() => void);
    /** The current snapshot. The same object is returned until something changes. */
    getSnapshot: () => StoreSnapshot<T>;
    /**
     * The snapshots, as a `Stream`: the current one, then each new one. Running
     * it subscribes, which starts the query; ending it unsubscribes, and the
     * query stops once nothing else holds it.
     */
    readonly changes: Stream.Stream<StoreSnapshot<T>>;
    /**
     * Run the query again now and replace the result with what it returns. A
     * query that failed to start has no live subscription yet, so it is started
     * again instead.
     */
    refetch(): Promise<void>;
    /** {@link refetch}, as an Effect. */
    get refetchEffect(): Effect.Effect<void>;
    /**
     * Keep the accepted record unless a live change overlapped the write.
     * Removing the pending write then publishes the new view.
     *
     * The result is a whole table row. A `refetch` query that is not a plain
     * filter may select or compute other columns, so a row it holds keeps its
     * keys: the result updates the keys the row has and adds none.
     */
    acknowledge(change: {
        key: string;
        row?: unknown;
    }): void;
}

/** A shared or persistent queue always requires an explicit owner.
 * A private memory queue uses a fresh key unless one is supplied. */
type StoreOptions = ({
    storage: OutboxStorage;
    outboxScope: OutboxScope;
} | {
    storage?: undefined;
    outboxScope?: OutboxScope;
}) & {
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
    retry?: {
        minMs?: number;
        maxMs?: number;
    };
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
type Write<Tb extends string, Row> = {
    /** The id of the record, known straight away, including for a create that was given none. */
    id: Row extends {
        id: infer I extends RecordId<Tb>;
    } ? I : RecordId<Tb>;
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
type ConnectionEvents = {
    subscribe(event: "connected" | "reconnecting" | "disconnected", listener: () => void): () => void;
};
type QueryOptions<T> = {
    /** Order the rows of an unfiltered query. Filtered queries order themselves with `.orderBy()`. */
    sort?: (a: T, b: T) => number;
};
type Row<Q> = Awaited<Q> extends readonly (infer R)[] ? R : Awaited<Q>;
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
declare class Store<O extends Orm> {
    #private;
    readonly db: O;
    /**
     * Writes that have not been accepted by the database yet, oldest first. The
     * same array is returned until it changes.
     */
    readonly pending: Pick<Outbox, "subscribe" | "getSnapshot" | "unresolved" | "resolve" | "flush">;
    /** Resolves once the writes of an earlier session have been loaded from storage. */
    readonly ready: Promise<void>;
    constructor(db: O, options?: StoreOptions);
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
    dispose(): void;
    /** Dispose immediately and wait for every outstanding live registration to close. */
    close(): Promise<void>;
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
    table<Tb extends keyof O["tables"] & string>(tb: Tb): TableWriter<O, Tb>;
    /**
     * Every record of a table, kept current from the table's live notifications.
     */
    query<Tb extends keyof O["tables"] & string>(tb: Tb, build?: undefined, options?: QueryOptions<RowOf<O, Tb>>): QueryStore<RowOf<O, Tb>>;
    /**
     * The result of a query built from `SELECT FROM <table>`: filtered, ordered,
     * limited, projected or with `FETCH`. Any change to the table runs it again,
     * because a live query cannot say when a record stops matching a filter.
     */
    query<Tb extends keyof O["tables"] & string, Q extends PromiseLike<unknown>>(tb: Tb, build: (q: SelectQuery<O, WorkableContext<O>, Tb>) => Q): QueryStore<Row<Q>>;
}
type Schema<O extends Orm, Tb extends keyof O["tables"] & string> = O["tables"][Tb]["schema"];
type RowOf<O extends Orm, Tb extends keyof O["tables"] & string> = O["tables"][Tb] extends HasDescriptor ? O["tables"][Tb]["type"] : Schema<O, Tb>["infer"];
type WriterId<S> = KeyOf<S> | IdOf<S>;
/** Writes to one table, made through {@link Store.table}. */
declare class TableWriter<O extends Orm, Tb extends keyof O["tables"] & string> {
    #private;
    private readonly tb;
    private readonly outbox;
    private readonly schema?;
    constructor(tb: Tb, outbox: Outbox, schema?: {
        readonly tb: string;
    } | undefined);
    /**
     * For a table that accepts string keys the store can generate an id before
     * the database sees it. Other key types require an explicit id.
     */
    create(data: OperationInput<O["tables"][Tb], "create", CreateInput<Schema<O, Tb>, "accept">> & WritableKeys<O["tables"][Tb], "create">, ...args: string extends KeyOf<O["tables"][Tb]> ? [options?: {
        id?: KeyOf<O["tables"][Tb]>;
    }] : [options: {
        id: KeyOf<O["tables"][Tb]>;
    }]): Write<Tb, RowOf<O, Tb>>;
    /** Change fields of a record. Other fields are left as they are. */
    update(id: WriterId<O["tables"][Tb]>, data: OperationInput<O["tables"][Tb], "merge", Partial<Omit<RowOf<O, Tb>, KeyNamesOf<O["tables"][Tb]> | "id">>> & WritableKeys<O["tables"][Tb]>): Write<Tb, RowOf<O, Tb>>;
    /** Delete a record. Deleting one that does not exist is not an error. */
    delete(id: WriterId<O["tables"][Tb]>): Write<Tb, RowOf<O, Tb>>;
}
/**
 * Create a {@link Store} over an ORM.
 *
 * The bound is `Orm<any>`, which any ORM meets at once: checking an ORM of
 * given tables against `Orm` itself relates their tables to `AnyTable[]`, which
 * TypeScript 7 reports as infinitely circular (TS5114).
 */
declare function createStore<O extends Orm<any>>(db: O, options?: StoreOptions): Store<O>;

export { QueryStore as Q, TableWriter as T, Store as a, createStore as m, indexedDbStorage as n, memoryStorage as o };
export type { ConnectionEvents as C, OutboxOp as O, StoreOptions as S, Write as W, StoreSnapshot as b, ConnectionSignal as c, OutboxIssue as d, OutboxResolution as e, OutboxScope as f, OutboxStorage as g, QueryOptions as h, QueryStoreDeps as i, QueryStoreSettings as j, QueryStoreSources as k, StoreMode as l };
