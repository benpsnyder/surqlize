import {
  createStore
} from "../chunk-GVYNILS4.js";
import {
  Orm,
  build,
  executeBatch,
  executeQuery,
  executeTransaction,
  modelAttempts,
  onSurreal,
  ormOver,
  queryOn,
  registerLive,
  scopedTransaction
} from "../chunk-OYE6Y5Y5.js";
import {
  OrmError,
  ValidationError
} from "../chunk-5Z7QED6O.js";
import "../chunk-MLKGABMK.js";

// src/effect/index.ts
import { Effect, Layer, Stream } from "effect";
import {
  BoundQuery
} from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
var detached = (() => {
  const refuse = (call) => () => {
    throw new OrmError(
      `A query of surqlize/effect is not awaited: run it with db.execute(query), or a live query with db.changes(query) (it called ${call}).`
    );
  };
  return {
    query: refuse("query"),
    run: refuse("run"),
    execute: refuse("execute"),
    api: refuse("api"),
    live: refuse("live"),
    liveOf: refuse("liveOf"),
    transaction: refuse("transaction"),
    withTransaction: refuse("withTransaction"),
    runEffect: refuse("runEffect")
  };
})();
var EffectOrm = class _EffectOrm {
  /** The builders' ORM, shared with the Promise API. Its queries are not awaited. */
  builders;
  /** Build a `SELECT`. See {@link Orm.select}. */
  select;
  /** Build a `LIVE SELECT`, to run with {@link EffectOrm.live}'s stream. See {@link Orm.live}. */
  live;
  /** Build a `CREATE`. See {@link Orm.create}. */
  create;
  /** Build an `INSERT`. See {@link Orm.insert}. */
  insert;
  /** Build an `UPDATE`. See {@link Orm.update}. */
  update;
  /** Build an `UPSERT`. See {@link Orm.upsert}. */
  upsert;
  /** Build a `DELETE`. See {@link Orm.delete}. */
  delete;
  /** Build a `RELATE`. See {@link Orm.relate}. */
  relate;
  /** Wrap a value as an expression. See {@link Orm.value}. */
  value;
  /**
   * The class bound to a table, its static queries built on this ORM's
   * builders. See {@link Orm.model}. Its queries, and those of the records it
   * reads, run with {@link EffectOrm.execute}.
   */
  model;
  constructor(builders) {
    this.builders = builders;
    this.select = builders.select.bind(builders);
    this.live = builders.live.bind(builders);
    this.create = builders.create.bind(builders);
    this.insert = builders.insert.bind(builders);
    this.update = builders.update.bind(builders);
    this.upsert = builders.upsert.bind(builders);
    this.delete = builders.delete.bind(builders);
    this.relate = builders.relate.bind(builders);
    this.value = builders.value.bind(builders);
    this.model = builders.model.bind(builders);
  }
  /** The registered tables, by name. */
  get tables() {
    return this.builders.tables;
  }
  /**
   * A view of this ORM whose queries check the data they write against the
   * table schema, and fail with a `ValidationError` instead of sending it.
   * See {@link Orm.validated}.
   */
  validated(enabled = true) {
    return new _EffectOrm(this.builders.validated(enabled));
  }
  execute(query, on) {
    const request = query.requestOptions;
    return on === void 0 ? onSurreal((port) => executeQuery(query, port, request)) : Effect.flatMap(
      build(() => queryOn(query, on)),
      (scoped) => executeQuery(
        scoped,
        {
          query: (text, bindings) => on.query(new BoundQuery(text, bindings))
        },
        request
      )
    );
  }
  /**
   * Run several queries as one request, wrapped in `BEGIN` and `COMMIT`: the
   * answer of each, decoded by its type. Works over HTTP.
   */
  batch(...queries) {
    return onSurreal(
      (port) => executeBatch(queries, port, {})
    );
  }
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
  transaction(body, options) {
    return modelAttempts(
      this.builders,
      (start) => executeTransaction((tx) => {
        start(tx);
        return body(tx);
      }, options)
    );
  }
  /** Join typed statements and ORM builders under one externally supplied opener. */
  transactionWith(open, body, options) {
    return scopedTransaction(this.builders, open, body, options);
  }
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
  changes(query) {
    return Stream.unwrap(
      Effect.gen(function* () {
        const plan = yield* build(() => query.plan());
        const live = yield* registerLive(
          plan,
          (raw) => query.decodeValue(raw)
        );
        return live.events;
      })
    );
  }
};
var storeChanges = (query) => query.changes;
var makeStore = (db, options) => Effect.acquireRelease(
  Effect.gen(function* () {
    const context = yield* Effect.context();
    const client = yield* Effect.promise(
      () => SurrealClient.connect(Layer.succeedContext(context))
    );
    const builders = db.builders;
    const promised = new Orm(client, builders.tables, builders.lookup, {
      validate: builders.validation
    });
    return { store: createStore(promised, options), client };
  }),
  ({ store, client }) => Effect.andThen(
    Effect.promise(() => store.close()),
    Effect.promise(() => client.close())
  )
).pipe(Effect.map(({ store }) => store));
function orm(...args) {
  return new EffectOrm(ormOver(detached, args));
}
export {
  EffectOrm,
  OrmError,
  ValidationError,
  makeStore,
  orm,
  storeChanges
};
