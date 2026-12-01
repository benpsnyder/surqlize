import { Effect, Stream, Scope } from 'effect';
import { TransactionBody, TransactionHandle, CallFailure, SurrealDecodeError, Surreal, Queryable, TransactionOptions, TransactionFailure, Transaction, Capability, LiveEvent, SurrealLiveClosedError } from 'surrealdb';
import { Q as Query, V as ValidationError, k as OrmError, L as LiveQuery, l as AnyTable, O as Orm, M as ModelRegistry, m as MappedTables, n as BatchResult, o as SchemaMap, p as SchemaMapTables } from '../classes-C3ILfHC2.cjs';
import { b as StoreOptions, S as Store, Q as QueryStore, a as StoreSnapshot } from '../store-DV3BQ0A8.cjs';
import 'surrealdb/promise';

/** Any query Surqlize builds, whatever its ORM and type. */
type AnyQuery = Query<any, any>;
/**
 * An {@link OrmError} that is of no more particular kind: its `_tag` is
 * `"OrmError"`. Typed apart from its subclasses, so that a union of it and a
 * `ValidationError` keeps both, and `Effect.catchTag` tells them apart.
 */
type PlainOrmError = OrmError & {
    readonly _tag: "OrmError";
};
/**
 * Surqlize's own failures, tagged: `ValidationError` when the data a query
 * writes does not fit its table and validation is on, and `OrmError` when a
 * query cannot be built or run as asked.
 */
type OrmFailure = ValidationError | PlainOrmError;
/**
 * The bound of a transaction's region in the SDK: a body's need for its own
 * transaction is `Transaction` of it, which `withTransaction` meets. The SDK
 * does not export it; its `TransactionBody` names it.
 */
type TransactionRegion = TransactionBody<never, never, never> extends (tx: TransactionHandle<infer Region>) => unknown ? Region : never;

/**
 * `surqlize/effect`: Surqlize on the Effect API of the `surrealdb` SDK.
 *
 * The builders are Surqlize's own, the same as the Promise API's: `db.select`,
 * `db.create`, `db.live` and the others build the same queries, rendered and
 * decoded by the same code. What differs is how a query is sent. Here it is an
 * `Effect` that needs the SDK's `Surreal` service, provided by one of its
 * layers, and fails with the SDK's tagged errors and Surqlize's own. A live
 * query is a `Stream`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { Surreal } from "surrealdb";
 * import { orm } from "surqlize/effect";
 *
 * const db = orm(user);
 * const program = Effect.gen(function* () {
 *   return yield* db.execute(db.select("user").where(($) => $.age.gte(18)));
 * });
 * Effect.runPromise(program.pipe(Effect.provide(Surreal.layerWebSocket(url))));
 * ```
 *
 * @module
 */

/** Any live query Surqlize builds, whatever its ORM, table and type. */
type AnyLiveQuery = LiveQuery<any, any, any, any, any>;
/**
 * The type of the values of a live query's events: what it decodes a value to.
 * Read from `decodeValue` rather than inferred from `LiveQuery`'s parameters,
 * since inferring its ORM checks that ORM against `Orm` itself, which
 * TypeScript 7 reports as infinitely circular (TS5114).
 */
type LiveValue<Q extends AnyLiveQuery> = ReturnType<Q["decodeValue"]>;
/**
 * What a query, a batch or a query of a transaction fails with: the SDK's
 * failures of a call, its `SurrealDecodeError` when an answer does not fit the
 * query's type, and Surqlize's own.
 */
type QueryFailure = CallFailure | SurrealDecodeError | OrmFailure;
/**
 * What a live query's stream fails with: those of a query, and the SDK's
 * `SurrealLiveClosedError` when the server ends the live query or the
 * connection is lost.
 */
type LiveFailure = QueryFailure | SurrealLiveClosedError;
/**
 * The ORM of `surqlize/effect`. Its builders are the Promise API's
 * ({@link Orm}); its queries, batches and transactions are `Effect`s that need
 * the SDK's `Surreal` service, and its live queries are `Stream`s.
 *
 * Use the {@link orm} factory of `surqlize/effect` to create one.
 */
declare class EffectOrm<T extends AnyTable[] = AnyTable[]> {
    /** The builders' ORM, shared with the Promise API. Its queries are not awaited. */
    readonly builders: Orm<T>;
    /** Build a `SELECT`. See {@link Orm.select}. */
    readonly select: Orm<T>["select"];
    /** Build a `LIVE SELECT`, to run with {@link EffectOrm.live}'s stream. See {@link Orm.live}. */
    readonly live: Orm<T>["live"];
    /** Build a `CREATE`. See {@link Orm.create}. */
    readonly create: Orm<T>["create"];
    /** Build an `INSERT`. See {@link Orm.insert}. */
    readonly insert: Orm<T>["insert"];
    /** Build an `UPDATE`. See {@link Orm.update}. */
    readonly update: Orm<T>["update"];
    /** Build an `UPSERT`. See {@link Orm.upsert}. */
    readonly upsert: Orm<T>["upsert"];
    /** Build a `DELETE`. See {@link Orm.delete}. */
    readonly delete: Orm<T>["delete"];
    /** Build a `RELATE`. See {@link Orm.relate}. */
    readonly relate: Orm<T>["relate"];
    /** Wrap a value as an expression. See {@link Orm.value}. */
    readonly value: Orm<T>["value"];
    /**
     * The class bound to a table, its static queries built on this ORM's
     * builders. See {@link Orm.model}. Its queries, and those of the records it
     * reads, run with {@link EffectOrm.execute}.
     */
    readonly model: ModelRegistry<T>["model"];
    constructor(builders: Orm<T>);
    /** The registered tables, by name. */
    get tables(): MappedTables<T>;
    /**
     * A view of this ORM whose queries check the data they write against the
     * table schema, and fail with a `ValidationError` instead of sending it.
     * See {@link Orm.validated}.
     */
    validated(enabled?: boolean): EffectOrm<T>;
    /**
     * Run a query: its answer decoded by the query's type. It runs on the
     * client's own session, or on `on`: a transaction's handle, as
     * {@link EffectOrm.transaction} gives it, or another session.
     *
     * @example
     * ```ts
     * const adults = yield* db.execute(db.select("user").where(($) => $.age.gte(18)));
     * ```
     */
    execute<Q extends AnyQuery>(query: Q): Effect.Effect<Q["type"], QueryFailure, Surreal>;
    execute<Q extends AnyQuery, R>(query: Q, on: Queryable<R>): Effect.Effect<Q["type"], QueryFailure, R>;
    /**
     * Run several queries as one request, wrapped in `BEGIN` and `COMMIT`: the
     * answer of each, decoded by its type. Works over HTTP.
     */
    batch<Q extends AnyQuery[]>(...queries: Q): Effect.Effect<BatchResult<Q>, QueryFailure, Surreal>;
    /**
     * Run `body` in an interactive transaction: it commits when the body
     * succeeds and is cancelled when it fails. The body is given the SDK's
     * handle of the transaction, and runs queries on it with
     * `db.execute(query, tx)`: each of them needs the transaction, so none can
     * be run outside it. It needs interactive transactions of the client's
     * transport, which a WebSocket client has and an HTTP one does not.
     *
     * @example
     * ```ts
     * yield* db.transaction((tx) => db.execute(db.create("user").content(ada), tx));
     * ```
     */
    transaction<A, E, R>(body: TransactionBody<A, E, R>, options?: TransactionOptions): Effect.Effect<A, E | TransactionFailure, Exclude<R, Transaction<TransactionRegion>> | Capability.Transactions | Surreal>;
    /**
     * The events of a live query, as a `Stream`. Running the stream registers
     * the query; ending it, or interrupting it, kills it. Each event's value is
     * decoded by the query's type. It needs live queries of the client's
     * transport, which a WebSocket client has and an HTTP one does not.
     *
     * @example
     * ```ts
     * yield* db.changes(db.live("user")).pipe(Stream.take(1), Stream.runCollect);
     * ```
     */
    changes<Q extends AnyLiveQuery>(query: Q): Stream.Stream<LiveEvent<LiveValue<Q>>, LiveFailure, Surreal | Capability.Live>;
}
/**
 * The changes of a store's query, as a `Stream`: its snapshot now, then each
 * new one. Running the stream subscribes to the query, which starts it;
 * ending or interrupting the stream unsubscribes, and the query stops once
 * nothing else holds it. The store is the Promise API's: its query comes from
 * a store that `createStore` made over an `orm()` of `surqlize`.
 *
 * @example
 * ```ts
 * const users = createStore(db).query("user");
 * yield* storeChanges(users).pipe(
 *   Stream.filter((snapshot) => snapshot.status === "success"),
 *   Stream.take(1),
 *   Stream.runCollect,
 * );
 * ```
 */
declare const storeChanges: <T>(query: QueryStore<T>) => Stream.Stream<StoreSnapshot<T>>;
/** What a store needs of the client: live queries, and interactive transactions for its writes. */
type StoreCapability = Capability.Live | Capability.Transactions;
/**
 * A reactive store over the ORM's tables, on the client the program was
 * provided: the same `Surreal` service, and so the same connection. The store
 * is the Promise API's, so it runs on the SDK's Promise facade made over that
 * service; leaving the scope disposes the store and lets go of the facade.
 * Give its queries to {@link storeChanges} to read them as `Stream`s.
 *
 * @example
 * ```ts
 * const users = yield* makeStore(db).pipe(Effect.map((store) => store.query("user")));
 * ```
 */
declare const makeStore: <T extends AnyTable[]>(db: EffectOrm<T>, options?: StoreOptions) => Effect.Effect<Store<Orm<T>>, never, Surreal | StoreCapability | Scope.Scope>;
/**
 * Create the ORM of `surqlize/effect` over a set of table and edge schemas.
 * It holds no connection: each of its `Effect`s needs the SDK's `Surreal`
 * service, which a layer of the SDK provides.
 *
 * @example
 * ```ts
 * const db = orm(user, post);
 * const program = db.execute(db.select("user"));
 * program.pipe(Effect.provide(Surreal.layerWebSocket("ws://127.0.0.1:8000")));
 * ```
 */
declare function orm<T extends AnyTable[]>(...tables: T): EffectOrm<T>;
declare function orm<S extends SchemaMap>(schema: S): EffectOrm<SchemaMapTables<S>>;

export { type AnyLiveQuery, type AnyQuery, EffectOrm, type LiveFailure, type LiveValue, OrmError, type OrmFailure, type PlainOrmError, type QueryFailure, type StoreCapability, type TransactionRegion, ValidationError, makeStore, orm, storeChanges };
