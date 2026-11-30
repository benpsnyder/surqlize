import {
  createStore
} from "../chunk-Z4NEE4JY.js";
import {
  BatchQuery,
  Orm,
  decoderOf,
  ormOver
} from "../chunk-KLQY6JQX.js";
import {
  OrmError,
  ValidationError
} from "../chunk-AIKD4MMW.js";
import "../chunk-MLKGABMK.js";

// src/effect/index.ts
import { Effect, Layer, Queue, Stream } from "effect";
import {
  LiveQueryId,
  Surreal,
  SurrealDecodeError,
  Uuid
} from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
var isPlainOrmError = (error) => error instanceof OrmError && error._tag === "OrmError";
var plainOrmError = (message, cause) => Object.assign(
  new OrmError(message, cause === void 0 ? void 0 : { cause }),
  { _tag: "OrmError" }
);
var ormFailure = (error) => error instanceof ValidationError || isPlainOrmError(error) ? error : plainOrmError(
  error instanceof Error ? error.message : String(error),
  error
);
var build = (make) => Effect.try({ try: make, catch: ormFailure });
var executeOn = (queryable, query) => Effect.flatMap(
  build(() => query.prepare()),
  (prepared) => Effect.map(
    queryable.query(prepared, { decoder: prepared.decoder }),
    ([value]) => value
  )
);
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
    withTransaction: refuse("withTransaction")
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
    return on === void 0 ? Surreal.use((db) => executeOn(db, query)) : executeOn(on, query);
  }
  /**
   * Run several queries as one request, wrapped in `BEGIN` and `COMMIT`: the
   * answer of each, decoded by its type. Works over HTTP.
   */
  batch(...queries) {
    return Effect.gen(function* () {
      const plan = yield* build(
        () => new BatchQuery(detached, queries).prepare()
      );
      const query = plan.query;
      const results = query === void 0 ? [] : yield* Surreal.use((db) => db.transaction([query]));
      const decoded = yield* Effect.forEach(
        results,
        (value, statement) => Effect.try({
          try: () => plan.parse(statement, value),
          catch: (cause) => new SurrealDecodeError({ statement, cause })
        })
      );
      return decoded;
    });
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
    return Surreal.use((db) => db.withTransaction(body, options));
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
        const db = yield* Surreal;
        const plan = yield* build(() => query.plan());
        const decoder = decoderOf(
          (raw) => query.decodeValue(raw)
        );
        if (plan.managed !== void 0) {
          const live2 = yield* db.live(plan.managed.resource, {
            ...plan.managed.fields,
            decoder
          });
          return live2.events;
        }
        const [uuid] = yield* db.query(plan.query);
        if (!(uuid instanceof Uuid)) {
          return yield* Effect.fail(
            plainOrmError(
              `LIVE SELECT answered ${typeof uuid}, not the id of a live query`
            )
          );
        }
        const live = yield* db.liveOf(LiveQueryId(uuid.toString()), {
          decoder
        });
        return live.events;
      })
    );
  }
};
var storeChanges = (query) => Stream.callback(
  (queue) => Effect.acquireRelease(
    Effect.sync(() => {
      const publish = () => {
        Queue.offerUnsafe(queue, query.getSnapshot());
      };
      const unsubscribe = query.subscribe(publish);
      publish();
      return unsubscribe;
    }),
    (unsubscribe) => Effect.sync(unsubscribe)
  )
);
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
  ({ store, client }) => Effect.promise(async () => {
    store.dispose();
    await client.close();
  })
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
