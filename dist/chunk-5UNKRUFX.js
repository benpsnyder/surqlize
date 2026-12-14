import {
  applyContent,
  applyMerge,
  checkWrite,
  inputFor,
  isServerFailure,
  storeCreate
} from "./chunk-5YASYIXZ.js";
import {
  ModelType,
  OrmError,
  TypeParseError,
  bindModelContexts,
  copyModelContext,
  descriptorOf,
  hydrateModelRow,
  isWorkable,
  recordFor
} from "./chunk-QSJ74XUU.js";

// src/store/outbox.ts
import { Deferred, Effect, Exit, SubscriptionRef } from "effect";

// src/store/codec.ts
import { DateTime, Duration, RecordId, Uuid } from "surrealdb";
var TAG = "$t";
function encode(value) {
  return JSON.stringify(toJson(value, "value"));
}
function decode(text2) {
  return fromJson(JSON.parse(text2));
}
function toJson(value, path) {
  if (value === void 0) return { [TAG]: "undefined" };
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : { [TAG]: "number", v: String(value) };
  }
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (Array.isArray(value))
    return value.map((v, i) => toJson(v, `${path}[${i}]`));
  if (value instanceof Set)
    return {
      [TAG]: "set",
      v: [...value].map((v, i) => toJson(v, `${path}[${i}]`))
    };
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return plainToJson(value, path);
  }
  return valueToJson(value, path);
}
function valueToJson(value, path) {
  if (typeof value === "bigint")
    return { [TAG]: "bigint", v: value.toString() };
  if (value instanceof DateTime)
    return { [TAG]: "datetime", v: value.toISOString() };
  if (value instanceof Date) return { [TAG]: "date", v: value.toISOString() };
  if (value instanceof RecordId) {
    return {
      [TAG]: "rid",
      table: String(value.table),
      id: toJson(value.id, path)
    };
  }
  if (value instanceof Uuid) return { [TAG]: "uuid", v: value.toString() };
  if (value instanceof Duration) return { [TAG]: "dur", v: value.toString() };
  const name = value?.constructor?.name ?? typeof value;
  throw new TypeError(`${path} (${name}) cannot be stored in the outbox`);
}
function plainToJson(value, path) {
  const out = {};
  for (const [k, v] of Object.entries(value))
    out[k] = toJson(v, `${path}.${k}`);
  return TAG in out ? { [TAG]: "obj", v: out } : out;
}
function fromJson(value) {
  if (Array.isArray(value)) return value.map(fromJson);
  if (typeof value !== "object" || value === null) return value;
  const object = value;
  switch (object[TAG]) {
    case void 0:
      break;
    case "undefined":
      return void 0;
    case "number":
      return Number(object.v);
    case "bigint":
      return BigInt(object.v);
    case "datetime": {
      if (typeof object.v !== "string" || Object.keys(object).length !== 2)
        throw new TypeError("Invalid stored DateTime");
      const value2 = new DateTime(object.v);
      if (value2.toISOString() !== object.v)
        throw new TypeError("Invalid stored DateTime");
      return value2;
    }
    case "date":
      return new Date(object.v);
    case "rid":
      return new RecordId(object.table, fromJson(object.id));
    case "uuid":
      return new Uuid(object.v);
    case "dur":
      return new Duration(object.v);
    case "set":
      return new Set(object.v.map(fromJson));
    case "obj":
      return decodeObject(object.v);
    default:
      throw new TypeError(
        `Unknown tag ${String(object[TAG])} in a stored value`
      );
  }
  return decodeObject(object);
}
function decodeObject(object) {
  const out = {};
  for (const [k, v] of Object.entries(object)) out[k] = fromJson(v);
  return out;
}

// src/store/state.ts
import { PubSub } from "effect";
var setNow = (ref, value) => {
  ref.value = value;
  PubSub.publishUnsafe(ref.pubsub, value);
};

// src/store/outbox.ts
function memoryStorage() {
  const entries = /* @__PURE__ */ new Map();
  return {
    load: () => Promise.resolve([...entries].map(([seq, payload]) => ({ seq, payload }))),
    put: (seq, payload) => {
      entries.set(seq, payload);
      return Promise.resolve();
    },
    remove: (seq) => {
      entries.delete(seq);
      return Promise.resolve();
    }
  };
}
function indexedDbStorage(name = "surqlize-outbox") {
  const STORE = "ops";
  const result = (request) => Effect.callback((resume) => {
    const sent = request();
    sent.onsuccess = () => resume(Effect.succeed(sent.result));
    sent.onerror = () => resume(Effect.fail(sent.error));
  });
  const open = Effect.runSync(
    Effect.cached(
      result(() => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        return request;
      })
    )
  );
  const run = (mode, work) => Effect.flatMap(
    open,
    (db) => result(() => work(db.transaction(STORE, mode).objectStore(STORE)))
  );
  const load = Effect.flatMap(
    open,
    (db) => Effect.callback((resume) => {
      const out = [];
      const request = db.transaction(STORE, "readonly").objectStore(STORE).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return resume(Effect.succeed(out));
        out.push({ seq: Number(cursor.key), payload: String(cursor.value) });
        cursor.continue();
      };
      request.onerror = () => resume(Effect.fail(request.error));
    })
  );
  return {
    load: () => Effect.runPromise(load),
    put: (seq, payload) => Effect.runPromise(
      Effect.asVoid(run("readwrite", (s) => s.put(payload, seq)))
    ),
    remove: (seq) => Effect.runPromise(Effect.asVoid(run("readwrite", (s) => s.delete(seq))))
  };
}
var stored = (call) => Effect.tryPromise({ try: call, catch: (error) => error });
var readWrite = (payload) => decode(payload);
var Outbox = class {
  constructor(deps) {
    this.deps = deps;
    this.ready = Effect.runPromise(Deferred.await(this.#loading));
    Effect.runFork(this.#load());
  }
  #entries = [];
  #counter = 0;
  /** The writes waiting to be sent: a new array whenever they change. */
  #state = Effect.runSync(
    SubscriptionRef.make(Object.freeze([]))
  );
  #listeners = /* @__PURE__ */ new Set();
  #flushing = false;
  #disposed = false;
  #loaded = false;
  /** Done once the writes of an earlier session have been loaded, or that failed. */
  #loading = Deferred.makeUnsafe();
  #timer;
  #attempt = 0;
  /** Resolves once the writes of an earlier session have been loaded. */
  ready;
  /** The writes waiting to be sent, oldest first. The same array until it changes. */
  getSnapshot = () => SubscriptionRef.getUnsafe(this.#state);
  /** The writes waiting to be sent, as a `Stream`: those now, then each change. */
  get changes() {
    return SubscriptionRef.changes(this.#state);
  }
  /** Subscribe to changes of the waiting writes. */
  subscribe = (listener) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  /** The pending writes to one table, in the order they were made. */
  forTable(table) {
    return this.getSnapshot().filter((op) => op.table === table);
  }
  /**
   * Queue a write. Resolves with the stored record once the database accepted
   * it, and rejects if it refused it, or if the write cannot be stored.
   */
  enqueue(op) {
    return Effect.runPromise(this.enqueueEffect(op));
  }
  /** {@link enqueue}, as an Effect. */
  enqueueEffect(op) {
    let payload;
    try {
      payload = encode(op);
    } catch (error) {
      return Effect.fail(error);
    }
    return this.#loaded ? this.#append(payload) : Effect.andThen(
      Deferred.await(this.#loading),
      () => this.#append(payload)
    );
  }
  #append(payload) {
    const waiter = Deferred.makeUnsafe();
    const op = readWrite(payload);
    const target = this.#mergeTarget(op);
    const previous = target?.write;
    const next = previous ? { ...previous.op, data: { ...previous.op.data, ...op.data } } : op;
    if (previous) payload = encode(next);
    const write = {
      op: next,
      view: readWrite(payload),
      stored: false
    };
    let entry;
    if (target) {
      target.write = write;
      target.waiters.push(waiter);
      entry = target;
    } else {
      entry = {
        seq: ++this.#counter,
        write,
        inFlight: false,
        waiters: [waiter]
      };
      this.#entries.push(entry);
    }
    this.#changed();
    Effect.runFork(
      stored(() => this.deps.storage.put(entry.seq, payload)).pipe(
        Effect.match({
          onSuccess: () => {
            write.stored = true;
            this.deps.onWrite?.();
            Effect.runFork(this.flushEffect);
          },
          onFailure: (error) => {
            if (previous) {
              entry.write = previous;
              entry.waiters = entry.waiters.filter((w) => w !== waiter);
            } else {
              this.#entries = this.#entries.filter((e) => e !== entry);
            }
            this.#changed();
            Deferred.doneUnsafe(waiter, Exit.fail(error));
            Effect.runFork(this.flushEffect);
          }
        })
      )
    );
    return Deferred.await(waiter);
  }
  /**
   * The unsent write an update can be folded into: the latest write to the same
   * record, if it has not been sent and is not a delete. Writes to other
   * records in between do not matter, as each record is written in order.
   */
  #mergeTarget(op) {
    if (op.kind !== "update" || this.deps.canFold?.(op.table) === false)
      return void 0;
    for (let i = this.#entries.length - 1; i >= 0; i--) {
      const entry = this.#entries[i];
      if (entry.write.op.table !== op.table || !sameId(entry.write.op.id, op.id))
        continue;
      return entry.inFlight || entry.write.op.kind === "delete" ? void 0 : entry;
    }
    return void 0;
  }
  #load() {
    return stored(() => this.deps.storage.load()).pipe(
      Effect.flatMap(
        (stored2) => Effect.try({
          try: () => {
            const sorted = [...stored2].sort((a, b) => a.seq - b.seq);
            this.#counter = sorted.at(-1)?.seq ?? 0;
            this.#entries = sorted.map(({ seq, payload }) => ({
              seq,
              write: {
                op: readWrite(payload),
                view: readWrite(payload),
                stored: true
              },
              inFlight: false,
              waiters: []
            }));
            this.#loaded = true;
            this.#changed();
          },
          catch: (error) => error
        })
      ),
      Effect.exit,
      Effect.flatMap(
        (exit) => Effect.sync(() => {
          if (Exit.isSuccess(exit)) Effect.runFork(this.flushEffect);
          Deferred.doneUnsafe(this.#loading, exit);
        })
      )
    );
  }
  #changed() {
    setNow(this.#state, Object.freeze(this.#entries.map((e) => e.write.view)));
    for (const listener of [...this.#listeners]) listener();
  }
  /**
   * Send the waiting writes, oldest first, until one cannot be sent for want of
   * a connection. Safe to call at any time; only one run happens at once. Does
   * nothing once the outbox is disposed.
   */
  flush() {
    return Effect.runPromise(this.flushEffect);
  }
  /** {@link flush}, as an Effect. */
  get flushEffect() {
    return Effect.suspend(() => {
      if (this.#flushing || this.#disposed) return Effect.void;
      this.#flushing = true;
      clearTimeout(this.#timer);
      this.#timer = void 0;
      const sending = Effect.suspend(
        () => !this.#disposed && this.#entries[0]?.write.stored && this.deps.isOnline() ? Effect.flatMap(
          this.#sendFirst(),
          (more) => more ? sending : Effect.void
        ) : Effect.void
      );
      return Effect.ensuring(
        sending,
        Effect.sync(() => {
          this.#flushing = false;
        })
      );
    });
  }
  /** Send the oldest write. Succeeds with whether to carry on with the next. */
  #sendFirst() {
    return Effect.suspend(() => {
      const entry = this.#entries[0];
      entry.inFlight = true;
      const send = Effect.suspend(() => {
        const sent = this.deps.send(entry.write.op);
        return Effect.isEffect(sent) ? sent : Effect.tryPromise({ try: () => sent, catch: (error) => error });
      });
      return send.pipe(
        Effect.flatMap(
          (row) => Effect.try({
            try: () => {
              this.deps.acknowledge(entry.write.op, row);
              return row;
            },
            catch: (error) => error
          })
        ),
        Effect.matchEffect({
          onSuccess: (row) => Effect.map(this.#finish(entry, Exit.succeed(row)), () => {
            this.#attempt = 0;
            return true;
          }),
          onFailure: (error) => {
            entry.inFlight = false;
            if (this.deps.isPermanent(error)) {
              return Effect.as(this.#finish(entry, Exit.fail(error)), true);
            }
            this.#scheduleRetry();
            return Effect.succeed(false);
          }
        })
      );
    });
  }
  #finish(entry, outcome) {
    return Effect.suspend(() => {
      this.#entries = this.#entries.filter((e) => e !== entry);
      return Effect.map(
        Effect.ignore(stored(() => this.deps.storage.remove(entry.seq))),
        () => {
          this.#changed();
          for (const waiter of entry.waiters)
            Deferred.doneUnsafe(waiter, outcome);
        }
      );
    });
  }
  #scheduleRetry() {
    if (this.#disposed) return;
    const { minMs, maxMs } = this.deps.retry;
    const wait = Math.min(maxMs, minMs * 2 ** this.#attempt++);
    this.#timer = setTimeout(() => {
      this.#timer = void 0;
      Effect.runFork(this.flushEffect);
    }, wait);
  }
  /**
   * Stop sending, for good. A write that is on its way still ends as the
   * database answers, but nothing is sent after it, and a failed one is not
   * tried again. Writes stay in storage and are sent when a store starts again.
   */
  dispose() {
    this.#disposed = true;
    clearTimeout(this.#timer);
    this.#timer = void 0;
  }
};
var sameId = (a, b) => encode(a) === encode(b);

// src/store/overlay.ts
import { RecordId as RecordId2 } from "surrealdb";
function applyOverlay(rows, ops, keyOf2, insert, stays = () => true) {
  return applyOverlayWithMaterializer(rows, ops, keyOf2, insert, stays);
}
function applyOverlayWithMaterializer(rows, ops, keyOf2, insert, stays = () => true, materializer) {
  if (ops.length === 0) return rows;
  const map = /* @__PURE__ */ new Map();
  for (const row of rows) map.set(keyOf2(row) ?? /* @__PURE__ */ Symbol(), row);
  for (const op of ops) applyOp(map, op, insert, stays, materializer);
  return [...map.values()];
}
function applyOp(map, op, insert, stays, materializer) {
  const id = new RecordId2(op.table, op.id);
  const key = String(id);
  if (op.kind === "delete") {
    map.delete(key);
  } else if (op.kind === "create") {
    applyCreate(map, key, op, id, insert, materializer);
  } else {
    const existing = map.get(key);
    if (existing === void 0) return;
    const data = op.data ?? {};
    const changed = materializer?.update?.(existing, data, op) ?? patch(existing, data);
    if (stays(changed)) map.set(key, changed);
    else map.delete(key);
  }
}
function applyCreate(map, key, op, id, insert, materializer) {
  if (insert === false) return;
  const data = { ...op.data, id };
  if (typeof insert === "function" && !insert(data)) return;
  map.set(key, materializer ? materializer.create(data, op) : data);
}
function plain(value) {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function mergeFields(row, data) {
  const fields = new Map(Object.entries(row));
  for (const [key, value] of Object.entries(data)) {
    if (value === void 0) {
      fields.delete(key);
      continue;
    }
    const before = fields.get(key);
    fields.set(
      key,
      plain(value) ? mergeFields(plain(before) ? before : {}, value) : value
    );
  }
  return Object.fromEntries(fields);
}
function patch(row, data) {
  if (typeof row !== "object" || row === null) return row;
  const merged = mergeFields(row, data);
  const copy = Object.create(
    Object.getPrototypeOf(row),
    Object.getOwnPropertyDescriptors(merged)
  );
  copyModelContext(row, copy);
  return copy;
}

// src/store/query-store.ts
import { Cause, Effect as Effect2, Stream, SubscriptionRef as SubscriptionRef2 } from "effect";
var sourcesOf = (deps) => ({
  fetch: Effect2.tryPromise({
    try: () => deps.fetch(),
    catch: (error) => error
  }),
  live: (handler) => Effect2.tryPromise({
    try: () => deps.live(handler),
    catch: (error) => error
  })
});
var LOADING = Object.freeze({ status: "loading" });
var QueryStore = class {
  /** The snapshot: a new one is set whenever it changes. */
  #state = Effect2.runSync(SubscriptionRef2.make(LOADING));
  #listeners = /* @__PURE__ */ new Set();
  #rows = /* @__PURE__ */ new Map();
  #sources;
  #running = false;
  /** The live query could not be registered, so the store is not running. */
  #failedToStart = false;
  #stopLive;
  #stopConnection;
  #stopOverlay;
  /** The last result of a `refetch` query, before pending writes are applied. */
  #base = [];
  #idle;
  #debounce;
  /** Notifications received while a load is in flight, applied once it ends. */
  #buffer;
  #loading = false;
  #dirty = false;
  #stale = false;
  /** Distinguishes a load that was superseded by a restart. */
  #epoch = 0;
  #deps;
  constructor(deps, sources) {
    this.#deps = deps;
    this.#sources = sources ?? sourcesOf(deps);
    deps.registerStop?.(() => this.#stop());
  }
  /** The table this query reads. */
  get table() {
    return this.#deps.table;
  }
  /** Subscribe to changes of the snapshot. Returns a function that unsubscribes. */
  subscribe = (listener) => {
    this.#listeners.add(listener);
    clearTimeout(this.#idle);
    this.#idle = void 0;
    if (!this.#running) Effect2.runFork(this.#start());
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#scheduleStop();
    };
  };
  /** The current snapshot. The same object is returned until something changes. */
  getSnapshot = () => SubscriptionRef2.getUnsafe(this.#state);
  /**
   * The snapshots, as a `Stream`: the current one, then each new one. Running
   * it subscribes, which starts the query; ending it unsubscribes, and the
   * query stops once nothing else holds it.
   */
  changes = Stream.unwrap(
    Effect2.as(
      Effect2.acquireRelease(
        Effect2.sync(() => this.subscribe(() => {
        })),
        (unsubscribe) => Effect2.sync(unsubscribe)
      ),
      SubscriptionRef2.changes(this.#state)
    )
  );
  /**
   * Run the query again now and replace the result with what it returns. A
   * query that failed to start has no live subscription yet, so it is started
   * again instead.
   */
  refetch() {
    return Effect2.runPromise(this.refetchEffect);
  }
  /** {@link refetch}, as an Effect. */
  get refetchEffect() {
    return Effect2.suspend(
      () => this.#failedToStart ? this.#start() : this.#load()
    );
  }
  #publish(next) {
    setNow(this.#state, next);
    for (const listener of [...this.#listeners]) listener();
  }
  /** Publish the result, with the pending writes applied on top of it. */
  #publishView() {
    const direct = this.#deps.mode === "direct";
    let data = direct ? [...this.#rows.values()] : [...this.#base];
    if (this.#deps.overlay) data = this.#deps.overlay.apply(data, direct);
    if (direct && this.#deps.sort) data.sort(this.#deps.sort);
    this.#publish(
      Object.freeze({
        status: "success",
        data: Object.freeze(data),
        stale: this.#stale
      })
    );
  }
  /**
   * The database accepted a write: record its result in the base, so that the
   * view does not change when the write leaves the pending ones. The caller
   * removes the write next, which publishes.
   *
   * The result is a whole table row. A `refetch` query that is not a plain
   * filter may select or compute other columns, so a row it holds keeps its
   * keys: the result updates the keys the row has and adds none.
   */
  acknowledge(change) {
    if (change.row === void 0) {
      this.#rows.delete(change.key);
      this.#base = this.#base.filter((r) => this.#deps.keyOf(r) !== change.key);
      return;
    }
    const row = change.row;
    if (this.#deps.mode === "direct") {
      this.#rows.set(change.key, row);
      return;
    }
    const member = this.#deps.membership?.(row);
    const present = this.#base.some((r) => this.#deps.keyOf(r) === change.key);
    if (member === false) {
      this.#base = this.#base.filter((r) => this.#deps.keyOf(r) !== change.key);
    } else if (present) {
      this.#base = this.#base.map(
        (r) => this.#deps.keyOf(r) === change.key ? this.#accepted(r, row) : r
      );
    } else if (member === true && this.#deps.insertable) {
      this.#base = [...this.#base, row];
    }
  }
  /** The row `held` becomes when the database accepts a write that returned `row`. */
  #accepted(held, row) {
    if (this.#deps.membership) return row;
    const kept = Object.assign(
      Object.create(Object.getPrototypeOf(held)),
      held
    );
    for (const key of Object.keys(row)) {
      if (Object.hasOwn(held, key)) {
        kept[key] = row[key];
      }
    }
    return kept;
  }
  #start() {
    return Effect2.suspend(() => {
      this.#running = true;
      this.#failedToStart = false;
      const epoch = ++this.#epoch;
      this.#buffer = [];
      return this.#sources.live((message) => this.#onMessage(message)).pipe(
        Effect2.flatMap((stop) => {
          if (!this.#running || epoch !== this.#epoch) {
            stop();
            return Effect2.void;
          }
          this.#stopLive = stop;
          this.#stopConnection = this.#deps.onConnection?.(
            (signal) => this.#onConnection(signal)
          );
          this.#stopOverlay = this.#deps.overlay?.subscribe(() => {
            if (this.getSnapshot().status === "success") this.#publishView();
          });
          return this.#load();
        }),
        Effect2.catchCause(
          (cause) => Effect2.sync(() => {
            if (epoch !== this.#epoch) return;
            this.#running = false;
            this.#failedToStart = true;
            this.#buffer = void 0;
            this.#publish(
              Object.freeze({ status: "error", error: Cause.squash(cause) })
            );
          })
        )
      );
    });
  }
  #load() {
    return Effect2.suspend(() => {
      if (this.#loading) {
        this.#dirty = true;
        return Effect2.void;
      }
      this.#loading = true;
      const epoch = this.#epoch;
      const read = Effect2.suspend(() => {
        this.#dirty = false;
        this.#buffer ??= [];
        return Effect2.map(this.#sources.fetch, (rows) => {
          if (epoch !== this.#epoch || !this.#running) return false;
          this.#accept(rows);
          return this.#dirty && this.#running;
        });
      });
      const reads = Effect2.flatMap(
        read,
        (again) => again ? reads : Effect2.void
      );
      return reads.pipe(
        Effect2.catchCause(
          (cause) => Effect2.sync(() => {
            if (epoch === this.#epoch) this.#failLoad(Cause.squash(cause));
          })
        ),
        Effect2.ensuring(
          Effect2.sync(() => {
            this.#loading = false;
          })
        )
      );
    });
  }
  /** Make `rows` the result, with the notifications that arrived while it was read on top. */
  #accept(rows) {
    const buffered = this.#buffer ?? [];
    this.#buffer = void 0;
    this.#stale = false;
    if (this.#deps.mode === "refetch") {
      this.#base = rows;
      this.#publishView();
      return;
    }
    this.#rows.clear();
    for (const row of rows) this.#rows.set(this.#deps.keyOf(row), row);
    for (const message of buffered) this.#apply(message);
    this.#publishView();
  }
  #failLoad(error) {
    this.#buffer = void 0;
    if (this.getSnapshot().status === "success") this.#publishStale(true);
    else this.#publish(Object.freeze({ status: "error", error }));
  }
  #publishStale(stale) {
    this.#stale = stale;
    const snapshot = this.getSnapshot();
    if (snapshot.status !== "success") return;
    if (snapshot.stale === stale) return;
    this.#publish(Object.freeze({ ...snapshot, stale }));
  }
  #onMessage(message) {
    if (message.action === "KILLED") {
      this.#publish(
        Object.freeze({
          status: "error",
          error: new Error("The live subscription was killed by the server")
        })
      );
      return;
    }
    if (this.#deps.mode === "refetch") {
      this.#scheduleRefetch();
    } else if (this.#buffer) {
      this.#buffer.push(message);
    } else {
      this.#apply(message);
      this.#publishView();
    }
  }
  #apply(message) {
    if (message.action === "KILLED") return;
    const key = this.#deps.keyOfId(message.recordId);
    if (message.action === "DELETE") this.#rows.delete(key);
    else this.#rows.set(key, message.value);
  }
  #scheduleRefetch() {
    if (this.#loading) {
      this.#dirty = true;
      return;
    }
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => {
      this.#debounce = void 0;
      Effect2.runFork(this.#load());
    }, this.#deps.debounceMs);
  }
  #onConnection(signal) {
    if (signal === "disconnected") {
      this.#publishStale(true);
    } else if (this.#stale) {
      this.#buffer = [];
      Effect2.runFork(this.#load());
    }
  }
  #scheduleStop() {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => this.#stop(), this.#deps.idleMs);
  }
  #stop() {
    clearTimeout(this.#idle);
    this.#idle = void 0;
    this.#running = false;
    this.#failedToStart = false;
    this.#epoch++;
    clearTimeout(this.#debounce);
    this.#debounce = void 0;
    this.#stopLive?.();
    this.#stopLive = void 0;
    this.#stopConnection?.();
    this.#stopConnection = void 0;
    this.#stopOverlay?.();
    this.#stopOverlay = void 0;
    this.#base = [];
    this.#rows.clear();
    this.#buffer = void 0;
    this.#loading = false;
    this.#dirty = false;
    this.#stale = false;
    setNow(this.#state, LOADING);
    this.#deps.onDispose?.();
  }
};

// src/store/store.ts
import {
  Deferred as Deferred2,
  Effect as Effect3,
  Schema as EffectSchema,
  Exit as Exit2,
  Fiber,
  SchemaParser,
  Stream as Stream2
} from "effect";
import {
  isTransactionConflict,
  RecordId as RecordId4,
  SurrealEncodeError,
  toSurqlString
} from "surrealdb";

// src/store/match.ts
import { RecordId as RecordId3 } from "surrealdb";
var OPERATORS = /* @__PURE__ */ new Set([
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "inside",
  "notInside",
  "contains",
  "containsNot",
  "containsAll",
  "containsAny",
  "containsNone",
  "allInside",
  "anyInside",
  "noneInside",
  "startsWith",
  "endsWith"
]);
var COMBINATORS = /* @__PURE__ */ new Set(["and", "or", "not"]);
var isPlain = (value) => {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
function sameSet(a, b) {
  const rest = [...b];
  return a.size === b.size && [...a].every((x) => {
    const at = rest.findIndex((y) => same(x, y));
    if (at < 0) return false;
    rest.splice(at, 1);
    return true;
  });
}
function same(a, b) {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date)
    return a.getTime() === b.getTime();
  if (a instanceof RecordId3 && b instanceof RecordId3)
    return String(a) === String(b);
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => same(x, b[i]));
  }
  if (a instanceof Set && b instanceof Set) return sameSet(a, b);
  if (isPlain(a) && isPlain(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]));
  }
  if (typeof a === "object" && typeof b === "object" && a && b && a.constructor === b.constructor) {
    return String(a) === String(b);
  }
  return false;
}
var sign = (a, b) => a < b ? -1 : a > b ? 1 : 0;
var isNumber = (value) => typeof value === "number" || typeof value === "bigint";
function compareStrings(a, b) {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i);
    const y = b.codePointAt(j);
    if (x !== y) return x < y ? -1 : 1;
    i += x > 65535 ? 2 : 1;
    j += y > 65535 ? 2 : 1;
  }
  return sign(a.length - i, b.length - j);
}
function compare(a, b) {
  if (isNumber(a) && isNumber(b)) return sign(a, b);
  if (typeof a === "string" && typeof b === "string")
    return compareStrings(a, b);
  if (a instanceof Date && b instanceof Date)
    return sign(a.getTime(), b.getTime());
  return void 0;
}
var not = (value) => value === void 0 ? void 0 : !value;
function ordered(value, arg, test) {
  const c = compare(value, arg);
  return c === void 0 ? void 0 : test(c);
}
function contains(value, arg) {
  if (Array.isArray(value)) return value.some((x) => same(x, arg));
  if (typeof value === "string" && typeof arg === "string")
    return value.includes(arg);
  return void 0;
}
function shared(value, arg) {
  if (!Array.isArray(value) || !Array.isArray(arg)) return void 0;
  return {
    count: value.filter((x) => arg.some((y) => same(x, y))).length,
    size: value.length
  };
}
var SET_TESTS = {
  containsAny: (s) => s.count > 0,
  anyInside: (s) => s.count > 0,
  containsNone: (s) => s.count === 0,
  noneInside: (s) => s.count === 0,
  allInside: (s) => s.count === s.size
};
var text = (value, arg, test) => typeof value === "string" && typeof arg === "string" ? test(value, arg) : void 0;
function operate(op, value, arg) {
  switch (op) {
    case "eq":
      return same(value, arg);
    case "ne":
      return !same(value, arg);
    case "gt":
      return ordered(value, arg, (c) => c > 0);
    case "gte":
      return ordered(value, arg, (c) => c >= 0);
    case "lt":
      return ordered(value, arg, (c) => c < 0);
    case "lte":
      return ordered(value, arg, (c) => c <= 0);
    case "inside":
      return Array.isArray(arg) ? arg.some((x) => same(value, x)) : void 0;
    case "notInside":
      return Array.isArray(arg) ? !arg.some((x) => same(value, x)) : void 0;
    case "contains":
      return contains(value, arg);
    case "containsNot":
      return not(contains(value, arg));
    case "containsAll":
      return Array.isArray(arg) && Array.isArray(value) ? arg.every((y) => value.some((x) => same(x, y))) : void 0;
    case "startsWith":
      return text(value, arg, (v, a) => v.startsWith(a));
    case "endsWith":
      return text(value, arg, (v, a) => v.endsWith(a));
    default: {
      const test = SET_TESTS[op];
      const counted = test ? shared(value, arg) : void 0;
      return test && counted ? test(counted) : void 0;
    }
  }
}
var all = (results) => results.includes(false) ? false : results.includes(void 0) ? void 0 : true;
var any = (results) => results.includes(true) ? true : results.includes(void 0) ? void 0 : false;
var ANSWERS_FOR_NONE = /* @__PURE__ */ new Set(["eq", "ne", "inside", "notInside"]);
var hasFields = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function fieldTest(condition, value, ctx) {
  if (isWorkable(condition)) return void 0;
  if (!isPlain(condition)) return operate("eq", value, condition);
  return filterTest(condition, value, true, ctx);
}
function combinatorTest(key, condition, value, isField, ctx) {
  if (key === "not") {
    return isPlain(condition) ? not(filterTest(condition, value, isField, ctx)) : void 0;
  }
  if (!Array.isArray(condition) || !condition.every(isPlain)) return void 0;
  const results = condition.map((c) => filterTest(c, value, isField, ctx));
  return key === "and" ? all(results) : any(results);
}
function operatorTest(key, condition, value, ctx) {
  if (isWorkable(condition)) return void 0;
  if (value === void 0 && (ctx.partial || !ANSWERS_FOR_NONE.has(key)))
    return void 0;
  return operate(key, value, condition);
}
function nestedTest(key, condition, value, isField, ctx) {
  const container = isField ? isPlain(value) ? value : void 0 : hasFields(value) ? value : void 0;
  if (!container) return void 0;
  const child = container[key];
  if (child === void 0 && ctx.partial) return void 0;
  return fieldTest(condition, child, ctx);
}
function entryTest(key, condition, value, isField, ctx) {
  const isFieldName = hasFields(value) && key in value;
  if (!isFieldName && COMBINATORS.has(key))
    return combinatorTest(key, condition, value, isField, ctx);
  if (!isFieldName && isField && OPERATORS.has(key))
    return operatorTest(key, condition, value, ctx);
  return nestedTest(key, condition, value, isField, ctx);
}
function filterTest(filter, value, isField, ctx) {
  const results = [];
  for (const [key, condition] of Object.entries(filter)) {
    if (condition !== void 0)
      results.push(entryTest(key, condition, value, isField, ctx));
  }
  return all(results);
}
function matchesWhere(filter, row, options = {}) {
  if (filter === void 0) return true;
  return filterTest(filter, row, false, { partial: options.partial ?? false });
}

// src/store/store.ts
var isConnectionEvents = (value) => typeof value?.subscribe === "function";
var isStatusSource = (value) => typeof value?.statusChanges === "function";
function statusEvents(source) {
  return {
    subscribe(event, listener) {
      const following = Effect3.runFork(
        followStatus(source, (happened) => {
          if (happened === event) listener();
        })
      );
      return () => {
        Effect3.runFork(Fiber.interrupt(following));
      };
    }
  };
}
var followStatus = (source, onEvent) => Stream2.fromAsyncIterable(source.statusChanges(), (error) => error).pipe(
  Stream2.drop(1),
  Stream2.runForEach(
    (status) => Effect3.sync(() => {
      if (status !== "connecting")
        onEvent(status === "closed" ? "disconnected" : status);
    })
  ),
  // The stream ends when the subscription is stopped or the client closes.
  Effect3.ignore
);
function keyOf(text2, bindings) {
  return `${text2}\0${keyOfValue(bindings, [])}`;
}
function keyOfValue(value, parents) {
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
  const each = (items) => [...items].map((item) => keyOfValue(item, inner)).join(",");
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
      ([k, v]) => `${JSON.stringify(k)}:${keyOfValue(v, inner)}`
    );
    return `{${entries.join(",")}}`;
  }
  try {
    const text2 = toSurqlString(value);
    if (!text2.startsWith("[object ")) return text2;
  } catch {
  }
  return `class(${value.constructor?.name ?? "unknown"})`;
}
var hex = (buffer, offset = 0, length) => Array.from(
  new Uint8Array(buffer, offset, length),
  (byte) => byte.toString(16).padStart(2, "0")
).join("");
function recordKey(row) {
  const id = row?.id;
  return id === void 0 || id === null ? void 0 : String(id);
}
var Store = class {
  constructor(db, options = {}) {
    this.db = db;
    this.#idleMs = options.idleMs ?? 100;
    this.#debounceMs = options.debounceMs ?? 20;
    const candidate = options.connection ?? db.surreal;
    this.#connection = isConnectionEvents(candidate) ? candidate : isStatusSource(candidate) ? statusEvents(candidate) : void 0;
    this.#gate = options.gate;
    this.#gateOpen = options.gate === void 0;
    this.#outbox = new Outbox({
      storage: options.storage ?? memoryStorage(),
      canFold: (table) => !descriptorOf(this.db.tables?.[table]),
      send: (op) => this.#send(op),
      acknowledge: (op, row) => this.#acknowledge(op, row),
      // A write that lost a race with another one was not applied, and sending it
      // again cannot count it twice, so it is not a refusal. Only a server that
      // reports the conflict in a structured way (3.1.0 or later) is recognised.
      isPermanent: (error) => !isTransactionConflict(error) && (isServerFailure(error) || error instanceof OrmError || error instanceof TypeParseError || error instanceof SurrealEncodeError),
      isOnline: () => (this.#connection === void 0 || this.#online) && this.#gateOpen,
      onWrite: () => {
        if (!this.#gateOpen) Effect3.runFork(Effect3.ignore(this.#open()));
      },
      retry: {
        minMs: options.retry?.minMs ?? 500,
        maxMs: options.retry?.maxMs ?? 3e4
      }
    });
    this.pending = this.#outbox;
    this.ready = this.#outbox.ready;
    this.#watchConnection();
  }
  #stores = /* @__PURE__ */ new Map();
  #idleMs;
  #debounceMs;
  #connection;
  #outbox;
  #gate;
  #gateOpen;
  /** The call of the gate in progress, if there is one. */
  #opening;
  /**
   * Writes that have not been accepted by the database yet, oldest first. The
   * same array is returned until it changes.
   */
  pending;
  /** Resolves once the writes of an earlier session have been loaded from storage. */
  ready;
  #online = true;
  #unwatch = [];
  /** Keep track of the connection, and send waiting writes when it returns. */
  #watchConnection() {
    const connection = this.#connection;
    if (!connection) return;
    this.#unwatch.push(
      connection.subscribe("connected", () => {
        this.#online = true;
        void this.#outbox.flush();
      })
    );
    for (const event of ["reconnecting", "disconnected"]) {
      this.#unwatch.push(
        connection.subscribe(event, () => {
          this.#online = false;
        })
      );
    }
  }
  /**
   * Stop everything the store started: its listeners on the connection, the
   * sending of the writes that are still waiting, and every running query, even
   * one that is subscribed. For a store made for a short-lived scope, such as a
   * request or a test, so that it does not outlive it. A write that is on its
   * way ends as the database answers, but none is sent or retried after it.
   * Writes that are waiting stay in storage, and are sent when a store starts
   * over it again.
   */
  dispose() {
    for (const off of this.#unwatch) off();
    this.#unwatch = [];
    this.#outbox.dispose();
    for (const { stop } of [...this.#stores.values()]) stop();
  }
  /**
   * Open the gate, if there is one and it is not open yet. Only one call to it
   * is made at a time, and a failed one is forgotten, so the next need tries
   * again. Writes that were held are sent once it has opened.
   */
  #open() {
    return Effect3.suspend(() => {
      if (this.#gateOpen) return Effect3.void;
      if (this.#opening === void 0) {
        const opening = Deferred2.makeUnsafe();
        this.#opening = opening;
        const gate = this.#gate;
        Effect3.runFork(
          Effect3.tryPromise({
            try: () => gate?.() ?? Promise.resolve(),
            catch: (error) => error
          }).pipe(
            Effect3.exit,
            Effect3.flatMap(
              (exit) => Effect3.sync(() => {
                this.#opening = void 0;
                if (Exit2.isSuccess(exit)) {
                  this.#gateOpen = true;
                  Effect3.runFork(this.#outbox.flushEffect);
                }
                Deferred2.doneUnsafe(opening, exit);
              })
            )
          )
        );
      }
      return Deferred2.await(this.#opening);
    });
  }
  /** `run`, after the gate has opened. Not wrapped at all when there is no gate. */
  #gated(run) {
    if (!this.#gate) return run;
    return Effect3.andThen(this.#open(), run);
  }
  #writeTable(tb) {
    if (this.db.tables && !Object.hasOwn(this.db.tables, tb))
      throw new OrmError("Unregistered store table");
    return this.db.tables?.[tb];
  }
  /** A reloaded entry is untrusted. A missing id must never select the whole table. */
  #writeQuery(op) {
    const db = this.db;
    const schema = this.#writeTable(op.table);
    const id = recordFor(schema ?? { tb: op.table }, op.id);
    if (op.kind === "delete") return db.delete(id);
    const data = op.data;
    checkFields(schema, op.kind, data);
    if (op.kind === "update") return db.update(id).merge(data);
    if (op.kind !== "create") throw new OrmError("Invalid stored write kind");
    const query = db.upsert(id);
    const descriptor = descriptorOf(schema);
    if (!descriptor) return query.content(data);
    const encoded = inputFor(this.db.tables, op.table, "create", data);
    checkFields(schema, "create", encoded);
    const omittedDefault = Object.entries(descriptor.presence).some(
      ([key, field]) => field.create === "optional" && field.content === "required" && !Object.hasOwn(encoded, key)
    );
    if (omittedDefault) applyMerge(query, encoded);
    else applyContent(query, encoded);
    query[storeCreate] = true;
    return query;
  }
  #send(op) {
    const built = Effect3.try({
      try: () => this.#writeQuery(op),
      catch: (error) => error instanceof OrmError ? error : new OrmError("Invalid stored write", { cause: error })
    });
    return Effect3.flatMap(
      built,
      (query) => Effect3.tryPromise({
        try: () => query.execute(),
        catch: (error) => error
      })
    ).pipe(
      Effect3.flatMap(
        ([row]) => op.kind === "delete" ? Effect3.void : row === void 0 ? Effect3.fail(
          new OrmError(
            `${op.table}:${String(op.id)} does not exist, so it cannot be updated`
          )
        ) : Effect3.succeed(row)
      )
    );
  }
  /** Record the result of an accepted write in every running query of its table. */
  #acknowledge(op, row) {
    const key = String(new RecordId4(op.table, op.id));
    for (const { query } of this.#stores.values()) {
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
  table(tb) {
    return new TableWriter(tb, this.#outbox, this.#writeTable(tb));
  }
  query(tb, build, options = {}) {
    const db = this.db;
    const select = db.select(tb);
    const query = build ? build(select) : select;
    const rowSchema = query.entry;
    const hydrate = (row) => {
      if (!(rowSchema instanceof ModelType)) return row;
      const model = hydrateModelRow(
        rowSchema.model,
        rowSchema.tb,
        rowSchema.usesModelBase,
        row
      );
      bindModelContexts(model, rowSchema, db);
      return model;
    };
    const materializer = rowSchema instanceof ModelType ? {
      create: (row) => hydrate(row),
      update: (row, data) => {
        if (!(row instanceof rowSchema.model)) return void 0;
        const record = Object.fromEntries(
          Object.entries(row).filter(
            ([, value]) => typeof value !== "function"
          )
        );
        return hydrate({
          ...mergeFields(record, data),
          id: row.id
        });
      }
    } : void 0;
    const filter = build ? query.clientFilter?.() : void 0;
    const prepared = query.prepare();
    const key = `${build ? "refetch" : "direct"}\0${keyOf(prepared.query, prepared.bindings)}`;
    const existing = this.#stores.get(key);
    if (existing) return existing.query;
    let stop = () => {
    };
    const sources = {
      fetch: this.#gated(
        Effect3.map(
          Effect3.tryPromise({
            try: () => query.execute(),
            catch: (error) => error
          }),
          (result) => Array.isArray(result) ? result : result == null ? [] : [result]
        )
      ),
      live: (handler) => this.#gated(
        Effect3.tryPromise({
          try: () => db.live(tb).subscribe(handler),
          catch: (error) => error
        })
      )
    };
    const store = new QueryStore(
      {
        table: tb,
        mode: build ? "refetch" : "direct",
        overlay: {
          apply: (rows, direct) => {
            const ops = this.#outbox.forTable(tb);
            if (direct)
              return applyOverlayWithMaterializer(
                rows,
                ops,
                recordKey,
                true,
                void 0,
                materializer
              );
            if (!filter)
              return applyOverlayWithMaterializer(
                rows,
                ops,
                recordKey,
                false,
                void 0,
                materializer
              );
            return applyOverlayWithMaterializer(
              rows,
              ops,
              recordKey,
              (row) => !filter.ordered && matchesWhere(filter.where, row, { partial: true }) === true,
              (row) => matchesWhere(filter.where, row) !== false,
              materializer
            );
          },
          subscribe: this.#outbox.subscribe
        },
        membership: filter ? (row) => matchesWhere(filter.where, row) : void 0,
        insertable: filter ? !filter.ordered : false,
        // A row with no key is the record of no write.
        keyOf: (row) => recordKey(row) ?? "",
        keyOfId: (id) => String(id),
        sort: options.sort,
        onConnection: this.#connection && ((listener) => this.#listen(listener)),
        // A query that was stopped and replaced can still stop again, when a holder
        // of it subscribes and leaves: it must not forget the one that replaced it.
        onDispose: () => {
          if (this.#stores.get(key)?.query === store) this.#stores.delete(key);
        },
        registerStop: (stopQuery) => {
          stop = stopQuery;
        },
        idleMs: this.#idleMs,
        debounceMs: this.#debounceMs
      },
      sources
    );
    this.#stores.set(key, { query: store, stop });
    return store;
  }
  #listen(listener) {
    const connection = this.#connection;
    const offs = [
      // Writes go first, so that the read that follows includes them.
      connection.subscribe("connected", () => {
        Effect3.runFork(
          Effect3.ensuring(
            this.#outbox.flushEffect,
            Effect3.sync(() => listener("connected"))
          )
        );
      }),
      connection.subscribe("reconnecting", () => listener("disconnected")),
      connection.subscribe("disconnected", () => listener("disconnected"))
    ];
    return () => {
      for (const off of offs) off();
    };
  }
};
var newId = () => globalThis.crypto.randomUUID().replaceAll("-", "");
function checkFields(schema, kind, data) {
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new OrmError("Invalid store write data");
  if (Object.hasOwn(data, "id") || Object.keys(data).some((key) => key.startsWith("id.")))
    throw new OrmError("A store write takes its id separately");
  if (schema)
    checkWrite(
      { [schema.tb]: schema },
      schema.tb,
      { _content: data },
      kind === "create" ? "create" : "merge"
    );
}
function checkInput(schema, kind, data) {
  const descriptor = descriptorOf(schema);
  if (!descriptor) return;
  const operation = kind === "create" ? "create" : "merge";
  const codec = descriptor[operation];
  if (!codec || Exit2.isFailure(
    SchemaParser.decodeUnknownExit(EffectSchema.toType(codec), {
      onExcessProperty: "error"
    })(data)
  ))
    throw new OrmError(`Invalid generated ${operation} input`);
}
var TableWriter = class {
  constructor(tb, outbox, schema) {
    this.tb = tb;
    this.outbox = outbox;
    this.schema = schema;
  }
  #write(kind, input, data) {
    const id = recordFor(this.schema ?? { tb: this.tb }, input);
    if (kind !== "delete") {
      checkFields(this.schema, kind, data);
      checkInput(this.schema, kind, data);
    }
    const committed = this.outbox.enqueue({
      table: this.tb,
      id: id.id,
      kind,
      data
    });
    return { id, committed };
  }
  /**
   * For a table that accepts string keys the store can generate an id before
   * the database sees it. Other key types require an explicit id.
   */
  create(data, ...args) {
    return this.#write(
      "create",
      args[0]?.id === void 0 ? newId() : args[0].id,
      data
    );
  }
  /** Change fields of a record. Other fields are left as they are. */
  update(id, data) {
    return this.#write("update", id, data);
  }
  /** Delete a record. Deleting one that does not exist is not an error. */
  delete(id) {
    return this.#write("delete", id);
  }
};
function createStore(db, options) {
  return new Store(db, options);
}

export {
  memoryStorage,
  indexedDbStorage,
  applyOverlay,
  QueryStore,
  Store,
  TableWriter,
  createStore
};
