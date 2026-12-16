import {
  QueryDecodeError,
  applyContent,
  applyMerge,
  checkWrite,
  inputFor,
  isServerFailure,
  storeCreate,
  storeWrites
} from "./chunk-INCGMM6X.js";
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
} from "./chunk-6LJS2HJV.js";

// src/store/outbox-storage.ts
import { Effect } from "effect";
function memoryStorage() {
  const entries = /* @__PURE__ */ new Map();
  let last = 0;
  return {
    load: () => Promise.resolve([...entries].map(([seq, payload]) => ({ seq, payload }))),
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
      if (next === void 0) entries.delete(seq);
      else {
        last = Math.max(last, seq);
        entries.set(seq, next);
      }
      return Promise.resolve(true);
    }
  };
}
function indexedDbStorage(name = "surqlize-outbox") {
  if (!globalThis.navigator?.locks)
    throw new Error("IndexedDB outboxes require Web Locks in a secure context");
  const STORE = "ops";
  const open = Effect.runSync(
    Effect.cached(
      Effect.callback((resume) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resume(Effect.succeed(request.result));
        request.onerror = () => resume(Effect.fail(request.error));
      })
    )
  );
  const run = (mode, start) => Effect.runPromise(
    Effect.flatMap(
      open,
      (db) => Effect.callback((resume) => {
        const tx = db.transaction(STORE, mode);
        tx.oncomplete = () => resume(Effect.void);
        tx.onabort = () => resume(
          Effect.fail(
            tx.error ?? new DOMException("Outbox transaction aborted", "AbortError")
          )
        );
        start(tx.objectStore(STORE));
      })
    )
  );
  const append = async (payload, tail) => {
    let seq = 0;
    let replaced = false;
    await run("readwrite", (store) => {
      const request = tail ? store.openCursor(null, "prev") : store.openKeyCursor(null, "prev");
      request.onsuccess = () => {
        const row = request.result;
        if (tail && row?.key === tail.seq && "value" in row && row.value === tail.expected) {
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
      const rows = [];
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
    withClaim: async (id, work) => await navigator.locks.request(
      `surqlize:outbox:${name}:${id}`,
      { ifAvailable: true },
      async (lock) => lock ? work() : void 0
    ),
    put: (seq, payload) => run("readwrite", (store) => store.put(payload, seq)),
    remove: (seq) => run("readwrite", (store) => store.delete(seq)),
    compareAndSwap: async (seq, expected, next) => {
      let matched = false;
      await run("readwrite", (store) => {
        const request = store.openCursor(seq);
        request.onsuccess = () => {
          const row = request.result;
          matched = expected === void 0 ? row === null : row?.value === expected;
          if (!matched) return;
          if (next === void 0) store.delete(seq);
          else store.put(next, seq);
        };
      });
      return matched;
    }
  };
}

// src/store/outbox.ts
import { Deferred, Effect as Effect2, Exit, Stream, SubscriptionRef } from "effect";
import {
  deliveryOf,
  isSurrealError,
  isTransactionConflict,
  SurrealDecodeError
} from "surrealdb";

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
      table: value.table.name,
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

// src/store/identity.ts
import { DateTime as DateTime2, RecordId as RecordId2 } from "surrealdb";
function canonical(value) {
  if (typeof value === "number" && Number.isInteger(value))
    return BigInt(value);
  if (value instanceof Date) return new DateTime2(value);
  if (value instanceof RecordId2) {
    const record = value;
    return new RecordId2(record.table, canonical(record.id));
  }
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonical(Reflect.get(value, key))])
    );
  return value;
}
var sameId = (left, right) => encode(canonical(left)) === encode(canonical(right));
function recordKeyOf(id) {
  return String(
    id instanceof RecordId2 && typeof id.id === "object" ? canonical(id) : id
  );
}

// src/store/outbox-recovery.ts
import { RecordId as RecordId3 } from "surrealdb";
function fresh(operation, scope, phase = "ready") {
  return {
    version: 2,
    scope,
    phase,
    operation,
    operationId: crypto.randomUUID(),
    revision: crypto.randomUUID()
  };
}
function advance(row, phase, operation = row.operation) {
  return { ...row, phase, operation, revision: crypto.randomUUID() };
}
function validOp(value) {
  return typeof value === "object" && value !== null && "table" in value && typeof value.table === "string" && value.table.length > 0 && "id" in value && "kind" in value && (value.kind === "create" || value.kind === "update" || value.kind === "delete");
}
function validRow(value) {
  return typeof value === "object" && value !== null && "version" in value && value.version === 2 && "scope" in value && typeof value.scope === "string" && value.scope.length > 0 && "revision" in value && typeof value.revision === "string" && value.revision.length > 0 && "operationId" in value && typeof value.operationId === "string" && value.operationId.length > 0 && "phase" in value && typeof value.phase === "string" && [
    "ready",
    "retry",
    "sending",
    "legacy",
    "outcome-unknown",
    "invalid-result",
    "cleanup"
  ].includes(value.phase) && "operation" in value && validOp(value.operation);
}
function restore(payload, scope) {
  const row = decode(payload);
  if (validRow(row)) return row.scope === scope.key ? row : void 0;
  if (validOp(row) && !("version" in row)) {
    if (scope.legacy !== "review" || scope.current() !== scope.key)
      throw new Error(
        "Unscoped outbox entries require an explicit legacy owner review"
      );
    return fresh(row, scope.key, "legacy");
  }
  throw new Error("Invalid or unsupported outbox entry");
}
function issueFor(row) {
  const { operationId, revision, operation, phase } = row;
  if (phase === "ready" || phase === "retry") return;
  return {
    operationId,
    revision,
    operation: decode(encode(operation)),
    reason: phase === "sending" ? "outcome-unknown" : phase
  };
}
function checkResolution(record, result) {
  if (result.decision === "discard") return;
  if (result.decision === "not-applied") {
    if (record.phase === "invalid-result" || record.phase === "cleanup")
      throw new Error("A confirmed answer cannot be replayed");
    return;
  }
  const { table, id, kind } = record.operation;
  if (result.decision === "applied") {
    const { row } = result;
    if (kind === "delete" ? row === void 0 : typeof row === "object" && row !== null && "id" in row && row.id instanceof RecordId3 && row.id.table.name === table && sameId(row.id.id, id))
      return;
  }
  throw new Error("The resolution must match the pending record");
}
var active = /* @__PURE__ */ new WeakMap();
async function claim(storage, id, run) {
  if (storage.withClaim) return storage.withClaim(id, run);
  const held = active.get(storage) ?? /* @__PURE__ */ new Set();
  if (held.has(id)) return;
  active.set(storage, held);
  held.add(id);
  try {
    return await run();
  } finally {
    held.delete(id);
  }
}
async function replace(storage, seq, expected, next) {
  if (storage.compareAndSwap) {
    if (await storage.compareAndSwap(seq, expected, next)) return;
  } else if ((await storage.load()).some(
    (row) => row.seq === seq && row.payload === expected
  )) {
    if (next === void 0) await storage.remove(seq);
    else await storage.put(seq, next);
    return;
  }
  throw new Error("Outbox revision changed in another writer");
}

// src/store/state.ts
import { PubSub } from "effect";
var setNow = (ref, value) => {
  ref.value = value;
  PubSub.publishUnsafe(ref.pubsub, value);
};

// src/store/outbox.ts
function write(row, seq, payload = encode(row)) {
  return {
    seq,
    row,
    payload,
    view: decode(encode(row.operation)),
    waiters: [],
    busy: false
  };
}
function mayRetry(error) {
  const cause = error instanceof DOMException && error.name === "TimeoutError" ? error.cause : error;
  return isTransactionConflict(cause) || isSurrealError(cause) && deliveryOf(cause) === "never-sent";
}
function notify(listener) {
  try {
    listener();
  } catch (error) {
    try {
      if (typeof globalThis.reportError === "function")
        globalThis.reportError(error);
      else console.error("Surqlize outbox observer failed");
    } catch {
    }
  }
}
var sameRecord = (op, other) => op.table === other.table && sameId(op.id, other.id);
var owners = /* @__PURE__ */ new WeakMap();
var Outbox = class {
  constructor(deps) {
    this.deps = deps;
    if (!deps.outboxScope?.key.trim() || typeof deps.outboxScope.current !== "function")
      throw new Error(
        "A stable outboxScope key and current owner are required"
      );
    this.#scope = { ...deps.outboxScope };
    const existing = owners.get(deps.storage);
    this.#owners = existing ?? { shared: deps.storage.withClaim !== void 0 };
    if (existing && deps.storage.append && deps.storage.compareAndSwap)
      existing.shared = true;
    owners.set(deps.storage, this.#owners);
    this.ready = this.#load();
  }
  deps;
  #entries = [];
  #counter = 0;
  #state = Effect2.runSync(
    SubscriptionRef.make(Object.freeze([]))
  );
  #listeners = /* @__PURE__ */ new Set();
  #closed = Deferred.makeUnsafe();
  #scope;
  #owners;
  #running;
  #folding;
  #again = false;
  #generation = 0;
  #disposed = false;
  #loaded = false;
  #timer;
  #attempt = 0;
  ready;
  #current() {
    return this.#scope.current() === this.#scope.key;
  }
  getSnapshot = () => !this.#disposed && this.#current() ? SubscriptionRef.getUnsafe(this.#state) : empty;
  get changes() {
    return SubscriptionRef.changes(this.#state).pipe(
      Stream.map((rows) => !this.#disposed && this.#current() ? rows : empty),
      Stream.interruptWhen(Deferred.await(this.#closed))
    );
  }
  subscribe = (listener) => {
    if (this.#disposed) return () => {
    };
    const lease = () => listener();
    this.#listeners.add(lease);
    return () => {
      this.#listeners.delete(lease);
    };
  };
  forTable(table) {
    return this.getSnapshot().filter((op) => op.table === table);
  }
  /** A snapshot for independent readback. The revision is a one-use decision. */
  unresolved = () => !this.#disposed && this.#current() ? this.#entries.flatMap((entry) => {
    const issue = entry.busy || entry.saving !== void 0 ? void 0 : issueFor(entry.row);
    return issue ? [issue] : [];
  }) : [];
  /** Resolve only the observed revision. Applications must establish non-delivery
   * independently before choosing to send an operation again. */
  resolve = async (issue, result) => {
    await this.ready;
    const entry = this.#entries.find(
      (e) => e.row.operationId === issue.operationId
    );
    if (!entry || entry.busy || entry.saving !== void 0 || entry.row.revision !== issue.revision || !issueFor(entry.row))
      throw new Error("Stale outbox resolution");
    entry.busy = true;
    try {
      const changed = await claim(
        this.deps.storage,
        entry.row.operationId,
        async () => {
          if (!this.#current() || this.#disposed)
            throw new Error("Outbox scope changed");
          checkResolution(entry.row, result);
          if (result.decision === "not-applied")
            await this.#transition(entry, "retry");
          else if (result.decision === "applied") {
            const decoded = this.deps.readback ? this.deps.readback(entry.row.operation, result.row) : result.row;
            checkResolution(entry.row, { decision: "applied", row: decoded });
            await this.#finish(entry, Exit.succeed(decoded));
          } else
            await this.#finish(
              entry,
              Exit.fail(new Error("Outbox write discarded"))
            );
          return true;
        }
      );
      if (!changed) throw new Error("Outbox operation is still active");
    } finally {
      entry.busy = false;
      this.#changed();
    }
    await this.flush();
  };
  enqueue(op) {
    return Effect2.runPromise(this.enqueueEffect(op));
  }
  enqueueEffect(op) {
    let copy;
    try {
      copy = decode(encode(op));
    } catch (error) {
      return Effect2.fail(error);
    }
    if (!this.#loaded)
      return Effect2.andThen(
        Effect2.tryPromise({ try: () => this.ready, catch: (error) => error }),
        () => this.#append(copy)
      );
    return this.#append(copy);
  }
  #append(op) {
    if (this.#disposed || !this.#current())
      return Effect2.fail(new Error("Outbox scope changed"));
    const waiter = Deferred.makeUnsafe();
    const previous = this.#mergeTarget(op);
    const target = this.#owners.shared ? void 0 : previous;
    const tail = this.#owners.shared ? previous : void 0;
    const entry = target ?? write(fresh(op, this.#scope.key), ++this.#counter);
    if (target)
      entry.view = { ...entry.view, data: { ...entry.view.data, ...op.data } };
    else this.#entries.push(entry);
    if (tail) entry.behind = tail;
    entry.waiters.push(waiter);
    const save = this.#save(entry, op, !!target, tail).then(
      (folded) => {
        if (this.#folding === save) this.#folding = void 0;
        if (entry.saving === save) delete entry.saving;
        if (folded) this.#changed();
        else this.#generation++;
        if (!this.#disposed && this.deps.onWrite)
          notify(() => {
            if (this.#current()) this.deps.onWrite?.();
          });
        void this.flush();
      },
      (error) => {
        if (this.#folding === save) this.#folding = void 0;
        entry.waiters = entry.waiters.filter((w) => w !== waiter);
        if (!target) this.#entries = this.#entries.filter((e) => e !== entry);
        if (entry.saving === save) {
          delete entry.saving;
          entry.view = decode(encode(entry.row.operation));
        }
        this.#changed();
        Deferred.doneUnsafe(waiter, Exit.fail(error));
        void this.flush();
      }
    );
    if (tail || this.#folding !== void 0) this.#folding = save;
    entry.saving = save;
    this.#changed();
    return Deferred.await(waiter);
  }
  async #save(entry, op, merge, tail) {
    const storage = this.deps.storage;
    const pending = this.#folding ?? tail?.saving;
    if (pending !== void 0) await pending;
    const behind = entry.behind;
    delete entry.behind;
    if (behind === "committed") return;
    if (tail) {
      const folded = await this.#tryFold(entry, tail);
      if (folded !== void 0) return folded;
    }
    if (!merge) {
      if (storage.append) entry.seq = await storage.append(entry.payload);
      else await storage.put(entry.seq, entry.payload);
      return;
    }
    if (entry.saving !== void 0) await entry.saving;
    if (!this.#entries.includes(entry))
      throw new Error("Earlier write was not stored");
    const previous = entry.row.operation;
    const next = { ...previous, data: { ...previous.data, ...op.data } };
    await this.#transition(entry, "ready", next);
  }
  async #tryFold(entry, tail) {
    const storage = this.deps.storage;
    if (!storage.appendOrReplace || tail.busy || !this.#entries.includes(tail) || tail.row.phase !== "ready")
      return;
    const { edits, folded } = this.#replacement(entry, tail);
    const append = storage.appendOrReplace.bind(storage);
    const result = await claim(
      storage,
      tail.row.operationId,
      () => this.#disposed || !this.#current() ? Promise.resolve(void 0) : append(entry.payload, {
        seq: tail.seq,
        expected: tail.payload,
        replacement: folded.payload
      })
    );
    if (result) {
      if (result.replaced) this.#committedEdits(tail, edits, folded);
      else entry.seq = result.seq;
      return result.replaced;
    }
  }
  // The first edit takes its usual place. Only admit followers already
  // waiting behind it in this queue. Check every intermediate payload:
  // a larger edit must not spend the preceding caller's quota, and a
  // smaller one must not hide an oversized intermediate write.
  #replacement(first, tail) {
    const previous = tail.row.operation;
    const edits = [first];
    const operation = {
      ...previous,
      data: { ...previous.data, ...first.row.operation.data }
    };
    const row = advance(tail.row, "ready", operation);
    let payload = encode(row);
    if (this.deps.storage.groupPendingEdits) {
      const encoder = new TextEncoder();
      const size = encoder.encode(payload).length;
      const fields = Object.keys(operation.data).length;
      let index = this.#entries.indexOf(first);
      while (edits.length < 32) {
        const next = this.#entries[++index];
        if (!next || next.behind !== edits.at(-1)) break;
        const data = { ...operation.data, ...next.row.operation.data };
        if (Object.keys(data).length !== fields) break;
        const candidate = encode({ ...row, operation: { ...operation, data } });
        if (candidate.length !== payload.length || encoder.encode(candidate).length !== size)
          break;
        operation.data = data;
        payload = candidate;
        edits.push(next);
      }
    }
    return { edits, folded: write(row, tail.seq, payload) };
  }
  #committedEdits(tail, edits, folded) {
    const last = edits[edits.length - 1];
    const retired = /* @__PURE__ */ new Set([tail, ...edits]);
    retired.delete(last);
    last.seq = folded.seq;
    last.row = folded.row;
    last.payload = folded.payload;
    last.view = folded.view;
    const waiters = tail.waiters;
    for (const edit of edits) {
      for (const waiter of edit.waiters) waiters.push(waiter);
      if (edit.behind) edit.behind = "committed";
    }
    last.waiters = waiters;
    this.#entries = this.#entries.filter((e) => !retired.has(e));
  }
  #mergeTarget(op) {
    if (op.kind !== "update" || this.#owners.shared && (!this.deps.storage.appendOrReplace || !this.deps.storage.append || !this.deps.storage.withClaim || !this.deps.storage.compareAndSwap) || this.deps.canFold?.(op.table) === false)
      return;
    const entry = this.#owners.shared ? this.#entries.at(-1) : this.#entries.findLast((e) => sameRecord(e.row.operation, op));
    if (this.#owners.shared && (!entry?.waiters.length || !sameRecord(entry.row.operation, op)))
      return;
    return entry && !entry.busy && entry.row.phase === "ready" && entry.row.operation.kind !== "delete" ? entry : void 0;
  }
  async #load() {
    await this.#refresh();
    this.#loaded = true;
    this.#changed();
    void this.flush();
  }
  async #read() {
    const { storage } = this.deps;
    const rows = await storage.load();
    const saved = /* @__PURE__ */ new Map();
    const positions = /* @__PURE__ */ new Set();
    for (const { seq, payload } of rows) {
      if (this.#disposed) break;
      if (!Number.isSafeInteger(seq) || seq < 1 || positions.has(seq))
        throw new Error("Invalid outbox sequence");
      positions.add(seq);
      this.#counter = Math.max(this.#counter, seq);
      const row = restore(payload, this.#scope);
      if (!row) continue;
      if (saved.has(row.operationId))
        throw new Error("Duplicate outbox operation");
      let value = payload;
      if (row.phase === "legacy" && encode(row) !== payload) {
        value = encode(row);
        await replace(storage, seq, payload, value);
      }
      saved.set(row.operationId, write(row, seq, value));
    }
    return saved;
  }
  async #refresh() {
    const generation = this.#generation;
    const saved = await this.#read();
    if (this.#disposed) return false;
    if (generation !== this.#generation) {
      this.#again = true;
      return false;
    }
    const entries = [];
    for (const local of this.#entries) {
      const next = saved.get(local.row.operationId);
      saved.delete(local.row.operationId);
      if (local.saving !== void 0 || local.busy || local.payload === next?.payload)
        entries.push(local);
      else if (next) entries.push({ ...next, waiters: local.waiters });
      else
        for (const waiter of local.waiters)
          Deferred.doneUnsafe(
            waiter,
            Exit.fail(
              new Error(
                "Another owner settled the outbox write. Check its result."
              )
            )
          );
    }
    entries.push(...saved.values());
    entries.sort((a, b) => a.seq - b.seq);
    const changed = entries.length !== this.#entries.length || entries.some((entry, i) => entry !== this.#entries[i]);
    this.#entries = entries;
    if (changed) this.#changed();
    return true;
  }
  #changed() {
    if (this.#disposed) return;
    this.#generation++;
    setNow(this.#state, Object.freeze(this.#entries.map((e) => e.view)));
    for (const listener of [...this.#listeners]) {
      if (this.#disposed) break;
      notify(listener);
    }
  }
  #online() {
    return !this.#disposed && this.#current() && this.deps.isOnline();
  }
  /** Refresh shared storage and drain eligible writes. */
  flush = () => {
    if (!this.#loaded || this.#disposed) return Promise.resolve();
    if (this.#running !== void 0) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#drain().catch(() => this.#scheduleRetry()).finally(() => {
      this.#running = void 0;
      if (this.#again) void this.flush();
    });
    return this.#running;
  };
  get flushEffect() {
    return Effect2.promise(this.flush);
  }
  async #drain() {
    this.#again = false;
    if (!this.#online() || this.#folding !== void 0) return;
    clearTimeout(this.#timer);
    this.#timer = void 0;
    if (this.#owners.shared && !await this.#refresh()) return;
    const held = [];
    for (const entry of [...this.#entries]) {
      if (!this.#online() || this.#folding !== void 0 || entry.saving !== void 0)
        break;
      const op = entry.row.operation;
      if (entry.busy || entry.row.phase !== "ready" && entry.row.phase !== "retry" || held.some((other) => sameRecord(op, other))) {
        held.push(op);
        continue;
      }
      if (!await this.#trySend(entry)) held.push(op);
    }
  }
  async #trySend(entry) {
    entry.busy = true;
    try {
      const sent = await claim(
        this.deps.storage,
        entry.row.operationId,
        () => this.#send(entry)
      );
      if (sent === void 0) this.#scheduleRetry();
      return sent;
    } finally {
      entry.busy = false;
      if (this.#entries.includes(entry) && issueFor(entry.row)) this.#changed();
    }
  }
  async #transition(entry, phase, operation = entry.row.operation) {
    const row = advance(entry.row, phase, operation);
    const payload = encode(row);
    await replace(this.deps.storage, entry.seq, entry.payload, payload);
    entry.row = row;
    entry.payload = payload;
    this.#generation++;
  }
  async #send(entry) {
    await this.#transition(entry, "sending");
    if (!this.#online()) {
      await this.#transition(entry, "retry");
      return false;
    }
    let row;
    try {
      const result = this.deps.send(entry.row.operation);
      row = await (Effect2.isEffect(result) ? Effect2.runPromise(result) : result);
    } catch (error) {
      if (error instanceof SurrealDecodeError || error instanceof QueryDecodeError)
        await this.#transition(entry, "invalid-result");
      else if (this.deps.isPermanent(error))
        return this.#finish(entry, Exit.fail(error));
      else if (mayRetry(error)) {
        await this.#transition(entry, "retry");
        this.#scheduleRetry();
      } else await this.#transition(entry, "outcome-unknown");
      return false;
    }
    this.#attempt = 0;
    return this.#finish(entry, Exit.succeed(row));
  }
  async #finish(entry, outcome) {
    if (entry.row.phase !== "cleanup" && (entry.row.phase === "sending" || Exit.isSuccess(outcome)))
      await this.#transition(entry, "cleanup");
    await replace(this.deps.storage, entry.seq, entry.payload, void 0);
    this.#entries = this.#entries.filter((e) => e !== entry);
    if (!this.#current())
      outcome = Exit.fail(
        new Error("Outbox scope changed before acknowledgement")
      );
    if (Exit.isSuccess(outcome)) {
      try {
        this.deps.acknowledge(entry.row.operation, outcome.value);
      } catch (error) {
        outcome = Exit.fail(error);
      }
    }
    this.#changed();
    for (const waiter of entry.waiters) Deferred.doneUnsafe(waiter, outcome);
    return true;
  }
  #scheduleRetry() {
    if (this.#disposed || this.#timer) return;
    const { minMs, maxMs } = this.deps.retry;
    this.#timer = setTimeout(
      () => {
        this.#timer = void 0;
        void this.flush();
      },
      Math.min(maxMs, minMs * 2 ** this.#attempt++)
    );
  }
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    clearTimeout(this.#timer);
    this.#timer = void 0;
    Deferred.doneUnsafe(this.#closed, Exit.void);
    setNow(this.#state, empty);
    for (const listener of this.#listeners) notify(listener);
    this.#listeners.clear();
  }
};
var empty = Object.freeze([]);

// src/store/overlay.ts
import { RecordId as RecordId4 } from "surrealdb";
function applyOverlay(rows, ops, keyOf2, insert, stays = () => true) {
  return applyOverlayWithMaterializer(
    rows,
    ops,
    keyOf2,
    insert,
    stays,
    void 0,
    String
  );
}
function applyOverlayWithMaterializer(rows, ops, keyOf2, insert, stays = () => true, materializer, keyOfId = recordKeyOf) {
  if (ops.length === 0) return rows;
  const map = /* @__PURE__ */ new Map();
  for (const row of rows) map.set(keyOf2(row) ?? /* @__PURE__ */ Symbol(), row);
  for (const op of ops) applyOp(map, op, insert, stays, keyOfId, materializer);
  return [...map.values()];
}
function applyOp(map, op, insert, stays, keyOfId, materializer) {
  const id = new RecordId4(op.table, op.id);
  const key = keyOfId(id);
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
import { Cause, Deferred as Deferred2, Effect as Effect3, Exit as Exit2, Stream as Stream2, SubscriptionRef as SubscriptionRef2 } from "effect";
var sourcesOf = (deps) => ({
  fetch: Effect3.tryPromise({
    try: (signal) => deps.fetch(signal),
    catch: (error) => error
  }),
  live: (handler, observe2) => Effect3.tryPromise({
    try: () => deps.live(handler, observe2),
    catch: (error) => error
  })
});
var LOADING = Object.freeze({ status: "loading" });
function observe(publication) {
  const { snapshot } = publication;
  if (!publication.read && snapshot.status === "success") {
    Object.freeze(snapshot.data);
    publication.read = true;
  }
  return snapshot;
}
var INITIAL = { snapshot: LOADING, read: true };
var QueryStore = class {
  /** The snapshot: a new one is set whenever it changes. */
  #state = Effect3.runSync(SubscriptionRef2.make(INITIAL));
  #listeners = /* @__PURE__ */ new Set();
  // Map insertion order is the order of the dense row array. Each key
  // keeps its original slot until we renumber the surviving keys.
  #byKey = /* @__PURE__ */ new Map();
  #next = 0;
  #front = 0;
  #gaps;
  /** At most one marker per pending key, regardless of notification volume. */
  #pending = /* @__PURE__ */ new Map();
  #sources;
  #running = false;
  /** The live query could not be registered, so the store is not running. */
  #failedToStart = false;
  #stopLive;
  #stopConnection;
  #stopOverlay;
  /** The current rows in arrival order, before pending writes or sorting. */
  #base = [];
  #idle;
  #debounce;
  /** There is no ordering cursor between a read and a live event. Keep a
   * single invalidation bit in place of an unbounded event buffer. */
  #reading = false;
  #read;
  #offline = false;
  #awaitGap = false;
  #retired = false;
  #closed = Deferred2.makeUnsafe();
  #dirty = false;
  #stale = false;
  #refreshError;
  #reason = "refresh";
  /** Distinguishes a load that was superseded by a restart. */
  #epoch = 0;
  #deps;
  constructor(deps, sources) {
    this.#deps = deps;
    this.#sources = sources ?? sourcesOf(deps);
    deps.registerStop?.(() => this.#retire());
  }
  /** The table this query reads. */
  get table() {
    return this.#deps.table;
  }
  /** Subscribe to changes of the snapshot. Returns a function that unsubscribes. */
  subscribe = (listener) => {
    if (!this.#active()) return () => {
    };
    const lease = () => listener();
    this.#listeners.add(lease);
    clearTimeout(this.#idle);
    this.#idle = void 0;
    if (!this.#running) Effect3.runFork(this.#start());
    return () => {
      if (!this.#listeners.delete(lease)) return;
      if (this.#listeners.size === 0) this.#scheduleStop();
    };
  };
  /** The current snapshot. The same object is returned until something changes. */
  getSnapshot = () => this.#active() ? observe(SubscriptionRef2.getUnsafe(this.#state)) : LOADING;
  // Checking readiness must not freeze a publication that no reader saw.
  #hasData() {
    return this.#active() && SubscriptionRef2.getUnsafe(this.#state).snapshot.status === "success";
  }
  #active() {
    if (!this.#retired && this.#deps.active?.() === false) this.#retire();
    return !this.#retired;
  }
  #retire() {
    if (this.#retired) return;
    this.#retired = true;
    Deferred2.doneUnsafe(this.#closed, Exit2.void);
    this.#stop();
    for (const listener of this.#listeners) listener();
    this.#listeners.clear();
  }
  /**
   * The snapshots, as a `Stream`: the current one, then each new one. Running
   * it subscribes, which starts the query; ending it unsubscribes, and the
   * query stops once nothing else holds it.
   */
  changes = Stream2.unwrap(
    Effect3.as(
      Effect3.acquireRelease(
        Effect3.sync(() => this.subscribe(() => {
        })),
        (unsubscribe) => Effect3.sync(unsubscribe)
      ),
      SubscriptionRef2.changes(this.#state).pipe(
        Stream2.map(observe),
        Stream2.interruptWhen(Deferred2.await(this.#closed))
      )
    )
  );
  /**
   * Run the query again now and replace the result with what it returns. A
   * query that failed to start has no live subscription yet, so it is started
   * again instead.
   */
  refetch() {
    return Effect3.runPromise(this.refetchEffect);
  }
  /** {@link refetch}, as an Effect. */
  get refetchEffect() {
    return Effect3.suspend(
      () => this.#failedToStart ? this.#start() : this.#load()
    );
  }
  #publish(next, read = false) {
    if (!this.#active()) return;
    setNow(this.#state, { snapshot: next, read });
    for (const listener of [...this.#listeners]) listener();
  }
  // Keep direct rows dense so publishing copies the array without walking
  // the map. Replacing a duplicate keeps its first position, as Map.set does.
  #setRow(key, row) {
    const slot = this.#byKey.get(key);
    if (slot !== void 0) {
      this.#base[this.#index(slot)] = row;
      return;
    }
    if (this.#next >= 2 ** 32 || this.#gaps?.full(this.#next)) {
      this.#clearIndex();
      for (const id of this.#byKey.keys()) this.#byKey.set(id, this.#next++);
    }
    this.#byKey.set(key, this.#next++);
    this.#base.push(row);
  }
  #index(slot) {
    return slot - this.#front - (this.#gaps?.before(slot) ?? 0);
  }
  #deleteRow(key) {
    if (this.#deps.mode === "refetch") {
      this.#base = this.#base.filter((row) => this.#deps.keyOf(row) !== key);
      return;
    }
    const slot = this.#byKey.get(key);
    if (slot === void 0) return;
    if (this.#base.length === 1) {
      this.#clearRows();
      return;
    }
    this.#byKey.delete(key);
    const index = this.#index(slot);
    if (index === 0) {
      this.#front++;
      this.#base.shift();
    } else if (slot === this.#next - 1) {
      this.#next--;
      this.#base.pop();
    } else {
      this.#gaps ??= new DeletedSlots(this.#front, this.#base.length);
      this.#gaps.remove(slot);
      this.#base.splice(index, 1);
    }
  }
  #clearRows() {
    this.#base = [];
    this.#byKey.clear();
    this.#clearIndex();
  }
  #clearIndex() {
    this.#gaps = void 0;
    this.#front = 0;
    this.#next = 0;
  }
  /** Publish the result, with the pending writes applied on top of it. */
  #publishView() {
    const direct = this.#deps.mode === "direct";
    let data = [...this.#base];
    if (this.#deps.overlay) data = [...this.#deps.overlay.apply(data, direct)];
    if (this.#deps.sort) data.sort(this.#deps.sort);
    this.#publish(
      Object.freeze({
        status: "success",
        data,
        stale: this.#stale,
        ...this.#stale && { reason: this.#reason },
        ...this.#refreshError !== void 0 && { error: this.#refreshError }
      })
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
  acknowledge(change) {
    const observation = this.#pending.get(change.key);
    this.#pending.delete(change.key);
    if (this.#running && (this.#deps.mode === "refetch" || !this.#deps.overlay?.pendingKeys || observation === "read" || observation === "live")) {
      if (!this.#offline) {
        this.#stale = true;
        this.#reason = "refresh";
      }
      this.#scheduleRefetch();
    } else if (this.#read) this.#dirty = true;
    if (observation === "live") return;
    if (change.row === void 0) {
      this.#deleteRow(change.key);
      return;
    }
    const row = change.row;
    if (this.#deps.mode === "direct") {
      this.#setRow(change.key, row);
      return;
    }
    const member = this.#deps.membership?.(row);
    const present = this.#base.some((r) => this.#deps.keyOf(r) === change.key);
    if (member === false) {
      this.#deleteRow(change.key);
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
    if (this.#deps.membership || this.#deps.storeRow === "whole") return row;
    if (this.#deps.storeRow === "fetched") return held;
    if (this.#deps.projection) {
      const fields = new Map(Object.entries(held));
      for (const [alias, source] of this.#deps.projection) {
        if (Object.hasOwn(row, source))
          fields.set(alias, row[source]);
        else fields.delete(alias);
      }
      return Object.fromEntries(fields);
    }
    if (this.#deps.storeRow === "projected") return held;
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
    return Effect3.suspend(() => {
      if (!this.#active() || this.#running || !this.#listeners.size)
        return Effect3.void;
      this.#deps.onStart?.();
      this.#running = true;
      this.#failedToStart = false;
      const epoch = ++this.#epoch;
      const active2 = () => epoch === this.#epoch && this.#active();
      this.#stopConnection = this.#deps.onConnection?.((signal) => {
        if (active2()) this.#onConnection(signal);
      });
      return this.#sources.live(
        (message) => {
          if (active2()) this.#onMessage(message);
        },
        (signal) => {
          if (active2()) this.#signal(signal);
        }
      ).pipe(
        Effect3.flatMap((stop) => {
          if (!active2()) {
            stop();
            return Effect3.void;
          }
          this.#stopLive = stop;
          this.#trackPending();
          this.#stopOverlay = this.#deps.overlay?.subscribe(() => {
            if (!active2()) return;
            this.#trackPending();
            if (this.#hasData()) this.#publishView();
          });
          return this.#load();
        }),
        Effect3.catchCause(
          (cause) => Effect3.sync(() => {
            if (epoch !== this.#epoch) return;
            this.#terminate("source", Cause.squash(cause));
          })
        )
      );
    });
  }
  // Index only when the queue changes. Notifications need one key lookup,
  // and a failed or discarded write leaves no marker behind.
  #trackPending() {
    if (this.#deps.mode !== "direct" || !this.#deps.overlay?.pendingKeys)
      return;
    const previous = this.#pending;
    this.#pending = /* @__PURE__ */ new Map();
    for (const key of this.#deps.overlay.pendingKeys())
      this.#pending.set(key, previous.get(key) ?? "waiting");
  }
  #load() {
    return Effect3.suspend(() => {
      if (!this.#active() || !this.#running || this.#offline || this.#awaitGap || !this.#stopLive)
        return Effect3.void;
      if (this.#read) return Deferred2.await(this.#read);
      clearTimeout(this.#debounce);
      this.#debounce = void 0;
      const read = Deferred2.makeUnsafe();
      this.#read = read;
      const next = this.#readUntilCurrent(read);
      return Effect3.ensuring(
        Effect3.raceFirst(next, Deferred2.await(read)),
        Effect3.sync(() => {
          if (this.#read === read) this.#releaseRead();
        })
      );
    });
  }
  /** Only the installed reader may publish or start a follow-up read. */
  #readUntilCurrent(read) {
    this.#dirty = false;
    this.#reading = true;
    return Effect3.flatMap(Effect3.exit(this.#sources.fetch), (result) => {
      if (read !== this.#read || !this.#active()) return Effect3.void;
      this.#reading = false;
      if (!this.#dirty) {
        if (Exit2.isSuccess(result)) this.#accept(result.value);
        else this.#failLoad(Cause.squash(result.cause));
      }
      return this.#dirty && this.#read === read ? this.#readUntilCurrent(read) : Effect3.void;
    });
  }
  #releaseRead() {
    const read = this.#read;
    this.#read = void 0;
    this.#reading = false;
    if (read) Deferred2.doneUnsafe(read, Exit2.void);
  }
  /** Publish only after a read whose snapshot boundary was quiet. */
  #accept(rows) {
    this.#stale = false;
    this.#refreshError = void 0;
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
  #failLoad(error) {
    const snapshot = this.getSnapshot();
    if (snapshot.status === "success") {
      this.#refreshError = error;
      this.#publishStale("refresh");
    } else
      this.#publish(
        Object.freeze({
          status: "error",
          error,
          ...snapshot.status === "error" && snapshot.data && { data: snapshot.data, stale: true }
        })
      );
  }
  #publishStale(reason) {
    this.#stale = true;
    this.#reason = reason;
    const snapshot = this.getSnapshot();
    if (snapshot.status !== "success") return;
    if (reason === "gap" && snapshot.stale && snapshot.reason === reason)
      return;
    this.#publish(
      Object.freeze({
        status: "success",
        data: snapshot.data,
        stale: true,
        reason,
        ...this.#refreshError !== void 0 && { error: this.#refreshError }
      }),
      true
      // getSnapshot already froze the shared rows.
    );
  }
  #terminate(reason, error) {
    const snapshot = this.getSnapshot();
    this.#stopSources();
    this.#failedToStart = true;
    this.#publish(
      Object.freeze({
        status: "error",
        reason,
        error,
        ...snapshot.status !== "loading" && snapshot.data && { data: snapshot.data, stale: true }
      })
    );
  }
  #signal(signal) {
    if (signal.reason !== "gap") {
      this.#terminate(
        signal.reason,
        "error" in signal ? signal.error : new Error("The live subscription ended")
      );
      return;
    }
    this.#awaitGap = false;
    this.#publishStale("gap");
    if (this.#offline) return;
    this.#scheduleRefetch();
  }
  #onMessage(message) {
    if (message.action === "KILLED") {
      this.#terminate(
        "killed",
        new Error("The live subscription was killed by the server")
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
    if (this.#reading || !this.#hasData()) {
      this.#scheduleRefetch();
      return;
    }
    if (message.action === "DELETE") this.#deleteRow(key);
    else this.#setRow(key, message.value);
    this.#publishView();
  }
  #scheduleRefetch() {
    if (this.#read) {
      this.#dirty = true;
      return;
    }
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => {
      this.#debounce = void 0;
      Effect3.runFork(this.#load());
    }, this.#deps.debounceMs);
  }
  #onConnection(signal) {
    if (signal === "disconnected") {
      this.#offline = true;
      this.#awaitGap = !!this.#stopLive && !!this.#deps.managedRestart;
      this.#releaseRead();
      this.#publishStale("disconnected");
    } else if (this.#offline) {
      this.#offline = false;
      if (!this.#awaitGap) Effect3.runFork(this.#load());
    }
  }
  #scheduleStop() {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => this.#stop(), this.#deps.idleMs);
  }
  #stop() {
    clearTimeout(this.#idle);
    this.#idle = void 0;
    this.#stopSources();
    this.#clearRows();
    this.#pending.clear();
    this.#refreshError = void 0;
    this.#stale = false;
    setNow(this.#state, INITIAL);
    this.#deps.onDispose?.();
  }
  #stopSources() {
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
    this.#releaseRead();
    this.#dirty = false;
    this.#offline = false;
    this.#awaitGap = false;
  }
};
var DeletedSlots = class {
  #first;
  #masks;
  #counts;
  constructor(first, rows) {
    this.#first = first;
    const words = Math.ceil(rows * 2 / 32);
    this.#masks = new Uint32Array(words);
    this.#counts = new Uint32Array(words + 1);
  }
  full(slot) {
    return slot - this.#first >= this.#masks.length * 32;
  }
  remove(slot) {
    const local = slot - this.#first;
    const word = local >>> 5;
    this.#masks[word] = this.#masks[word] | 1 << (local & 31);
    for (let i = word + 1; i < this.#counts.length; i += i & -i) {
      this.#counts[i] = this.#counts[i] + 1;
    }
  }
  before(slot) {
    const local = slot - this.#first;
    const word = local >>> 5;
    let count = 0;
    for (let i = word; i > 0; i &= i - 1) count += this.#counts[i];
    let bits = this.#masks[word] & (1 << (local & 31)) - 1;
    while (bits) {
      bits &= bits - 1;
      count++;
    }
    return count;
  }
};

// src/store/store.ts
import {
  Deferred as Deferred3,
  Effect as Effect4,
  Schema as EffectSchema,
  Exit as Exit3,
  Fiber,
  SchemaParser,
  Stream as Stream3
} from "effect";
import {
  isTransactionConflict as isTransactionConflict2,
  RecordId as RecordId6,
  SurrealEncodeError,
  toSurqlString
} from "surrealdb";

// src/store/match.ts
import { RecordId as RecordId5 } from "surrealdb";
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
  if (a instanceof RecordId5 && b instanceof RecordId5)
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
      const following = Effect4.runFork(
        followStatus(source, (happened) => {
          if (happened === event) listener();
        })
      );
      return () => {
        Effect4.runFork(Fiber.interrupt(following));
      };
    }
  };
}
var followStatus = (source, onEvent) => Stream3.fromAsyncIterable(source.statusChanges(), (error) => error).pipe(
  Stream3.drop(1),
  Stream3.runForEach(
    (status) => Effect4.sync(() => {
      if (status !== "connecting")
        onEvent(status === "closed" ? "disconnected" : status);
    })
  ),
  // The stream ends when the subscription is stopped or the client closes.
  Effect4.ignore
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
function writeKey(op) {
  return recordKeyOf(new RecordId6(op.table, op.id));
}
function recordKey(row) {
  const id = row?.id;
  return id === void 0 || id === null ? void 0 : recordKeyOf(id);
}
var Store = class {
  constructor(db, options = {}) {
    this.db = db;
    this.#scope = options.outboxScope && { ...options.outboxScope };
    this.#idleMs = options.idleMs ?? 100;
    this.#debounceMs = options.debounceMs ?? 20;
    const candidate = options.connection ?? db.surreal;
    this.#managedRestart = !options.connection && isStatusSource(candidate);
    this.#connection = isConnectionEvents(candidate) ? candidate : isStatusSource(candidate) ? statusEvents(candidate) : void 0;
    this.#gate = options.gate;
    this.#gateOpen = options.gate === void 0;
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
        if (op.kind === "delete") return void 0;
        const db2 = this.db;
        this.#writeTable(op.table);
        const [record] = db2.select(op.table).parseResult([row]);
        return record;
      },
      // A write that lost a race with another one was not applied, and sending it
      // again cannot count it twice, so it is not a refusal. Only a server that
      // reports the conflict in a structured way (3.1.0 or later) is recognised.
      isPermanent: (error) => !isTransactionConflict2(error) && (isServerFailure(error) || error instanceof OrmError || error instanceof TypeParseError || error instanceof SurrealEncodeError),
      isOnline: () => (this.#connection === void 0 || this.#online) && this.#gateOpen,
      onWrite: () => {
        if (!this.#gateOpen) Effect4.runFork(Effect4.ignore(this.#open()));
      },
      retry: {
        minMs: options.retry?.minMs ?? 500,
        maxMs: options.retry?.maxMs ?? 3e4
      }
    });
    this.pending = this.#outbox;
    this.ready = this.#outbox.ready;
    this.#watchConnection();
    this.#watchLifetime(options.lifetime);
  }
  db;
  // Strong references exist only while a query owns resources. A UI may
  // keep a handle through an idle stop and remount it much later.
  #stores = /* @__PURE__ */ new Map();
  #cache = /* @__PURE__ */ new Map();
  #forget = new FinalizationRegistry((key) => {
    if (!this.#cache.get(key)?.deref()) this.#cache.delete(key);
  });
  #listeners = /* @__PURE__ */ new Set();
  #connectionEpoch = 0;
  #scope;
  #managedRestart;
  #sortIds = /* @__PURE__ */ new WeakMap();
  #sortId = 0;
  #disposed = false;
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
  #watchLifetime(lifetime) {
    if (lifetime?.aborted) this.dispose();
    else if (lifetime) {
      const stop = () => this.dispose();
      lifetime.addEventListener("abort", stop, { once: true });
      this.#unwatch.push(() => lifetime.removeEventListener("abort", stop));
    }
  }
  #online = true;
  #unwatch = [];
  /** Keep track of the connection, and send waiting writes when it returns. */
  #watchConnection() {
    const connection = this.#connection;
    if (!connection) return;
    this.#unwatch.push(
      connection.subscribe("connected", () => {
        this.#online = true;
        const epoch = ++this.#connectionEpoch;
        Effect4.runFork(
          Effect4.ensuring(
            this.#outbox.flushEffect,
            Effect4.sync(() => {
              if (epoch === this.#connectionEpoch)
                for (const notify2 of this.#listeners) notify2("connected");
            })
          )
        );
      })
    );
    for (const event of ["reconnecting", "disconnected"]) {
      this.#unwatch.push(
        connection.subscribe(event, () => {
          this.#online = false;
          this.#connectionEpoch++;
          for (const notify2 of this.#listeners) notify2("disconnected");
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
   * The pending view becomes empty. Stored entries survive disposal.
   * A new owner of the same queue must
   * reconcile any uncertain outcomes before the affected records can advance.
   */
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#connectionEpoch++;
    for (const off of this.#unwatch) off();
    this.#unwatch = [];
    this.#outbox.dispose();
    for (const stop of [...this.#stores.values()]) stop();
    this.#cache.clear();
  }
  #leases = /* @__PURE__ */ new Set();
  /** Dispose immediately and wait for every outstanding live registration to close. */
  async close() {
    this.dispose();
    await Promise.all(this.#leases);
  }
  async #watch(open) {
    let release;
    const lease = new Promise((done) => {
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
          finish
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
  #open() {
    return Effect4.suspend(() => {
      if (this.#gateOpen) return Effect4.void;
      if (this.#opening === void 0) {
        const opening = Deferred3.makeUnsafe();
        this.#opening = opening;
        const gate = this.#gate;
        Effect4.runFork(
          Effect4.tryPromise({
            try: () => gate?.() ?? Promise.resolve(),
            catch: (error) => error
          }).pipe(
            Effect4.exit,
            Effect4.flatMap(
              (exit) => Effect4.sync(() => {
                this.#opening = void 0;
                if (Exit3.isSuccess(exit)) {
                  this.#gateOpen = true;
                  Effect4.runFork(this.#outbox.flushEffect);
                }
                Deferred3.doneUnsafe(opening, exit);
              })
            )
          )
        );
      }
      return Deferred3.await(this.#opening);
    });
  }
  /** `run`, after the gate has opened. Not wrapped at all when there is no gate. */
  #gated(run) {
    const ready = Effect4.suspend(
      () => this.#disposed || this.#scope && this.#scope.current() !== this.#scope.key ? Effect4.fail(new OrmError("Store installation is no longer active")) : run
    );
    if (!this.#gate) return ready;
    return Effect4.andThen(this.#open(), ready);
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
    const built = Effect4.try({
      try: () => {
        const query = this.#writeQuery(op);
        storeWrites.add(query);
        return query;
      },
      catch: (error) => error instanceof OrmError ? error : new OrmError("Invalid stored write", { cause: error })
    });
    return Effect4.flatMap(
      built,
      (query) => Effect4.tryPromise({
        try: () => query.execute(),
        catch: (error) => error
      })
    ).pipe(
      Effect4.flatMap(
        ([row]) => op.kind === "delete" ? Effect4.void : row === void 0 ? Effect4.fail(
          new OrmError(
            `${op.table}:${String(op.id)} does not exist, so it cannot be updated`
          )
        ) : Effect4.succeed(row)
      )
    );
  }
  /** Record the result of an accepted write in every running query of its table. */
  #acknowledge(op, row) {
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
    const refetch = build !== void 0 || query.storeRow === "fetched";
    const prepared = query.prepare();
    const comparator = options.sort;
    if (comparator && !this.#sortIds.has(comparator))
      this.#sortIds.set(comparator, ++this.#sortId);
    const sort = comparator ? this.#sortIds.get(comparator) : 0;
    const key = `${sort}\0${refetch ? "refetch" : "direct"}\0${keyOf(prepared.query, prepared.bindings)}`;
    const existing = this.#cache.get(key)?.deref();
    if (existing) return existing;
    let stop = () => {
    };
    const sources = {
      fetch: this.#gated(
        Effect4.map(
          Effect4.tryPromise({
            try: (signal) => (query.signal?.(signal) ?? query).execute(),
            catch: (error) => error
          }),
          (result) => Array.isArray(result) ? result : result == null ? [] : [result]
        )
      ),
      live: (handler, observe2) => this.#gated(
        Effect4.tryPromise({
          try: () => this.#watch(
            () => db.live(tb).subscribe(handler, observe2)
          ),
          catch: (error) => error
        })
      )
    };
    const store = new QueryStore(
      {
        table: tb,
        mode: refetch ? "refetch" : "direct",
        storeRow: query.storeRow,
        projection: query.storeProjection,
        managedRestart: this.#managedRestart,
        active: () => !this.#disposed && (!this.#scope || this.#scope.current() === this.#scope.key),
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
          pendingKeys: () => this.#outbox.forTable(tb).map(writeKey),
          subscribe: this.#outbox.subscribe
        },
        membership: filter ? (row) => matchesWhere(filter.where, row) : void 0,
        insertable: filter ? !filter.ordered : false,
        // A row with no key is the record of no write.
        keyOf: (row) => recordKey(row) ?? "",
        keyOfId: recordKeyOf,
        sort: options.sort,
        onConnection: this.#connection && ((listener) => this.#listen(listener)),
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
        debounceMs: this.#debounceMs
      },
      sources
    );
    this.#cache.set(key, new WeakRef(store));
    this.#forget.register(store, key);
    return store;
  }
  #listen(listener) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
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
  if (!codec || Exit3.isFailure(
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
  tb;
  outbox;
  schema;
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
