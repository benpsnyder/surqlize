import {
  ArrayType,
  DuplicateSurrealError,
  EdgeSchema,
  ModelType,
  ObjectType,
  OptionType,
  OrmError,
  RecordType,
  SurqlExpression,
  TableSchema,
  TypeParseError,
  UnionType,
  ValidationError,
  __ctx,
  __display,
  __fields,
  __type,
  actionable,
  andWhere,
  bindModelClass,
  bindModelContexts,
  checkArgs,
  checkRecord,
  checkRequired,
  checkSet,
  checkValue,
  commitModelTransactionLifecycle,
  createModelTransactionLifecycle,
  descriptorOf,
  displayContext,
  escapeIdiomPath,
  fromRawKey,
  generateSetAssignments,
  hasDescriptor,
  hasModel,
  inheritableIntoWorkable,
  intoWorkable,
  invalidateModelTransactionLifecycle,
  isFieldPath,
  isWorkable,
  joiningFilter,
  keyFor,
  keyNames,
  prefixedFilter,
  processSetOperators,
  recordFor,
  registerModelContext,
  registerTransactionModel,
  renderValue,
  requireLocal,
  resolveAccessType,
  resolveSubjectSchema,
  sanitizeWorkable,
  snapshotId,
  storedRow,
  t_exports,
  throwIfInvalid,
  validateEndpoint
} from "./chunk-6LJS2HJV.js";

// src/query/core.ts
import { Duration, Effect, Schedule } from "effect";
import {
  BoundQuery,
  Surreal,
  SurrealDecodeError
} from "surrealdb";

// src/store/create.ts
var storeCreate = /* @__PURE__ */ Symbol("storeCreate");
var storeWrites = /* @__PURE__ */ new WeakSet();

// src/query/request.ts
import {
  isTransactionConflict,
  SurrealAlreadyExistsError,
  SurrealConfigurationError,
  SurrealNotAllowedError,
  SurrealNotFoundError,
  SurrealQueryError,
  SurrealSerializationError,
  SurrealServerConnectionError,
  SurrealServerInternalError,
  SurrealThrownError,
  SurrealTimeoutError,
  SurrealValidationError
} from "surrealdb";
function sessionOf(handle, what) {
  if ("withTransaction" in handle) return handle;
  throw new OrmError(
    `${what} cannot be used inside a transaction. Run it on the ORM instead.`
  );
}
function mergeRequest(outer, inner) {
  if (!outer.signals?.length) return inner;
  return {
    ...inner,
    signals: [...outer.signals, ...inner.signals ?? []]
  };
}
function addSignal(options, signal) {
  if (!signal) return options;
  return { ...options, signals: [...options.signals ?? [], signal] };
}
function callOptions(options) {
  const signals = options.signals ?? [];
  const signal = signals.length === 0 ? void 0 : signals.length === 1 ? signals[0] : AbortSignal.any([...signals]);
  const requestTimeout = options.requestTimeout === void 0 ? void 0 : options.requestTimeout === 0 ? "none" : options.requestTimeout;
  return {
    ...signal ? { signal } : {},
    ...requestTimeout !== void 0 ? { requestTimeout } : {}
  };
}
var RETRY_DEFAULTS = {
  attempts: 5,
  retryDelay: 100,
  retryDelayMultiplier: 2,
  retryDelayMax: 2e3,
  retryable: isTransactionConflict
};
function retryOptions(value) {
  if (value === void 0 || value === false) return void 0;
  if (value === true) return RETRY_DEFAULTS;
  return { ...RETRY_DEFAULTS, ...value };
}
function timedOut(call, failure) {
  const limit = call.requestTimeout;
  if (!(failure instanceof SurrealTimeoutError) || limit === void 0 || limit === "none")
    return failure;
  const error = new DOMException(
    `The server did not answer within ${typeof limit === "number" ? `${limit}ms` : String(limit)}.`,
    "TimeoutError"
  );
  Object.defineProperty(error, "cause", {
    value: failure,
    configurable: true,
    writable: true
  });
  return error;
}
var SERVER_FAILURES = [
  SurrealValidationError,
  SurrealConfigurationError,
  SurrealThrownError,
  SurrealQueryError,
  SurrealSerializationError,
  SurrealNotAllowedError,
  SurrealNotFoundError,
  SurrealAlreadyExistsError,
  SurrealServerConnectionError,
  SurrealServerInternalError
];
var isServerFailure = (error) => SERVER_FAILURES.some((failure) => error instanceof failure);
var EMPTY_SUBJECT = /Cannot execute \w+ statement using value:\s*\{\s*\}/;
function diagnoseSdkError(_connection, error) {
  return duplicateInstall(error) ?? error;
}
function duplicateInstall(error) {
  if (error instanceof Error && EMPTY_SUBJECT.test(error.message) && !isServerFailure(error)) {
    return new DuplicateSurrealError({ cause: error });
  }
  return void 0;
}

// src/query/core.ts
var surrealPort = (db) => ({
  query: (text, bindings) => db.query(new BoundQuery(text, bindings)),
  batch: (query) => db.transaction([query]),
  run: (name, args) => db.run(name, args),
  api: (path, request) => db.api().invoke(path, request),
  execute: (statement2, args) => (
    // The SDK's `execute` types its answer from the statement's own hooks,
    // which a port names only as `A`.
    db.execute(statement2, ...args)
  )
});
var onSurreal = (operation) => Surreal.use((db) => operation(surrealPort(db)));
var wrapped = /* @__PURE__ */ new WeakSet();
var wrap = (thrown) => {
  const carrier = { cause: thrown };
  wrapped.add(carrier);
  return carrier;
};
var unwrapped = (error) => typeof error === "object" && error !== null && wrapped.has(error) ? error.cause : error;
var isPlainOrmError = (error) => error instanceof OrmError && error._tag === "OrmError";
var plainOrmError = (message, cause) => new OrmError(message, cause === void 0 ? void 0 : { cause });
var ormFailure = (error) => {
  if (error instanceof ValidationError || isPlainOrmError(error)) return error;
  const failure = plainOrmError(
    error instanceof Error ? error.message : String(error),
    error
  );
  wrapped.add(failure);
  return failure;
};
var build = (make) => Effect.try({ try: make, catch: ormFailure });
var decode = (statement2, parse, unwrap = true) => Effect.try({
  try: parse,
  catch: (cause) => {
    const failure = new SurrealDecodeError({ statement: statement2, cause });
    if (unwrap) wrapped.add(failure);
    return failure;
  }
});
var retrySchedule = (base, factor, max) => Schedule.exponential(Duration.millis(base), factor).pipe(
  Schedule.modifyDelay(
    ({ duration }) => Effect.succeed(Duration.min(duration, Duration.millis(max)))
  )
);
var sent = (send, request) => {
  const limit = request.requestTimeout;
  const timed = limit === void 0 ? send : Surreal.withRequestTimeout(limit === 0 ? "none" : limit)(send);
  const retry = retryOptions(request.retry);
  if (retry === void 0) return timed;
  return Effect.retry(timed, {
    schedule: retrySchedule(
      retry.retryDelay,
      retry.retryDelayMultiplier,
      retry.retryDelayMax
    ),
    times: retry.attempts,
    while: (error) => retry.retryable(error)
  });
};
var compile = (query) => build(() => {
  query.assertInput();
  const ctx = displayContext();
  const text = query[__display](ctx);
  return { text, bindings: ctx.variables };
});
var executeQuery = (query, port, request) => Effect.flatMap(
  compile(query),
  ({ text, bindings }) => Effect.flatMap(
    sent(port.query(text, bindings), request),
    ([value]) => decode(
      0,
      () => query.parseResult(value),
      !storeWrites.has(query)
    )
  )
);
var batchStatement = (query, ctx) => {
  const sql = query[__display](ctx);
  return sql.startsWith("(") && sql.endsWith(")") ? sql.slice(1, -1) : sql;
};
var batchSeparator = "\n;\n";
var planBatch = (queries) => {
  for (const q of queries) q.assertInput();
  const ctx = displayContext();
  const statements = queries.map((q) => batchStatement(q, ctx));
  return {
    query: statements.length === 0 ? void 0 : new BoundQuery(statements.join(batchSeparator), ctx.variables),
    parse: (index, value) => queries[index]?.parseResult(value),
    size: statements.length
  };
};
var batchText = (queries, ctx) => `BEGIN TRANSACTION;
${queries.map((q) => batchStatement(q, ctx)).join(batchSeparator)}${batchSeparator}COMMIT TRANSACTION;`;
var executeBatch = (queries, port, request) => Effect.gen(function* () {
  const plan = yield* build(() => planBatch(queries));
  if (plan.query === void 0) return [];
  const results = yield* sent(port.batch(plan.query), request);
  if (results.length !== plan.size) {
    return yield* Effect.fail(
      plainOrmError(
        `Expected ${plan.size} batch answers, received ${results.length}. Check committed state before retrying.`
      )
    );
  }
  return yield* Effect.forEach(
    results,
    (value, statement2) => decode(statement2, () => plan.parse(statement2, value))
  );
});
var runFunction = (name, args, returns, check, port, request) => Effect.flatMap(
  build(check),
  () => Effect.flatMap(
    sent(port.run(`fn::${name}`, args), request),
    (result) => decode(0, () => returns.parse(result))
  )
);
var executeStatement = (statement2, args, port, request) => sent(port.execute(statement2, args), request);
var executeText = (text, port, request) => Effect.asVoid(sent(port.query(text, void 0), request));
var invokeApi = (path, method, body, check, port, request) => Effect.flatMap(
  build(check),
  () => sent(
    port.api(path, body === void 0 ? { method } : { method, body }),
    request
  )
);
var executeTransaction = (body, options) => Surreal.use((db) => db.withTransaction(body, options));

// src/query/statement.ts
import { Context, Effect as Effect2 } from "effect";
import {
  err,
  ok,
  statement,
  statementTarget
} from "surrealdb";
var QueryDecodeError = class extends OrmError {
  _tag = "QueryDecodeError";
  constructor(message, options) {
    super(message, options);
    this.name = "QueryDecodeError";
  }
};
function classifyFailure(error) {
  return duplicateInstall(error) ?? error;
}
function queryStatement(text, bindings, parse, owner) {
  const bound = ok(Object.freeze({ ...bindings }));
  return statement({
    text,
    bind: () => owner === void 0 ? bound : Effect2.gen(function* () {
      const target = yield* statementTarget;
      const scoped = registerModelContext in owner;
      if (target === "transaction" ? !scoped || (yield* modelOwner) !== owner : scoped) {
        return yield* Effect2.fail(
          new QueryDecodeError(
            "Model statements require preparation and execution on the owning transaction"
          )
        );
      }
      return bound.value;
    }),
    decode: (results) => {
      if (results.length === 0) {
        return err(
          new QueryDecodeError("Expected one statement's answer, got none")
        );
      }
      try {
        return ok(parse(results[0]));
      } catch (cause) {
        return err(
          new QueryDecodeError(
            cause instanceof Error ? cause.message : String(cause),
            { cause }
          )
        );
      }
    },
    classify: classifyFailure
  });
}
var modelOwner = Context.Reference(
  "surqlize/ModelOwner",
  { defaultValue: () => void 0 }
);

// src/query/scoped.ts
import { Effect as Effect3, Exit } from "effect";
import { isTransactionHandle } from "surrealdb";
var views = /* @__PURE__ */ new WeakMap();
function queryOn(query, handle) {
  const attempt = views.get(handle);
  if (!attempt) {
    if (isTransactionHandle(handle) && hasModel(query[__type]))
      throw new OrmError(
        "A model query requires the ORM to observe the transaction outcome"
      );
    return query;
  }
  const { view, parent } = attempt;
  if (query[__ctx].orm !== parent && query[__ctx].orm !== view)
    throw new OrmError("The query belongs to another ORM or transaction");
  const copy = query.clone();
  copy[__ctx] = { ...query[__ctx], orm: view };
  return copy;
}
function modelAttempts(parent, open) {
  return Effect3.suspend(() => {
    let current;
    const start = (handle) => {
      if (current) invalidateModelTransactionLifecycle(current);
      const models = createModelTransactionLifecycle(parent);
      current = models;
      const view = Object.assign(parent.validated(parent.validation), {
        [registerModelContext]: (context) => registerTransactionModel(models, context)
      });
      views.set(handle, { parent, view });
      return view;
    };
    return open(start).pipe(
      Effect3.onExit(
        (exit) => Effect3.sync(() => {
          if (!current) return;
          if (Exit.isSuccess(exit)) commitModelTransactionLifecycle(current);
          else invalidateModelTransactionLifecycle(current);
        })
      )
    );
  });
}
function scopedTransaction(parent, open, body, options) {
  return modelAttempts(
    parent,
    (start) => open((tx) => {
      const view = start(tx);
      Object.defineProperty(view, "surreal", {
        get() {
          throw new OrmError(
            "Run a provisional model's query through the current transaction"
          );
        }
      });
      return body({
        execute: tx.execute,
        run: (query) => Effect3.flatMap(
          build(() => queryOn(query, tx).statement()),
          (stmt) => tx.execute(stmt).pipe(Effect3.provideService(modelOwner, view))
        )
      });
    }, options)
  );
}

// src/query/api.ts
import { Effect as Effect5 } from "effect";
import {
  SurrealUnsuccessfulApiError
} from "surrealdb";

// src/query/facade.ts
import { Cause, Deferred, Effect as Effect4, Exit as Exit2, Option } from "effect";
import {
  BoundQuery as BoundQuery2,
  Surreal as SurrealService,
  SurrealUsageError
} from "surrealdb";
var runsEffects = (handle) => "runEffect" in handle && typeof handle.runEffect === "function";
var fromPromise = (call) => Effect4.tryPromise({ try: () => Promise.resolve(call()), catch: (e) => e });
var promisePort = (handle, call) => ({
  query: (text, bindings) => fromPromise(
    () => handle.query(text, {
      ...bindings === void 0 ? {} : { bindings },
      ...call
    })
  ),
  batch: (query) => Effect4.flatMap(
    Effect4.try({
      try: () => sessionOf(handle, "batch()"),
      catch: (e) => e
    }),
    (session) => fromPromise(() => session.transaction([query], call))
  ),
  run: (name, args) => fromPromise(() => sessionOf(handle, "run()").run(name, args, call)),
  api: (path, request) => fromPromise(() => handle.api().invoke(path, { ...call, ...request })),
  execute: (statement2, args) => fromPromise(
    // The handle's `execute` types its answer from the statement's own
    // hooks, which a port names only as `A`.
    () => handle.execute(
      statement2,
      args,
      call
    )
  )
});
var rejection = (cause, signal) => {
  const failure = Cause.findErrorOption(cause);
  if (Option.isSome(failure)) return failure.value;
  if (signal?.aborted === true) return signal.reason;
  for (const reason of cause.reasons) {
    if (Cause.isDieReason(reason)) return reason.defect;
  }
  return new DOMException("The call was interrupted.", "AbortError");
};
var facadeFailure = (error, call) => {
  const failure = unwrapped(error);
  return timedOut(call, duplicateInstall(failure) ?? failure);
};
var runIn = (context, effect, call) => {
  const signal = call?.signal ?? void 0;
  const limit = call?.requestTimeout;
  const limited = limit === void 0 ? effect : SurrealService.withRequestTimeout(limit)(effect);
  const timeout = call?.timeout;
  const bounded = timeout === void 0 ? limited : Effect4.timeoutOrElse(limited, {
    duration: timeout,
    orElse: () => Effect4.fail(
      new DOMException("The call timed out.", "TimeoutError")
    )
  });
  return Effect4.runPromiseExitWith(context)(
    bounded,
    signal === void 0 ? void 0 : { signal }
  ).then(
    (exit) => Exit2.isSuccess(exit) ? exit.value : Promise.reject(rejection(exit.cause, signal))
  );
};
var withoutCall = (options) => {
  if (options === void 0) return {};
  const {
    signal: _signal,
    timeout: _timeout,
    requestTimeout: _limit,
    ...rest
  } = options;
  return rest;
};
var ended = /* @__PURE__ */ new WeakSet();
var functionRefusal = (handle) => new SurrealUsageError({
  reason: ended.has(handle) ? "transaction-ended" : "function-in-transaction"
});
var transactionRunners = /* @__PURE__ */ new WeakMap();
var transactionHandle = (tx, context) => {
  const loose = tx;
  const handle = {
    query: (input, options) => runIn(context, loose.query(input, withoutCall(options)), options),
    execute: (statement2, args, options) => runIn(context, loose.execute(statement2, ...args), options),
    api: (options) => ({
      invoke: (path, request) => runIn(
        context,
        loose.api(options).invoke(path, withoutCall(request)),
        request
      )
    })
  };
  const port = {
    query: (text, bindings) => loose.query(new BoundQuery2(text, bindings)),
    batch: () => Effect4.try({
      try: () => sessionOf(handle, "batch()"),
      catch: (e) => e
    }),
    run: () => Effect4.fail(functionRefusal(handle)),
    api: (path, request) => loose.api().invoke(path, request),
    execute: (statement2, args) => loose.execute(statement2, ...args)
  };
  transactionRunners.set(
    handle,
    (operation, call) => runIn(
      context,
      operation(port),
      call.signal === void 0 ? void 0 : { signal: call.signal }
    )
  );
  return handle;
};
var CancelledTransaction = class extends Error {
  _tag = "CancelledTransaction";
  constructor() {
    super("The transaction was cancelled");
  }
};
var callbackEnds = (what) => new OrmError(
  `${what}() cannot be called in the callback form of transaction(): the transaction commits when the callback resolves and is cancelled when it rejects.`
);
function runTransaction(session, request, make, callback) {
  const call = callOptions(request);
  const submit = (body) => {
    if (!runsEffects(session)) {
      return Promise.resolve(session.withTransaction(body, call));
    }
    const effectBody = ((tx) => (
      // biome-ignore lint/suspicious/noExplicitAny: the context of the body, which holds its transaction
      Effect4.flatMap(
        Effect4.context(),
        (context) => Effect4.tryPromise({
          try: () => Promise.resolve(body(transactionHandle(tx, context))),
          catch: wrap
        })
      )
    ));
    const options = void 0;
    return Promise.resolve(
      session.runEffect(
        executeTransaction(effectBody, options),
        call.signal === void 0 ? void 0 : { signal: call.signal }
      )
    ).then(void 0, (error) => {
      throw unwrapped(error);
    });
  };
  const runBody = (body) => {
    let current;
    return submit((tx) => {
      const handle = transactionRunners.has(tx) ? tx : {
        get query() {
          return tx.query.bind(tx);
        },
        get execute() {
          return tx.execute.bind(tx);
        },
        get api() {
          return tx.api.bind(tx);
        }
      };
      current = handle;
      return body(
        Object.assign(handle, {
          run: () => Promise.reject(functionRefusal(handle))
        })
      );
    }).finally(() => {
      if (current) ended.add(current);
    });
  };
  if (callback) {
    return runBody(
      (handle) => callback(
        make(handle, {
          commit: () => Promise.reject(callbackEnds("commit")),
          cancel: () => Promise.reject(callbackEnds("cancel"))
        })
      )
    );
  }
  const decision = Deferred.makeUnsafe();
  const opened = Deferred.makeUnsafe();
  const cancelled = new CancelledTransaction();
  const decide = (commit) => Deferred.doneUnsafe(decision, Effect4.succeed(commit));
  const outcome = runBody((handle) => {
    Deferred.doneUnsafe(
      opened,
      Effect4.succeed(
        make(handle, {
          commit: () => {
            decide(true);
            return outcome;
          },
          cancel: () => {
            decide(false);
            return outcome.catch((error) => {
              if (error !== cancelled) throw error;
            });
          }
        })
      )
    );
    return Effect4.runPromise(Deferred.await(decision)).then((commit) => {
      if (!commit) throw cancelled;
    });
  });
  return Promise.race([
    Effect4.runPromise(Deferred.await(opened)),
    outcome.then(() => {
      throw new OrmError("The transaction ended before it began");
    })
  ]);
}
function runFacade(handle, request, operation) {
  const call = callOptions(request);
  const fail = (error) => {
    throw facadeFailure(error, call);
  };
  const inTransaction = transactionRunners.get(handle);
  if (inTransaction !== void 0) {
    return inTransaction(operation, call).then(void 0, fail);
  }
  if (runsEffects(handle)) {
    const { signal: signal2 } = call;
    return Promise.resolve(
      handle.runEffect(
        onSurreal(operation),
        signal2 === void 0 ? void 0 : { signal: signal2 }
      )
    ).then(void 0, fail);
  }
  const { signal } = call;
  return Effect4.runPromiseExit(
    operation(promisePort(handle, call)),
    signal === void 0 ? void 0 : { signal }
  ).then(
    (exit) => Exit2.isSuccess(exit) ? exit.value : fail(rejection(exit.cause, signal))
  );
}
function runScoped(handle, request, parent, open, body, options) {
  const session = sessionOf(handle, "transactionWith()");
  if (!runsEffects(session))
    return Promise.reject(
      new OrmError("transactionWith() needs an SDK client with runEffect")
    );
  const call = callOptions(request);
  const program = scopedTransaction(
    parent,
    open,
    (tx) => Effect4.flatMap(
      Effect4.context(),
      (context) => Effect4.tryPromise({
        try: () => body({
          execute: (stmt, ...args) => runIn(context, tx.execute(stmt, ...args), call),
          run: (query) => runIn(context, tx.run(query), call)
        }),
        catch: (error) => error
      })
    ),
    options
  );
  return Promise.resolve(session.runEffect(program, call));
}

// src/query/api.ts
function isSuccess(status) {
  return status >= 200 && status < 300;
}
var ApiClient = class {
  constructor(surreal, endpoints, validate = false, request = {}) {
    this.surreal = surreal;
    this.validate = validate;
    this.request = request;
    this.schemas = /* @__PURE__ */ new Map();
    for (const ep of endpoints) {
      this.schemas.set(ep.path, ep.methods);
    }
  }
  surreal;
  validate;
  request;
  schemas;
  // -------------------------------------------------------------------
  // Internal helpers
  // -------------------------------------------------------------------
  getMethodDef(path, method) {
    return this.schemas.get(path)?.[method];
  }
  parseBody(body, path, method) {
    const def = this.getMethodDef(path, method);
    if (def?.response && body !== void 0) {
      return def.response.parse(body);
    }
    return body;
  }
  /**
   * Invoke the endpoint: the core's Effect of it, run on the ORM's client or
   * session. The request body is checked first when validation is on.
   */
  invoke(path, method, body) {
    const check = () => {
      const request = this.getMethodDef(path, method)?.request;
      if (!this.validate || !request) return;
      throwIfInvalid(
        checkValue(request, body),
        void 0,
        `request body for ${method.toUpperCase()} ${path}`
      );
    };
    return runFacade(
      this.surreal,
      this.request,
      (port) => Effect5.flatMap(
        invokeApi(path, method, body, check, port, {}),
        (response) => (
          // The declared response is the success type, so a failure body is
          // left raw, in the error, instead of being parsed against it.
          !response.ok || !isSuccess(response.status) ? Effect5.fail(
            new SurrealUnsuccessfulApiError({
              path,
              method,
              status: response.status,
              headers: response.headers,
              body: response.body
            })
          ) : Effect5.map(
            // Parsed against the declared response type when there is one.
            decode(0, () => this.parseBody(response.body, path, method)),
            (parsed) => ({
              status: response.status,
              headers: { ...response.headers },
              body: parsed
            })
          )
        )
      )
    );
  }
  // -------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------
  /**
   * Invoke a user-defined GET API endpoint.
   *
   * @param path - The endpoint path.
   * @returns The typed API response.
   */
  get(path) {
    return this.invoke(path, "get");
  }
  /**
   * Invoke a user-defined POST API endpoint.
   *
   * @param path - The endpoint path.
   * @param body - The request body.
   * @returns The typed API response.
   */
  post(path, body) {
    return this.invoke(path, "post", body);
  }
  /**
   * Invoke a user-defined PUT API endpoint.
   *
   * @param path - The endpoint path.
   * @param body - The request body.
   * @returns The typed API response.
   */
  put(path, body) {
    return this.invoke(path, "put", body);
  }
  /**
   * Invoke a user-defined DELETE API endpoint.
   *
   * @param path - The endpoint path.
   * @param body - Optional request body.
   * @returns The typed API response.
   */
  delete(path, body) {
    return this.invoke(path, "delete", body);
  }
  /**
   * Invoke a user-defined PATCH API endpoint.
   *
   * @param path - The endpoint path.
   * @param body - The request body.
   * @returns The typed API response.
   */
  patch(path, body) {
    return this.invoke(path, "patch", body);
  }
  /**
   * Invoke a user-defined TRACE API endpoint.
   *
   * @param path - The endpoint path.
   * @param body - Optional request body.
   * @returns The typed API response.
   */
  trace(path, body) {
    return this.invoke(path, "trace", body);
  }
};

// src/query/batch.ts
var BatchQuery = class _BatchQuery {
  constructor(surreal, queries, options = {}) {
    this.surreal = surreal;
    this.queries = queries;
    this.options = options;
  }
  surreal;
  queries;
  options;
  [__display](inp) {
    return batchText(this.queries, inp);
  }
  toString() {
    const ctx = displayContext();
    return this[__display](ctx);
  }
  [Symbol.toStringTag] = "BatchQuery";
  /** A copy of this batch with different request options. */
  withOptions(options) {
    return new _BatchQuery(this.surreal, this.queries, options);
  }
  /**
   * Abandon the batch when `signal` aborts. Calling this more than once
   * combines the signals.
   *
   * Aborting means "stop waiting", and nothing more: the batch is a single
   * request that the server may carry on to run, so **it may or may not have
   * been committed**.
   */
  signal(signal) {
    return this.withOptions(addSignal(this.options, signal));
  }
  /**
   * Give up on the batch with a `TimeoutError` if the server has not answered
   * within `milliseconds` (per attempt, when retrying), overriding the
   * connection's `requestTimeout`. Pass `0` to wait without limit. As for
   * {@link BatchQuery.signal}, the batch may or may not have been committed.
   *
   * The batch then rejects with a `DOMException` named `TimeoutError`, whose
   * `cause` is the SDK's `SurrealTimeoutError`, as a query does.
   */
  requestTimeout(milliseconds) {
    return this.withOptions({ ...this.options, requestTimeout: milliseconds });
  }
  /**
   * Re-send the whole batch when it fails because of a conflict with a
   * concurrent transaction, with backoff. Without it a batch is sent once; pass
   * options to tune the retries, or `false` to turn them off.
   *
   * Conflicts are recognised from the structured `TransactionConflict` error
   * that SurrealDB 3.1.0 and later report. For earlier servers, pass a
   * `retryable` predicate.
   */
  retry(options = true) {
    return this.withOptions({ ...this.options, retry: options });
  }
  /**
   * What the batch sends and how its answers are read, without sending it:
   * the one query of its statements, or `undefined` for an empty batch, and
   * the parser of each statement's answer. It checks the input of each query
   * first, and throws as `execute` does. `surqlize/effect` sends it too.
   */
  prepare() {
    return planBatch(this.queries);
  }
  /**
   * Send the batch and return the answer of each query: the core's Effect of
   * it, run on the ORM's client or session. The SDK wraps the statements in
   * BEGIN/COMMIT itself and answers once per statement, and each query here
   * is exactly one statement. An empty batch sends nothing.
   */
  execute() {
    return runFacade(
      this.surreal,
      this.options,
      (port) => executeBatch(this.queries, port, this.options)
    );
  }
  // biome-ignore lint/suspicious/noThenProperty: intentional for Promise-like behavior
  get then() {
    return (onFulfilled, onRejected) => {
      return this.execute().then(onFulfilled, onRejected);
    };
  }
  catch(onRejected) {
    return this.then(void 0, onRejected);
  }
  finally(onFinally) {
    return this.then(
      (value) => {
        onFinally?.();
        return value;
      },
      (reason) => {
        onFinally?.();
        throw reason;
      }
    );
  }
};

// src/query/select.ts
import { escapeIdent, RecordId, Table } from "surrealdb";

// src/utils/traversal.ts
var TRAVERSAL_VERBS = /* @__PURE__ */ new Set([
  "out",
  "in",
  "both",
  "recurse",
  "collect",
  "shortest"
]);
function traversableRow(row, fields) {
  return new Proxy(row, {
    get(target, prop) {
      if (prop === "extend") {
        return (extra) => {
          const merged = {};
          const row2 = target;
          for (const key of Object.keys(fields)) {
            merged[key] = row2[key];
          }
          Object.assign(merged, extra);
          return inheritableIntoWorkable(merged);
        };
      }
      if (typeof prop === "string" && TRAVERSAL_VERBS.has(prop)) {
        const idRecord = target.id;
        const verb = (...args) => idRecord[prop](
          ...args
        );
        if (prop in fields) {
          const field = target[prop];
          return new Proxy(verb, {
            get: (_verb, key) => key === "valueOf" ? () => field : field[key]
          });
        }
        return verb;
      }
      return target[prop];
    }
  });
}

// src/query/abstract.ts
import { BoundQuery as BoundQuery3 } from "surrealdb";

// src/query/write-result.ts
function parseWritten(type, value) {
  if (type instanceof ArrayType && Array.isArray(type.schema)) {
    return type.parse(value);
  }
  if (type instanceof ArrayType) {
    if (!Array.isArray(value)) return type.parse(value);
    const row = type.schema;
    return value.map((item) => parseRow(row, item));
  }
  if (Array.isArray(value)) {
    throw new TypeParseError(type.name, type.expected, value);
  }
  return parseRow(type, value);
}
function parseRow(type, value) {
  if (value === void 0 || value === null) return value;
  if (type instanceof OptionType) return parseRow(type.schema, value);
  if (!(type instanceof ObjectType) || typeof value !== "object") {
    return type.parse(value);
  }
  return writtenRow(type).parse(value);
}
var writtenRows = /* @__PURE__ */ new WeakMap();
function writtenRow(type) {
  let row = writtenRows.get(type);
  if (!row) {
    const fields = {};
    for (const [key, field] of Object.entries(
      type.schema
    )) {
      fields[key] = new OptionType(field);
    }
    row = type instanceof ModelType ? new ModelType(fields, type.model, type.tb, type.usesModelBase) : new ObjectType(fields);
    writtenRows.set(type, row);
  }
  return row;
}

// src/query/abstract.ts
var Query = class {
  type;
  /** When true, result parsing is skipped (used by RETURN DIFF). */
  _skipParse = false;
  /**
   * When true, the result of a partial write is parsed leniently: a field the
   * write did not set is not an error, since the record need not have it. See
   * `parseWritten`.
   */
  _lenient = false;
  /** Client-side options applied when the query is sent. */
  _request = {};
  /** Per-query override of the ORM's input validation; `undefined` defers to the ORM. */
  _validate;
  /**
   * Check the data this query writes against the table schema before it is
   * sent, throwing a {@link ValidationError} that lists every failing field.
   * `.validated()` turns it on for this query and `.validated(false)` off; by
   * default it follows the ORM (see `Orm.validated()`), which is off.
   */
  validated(enabled = true) {
    return this.derive((next) => {
      next._validate = enabled;
    });
  }
  /**
   * Validate the data this query writes, if input validation is on for it.
   * Called before the query is sent (and before a batch sends it).
   *
   * @throws {ValidationError} If the data does not match the table schema.
   */
  assertInput() {
    if (this._validate ?? this[__ctx].orm.validation) this.validateInput();
  }
  /** Overridden by the write queries to check the data they carry. */
  validateInput() {
  }
  /** Type-guard that checks whether a value matches this query's result type. */
  validate(value) {
    return this[__type].validate(value);
  }
  /** Parse and validate a raw query result against this query's result type. */
  parse(value) {
    const schema = this[__type];
    const parsed = schema.parse(value);
    bindModelContexts(parsed, this[__type], this[__ctx].orm);
    return parsed;
  }
  /**
   * Normalize a raw query result into the public return value for this query.
   * Most queries parse through the runtime schema, while a few modes such as
   * `RETURN DIFF` intentionally bypass parse.
   */
  parseResult(value) {
    if (this._skipParse) return value;
    if (this._lenient) {
      const parsed = parseWritten(this[__type], value);
      bindModelContexts(parsed, this[__type], this[__ctx].orm);
      return parsed;
    }
    return this.parse(value);
  }
  /** Create a shallow clone of this query. */
  clone() {
    return Object.assign(Object.create(Object.getPrototypeOf(this)), this);
  }
  /**
   * Return a shallow {@link clone} of this query with `mutate` applied to it.
   *
   * This is the basis of the immutable builder API: every chaining method
   * (`.where()`, `.limit()`, …) derives a *new* query rather than mutating
   * `this`, so a partially-built query can be safely reused as the base for
   * several divergent queries without their state leaking into one another.
   *
   * Because the clone is shallow, `mutate` must replace mutable fields
   * wholesale (e.g. `next._orderBy = [...next._orderBy ?? [], entry]`) instead
   * of mutating them in place — an in-place `push`/property write would also
   * affect the original query, which shares the same array/object references.
   */
  derive(mutate) {
    const next = this.clone();
    mutate(next);
    return next;
  }
  /**
   * Abandon the query when `signal` aborts: the returned promise rejects with
   * the signal's reason instead of waiting for the server. Calling this more
   * than once combines the signals.
   *
   * Aborting means "stop waiting", and nothing more. The server may carry on,
   * so **a write that was already sent may or may not have been applied**.
   * To tie every query of a request handler to the request's signal, use
   * `orm.withSignal()` instead.
   *
   * ```ts
   * await db.select("report").signal(AbortSignal.timeout(2000));
   * ```
   */
  signal(signal) {
    return this.derive((next) => {
      next._request = addSignal(next._request, signal);
    });
  }
  /**
   * Give up on the query with a `TimeoutError` if the server has not answered
   * within `milliseconds`, overriding the connection's `requestTimeout`. Pass
   * `0` to wait without limit.
   *
   * The query then rejects with a `DOMException` named `TimeoutError`, as one
   * bounded by `AbortSignal.timeout()` does. Its `cause` is the SDK's
   * `SurrealTimeoutError`, whose `sent` says whether the request had reached
   * the server.
   *
   * This is a limit on the *client*. It is not the `TIMEOUT` clause that
   * `.timeout()` adds to the statement and the server enforces. The server is
   * not told the client has given up, so a write that timed out may or may not
   * have been applied.
   */
  requestTimeout(milliseconds) {
    return this.derive((next) => {
      next._request = { ...next._request, requestTimeout: milliseconds };
    });
  }
  /**
   * Re-send the query, with exponential backoff, when it fails because of a
   * transaction conflict with a concurrent write. Without it a query is sent
   * once, as the SDK never sends a call twice; pass options to tune the
   * retries, or `false` to turn them off.
   *
   * The whole query is re-sent, which is safe for a single statement. Do not use
   * it inside an interactive transaction, where a conflict has already failed
   * the transaction. To retry several statements together, use `orm.batch()`,
   * which is atomic and can be retried as a unit.
   *
   * Conflicts are recognised from the structured `TransactionConflict` error
   * that SurrealDB 3.1.0 and later report. For earlier servers, pass a
   * `retryable` predicate.
   */
  retry(options = true) {
    return this.derive((next) => {
      next._request = { ...next._request, retry: options };
    });
  }
  /** Render the query as a SurrealQL string. */
  toString() {
    const ctx = displayContext();
    return this[__display]({
      ...ctx,
      contextId: this[__ctx].id
    });
  }
  [Symbol.toStringTag] = "Query";
  catch(onRejected) {
    return this.then(void 0, onRejected);
  }
  finally(onFinally) {
    return this.then(
      (value) => {
        onFinally?.();
        return value;
      },
      (reason) => {
        onFinally?.();
        throw reason;
      }
    );
  }
  // biome-ignore lint/suspicious/noThenProperty: entire point of the class
  get then() {
    const fn = (onFulfilled, onRejected) => {
      return this.execute().then(onFulfilled, onRejected);
    };
    const val = () => this.execute().then(
      (result) => Array.isArray(result) ? result.at(0) : result
    );
    const at = (index) => this.execute().then(
      (result) => Array.isArray(result) ? result.at(index) : void 0
    );
    return Object.assign(fn, { val, at });
  }
  wrap() {
    const query = this;
    return actionable({
      [__ctx]: this[__ctx],
      [__type]: this[__type],
      [__display](ctx) {
        return `(${query[__display](ctx)})`;
      }
    });
  }
  /**
   * How this query is sent: the options of `.signal()`, `.requestTimeout()`
   * and `.retry()`.
   */
  get requestOptions() {
    return this._request;
  }
  /**
   * Execute the query against SurrealDB and return the parsed result: the
   * core's Effect of it, run on the ORM's client or session.
   */
  execute() {
    const { surreal, request } = this[__ctx].orm;
    const options = mergeRequest(request, this._request);
    return runFacade(
      surreal,
      options,
      (port) => executeQuery(this, port, options)
    );
  }
  /**
   * Compile this query into a SurrealDB {@link BoundQuery} — the query string
   * plus its bindings — that can be handed straight to the SDK's
   * `surreal.query(...)`, including inside `withTransaction`. Its `decoder`
   * runs this query's {@link parseResult} on the answer, so passing it types
   * the result from the ORM's inferred schema:
   *
   * ```ts
   * const prepared = orm
   *   .select("user")
   *   .return((user) => ({ fullName: user.name, email: user.email }))
   *   .prepare();
   *
   * const [users] = await db.query(prepared, { decoder: prepared.decoder });
   * ```
   *
   * Without the decoder the SDK answers `unknown` for each statement, and the
   * caller owns decoding.
   *
   * Options set with `.signal()`, `.requestTimeout()` and `.retry()` are not
   * carried over: they configure how this query is sent, and a prepared query
   * is sent by the caller. Pass the SDK's `{ signal, requestTimeout }` instead.
   */
  prepare() {
    this.assertInput();
    const ctx = displayContext();
    const query = this[__display](ctx);
    const prepared = new PreparedQuery(
      query,
      ctx.variables,
      (value) => this.parseResult(value)
    );
    if (hasModel(this[__type])) modelOwners.set(prepared, this[__ctx].orm);
    return prepared;
  }
  /**
   * Compile this query into a statement of the SDK's protocol, version 1:
   * the value with `"~surrealdb/statement": 1`, `text`, `bind`, `decode` and
   * `classify`. The SDK's `execute` runs it, and so does
   * {@link Orm.execute}, and it answers with this query's own result type:
   *
   * ```ts
   * const adults = db.select("user").where((u) => u.age.gte(18)).statement();
   *
   * const users = await surreal.execute(adults, []); // the SDK's Promise client
   * const same = await db.execute(adults);           // the ORM
   * ```
   *
   * The values of the query are bound when it is built, so the statement
   * takes no arguments. Its `decode` parses the answer as `await query`
   * does, and fails with a {@link QueryDecodeError} that holds what the
   * parse threw. Its `classify` keeps the server's errors as they are, as
   * `await query` does, but for the one a duplicated `surrealdb` install
   * causes, which is a {@link DuplicateSurrealError}.
   *
   * As with {@link prepare}, options set with `.signal()`,
   * `.requestTimeout()` and `.retry()` are not carried over: they configure
   * how this query is sent, and a statement is sent by its caller.
   */
  statement() {
    return this.prepare().statement();
  }
};
var BoundQueryBase = BoundQuery3;
var modelOwners = /* @__PURE__ */ new WeakMap();
var PreparedQuery = class extends BoundQueryBase {
  /** A Standard Schema for the answer of `surreal.query(this)`. */
  decoder;
  #parse;
  constructor(query, bindings, parse) {
    super(query, bindings);
    this.#parse = parse;
    this.decoder = decoderOf((value) => {
      if (!Array.isArray(value) || value.length !== 1) {
        throw new Error(
          `Expected one statement's answer, got ${Array.isArray(value) ? value.length : typeof value}`
        );
      }
      return [parse(value[0])];
    });
  }
  /**
   * This query as a statement of the SDK's protocol, version 1, for the
   * SDK's `execute`. See {@link Query.statement}.
   */
  statement() {
    return queryStatement(
      this.query,
      this.bindings,
      this.#parse,
      modelOwners.get(this)
    );
  }
};
function decoderOf(parse) {
  return {
    "~standard": {
      version: 1,
      vendor: "surqlize",
      validate(value) {
        try {
          return { value: parse(value) };
        } catch (error) {
          return {
            issues: [
              {
                message: error instanceof Error ? error.message : String(error)
              }
            ]
          };
        }
      }
    }
  };
}

// src/query/object-filter.ts
var OPERATORS = /* @__PURE__ */ new Set([
  "eq",
  "ne",
  "ex",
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
  "endsWith",
  "search"
]);
function isPlainObject(value) {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function fieldNames(target) {
  const { target: resolved } = resolveAccessType(
    target[__ctx].orm,
    target[__type]
  );
  return new Set(
    resolved instanceof ObjectType ? Object.keys(resolved.schema) : []
  );
}
function combine(ctx, kind, conditions) {
  if (conditions.length === 0) return void 0;
  if (conditions.length === 1) return conditions[0];
  return joiningFilter(ctx, kind, ...conditions);
}
function asObjectArray(key, value) {
  if (!Array.isArray(value) || !value.every(isPlainObject)) {
    throw new OrmError(
      `"${key}" in a where object must be an array of filter objects`
    );
  }
  return value;
}
function fieldOf(target, key) {
  const field = target[key];
  return typeof field === "function" ? field.valueOf() : field;
}
function callOperator(field, op, value) {
  const fn = field[op];
  if (typeof fn !== "function") {
    throw new OrmError(
      `Operator "${op}" is not supported on a ${field[__type].name} field`
    );
  }
  return fn(value);
}
function conditionsOf(target, input, isField) {
  const names = fieldNames(target);
  const out = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === void 0) continue;
    let condition;
    if (names.has(key)) {
      condition = fieldConditions(fieldOf(target, key), value);
    } else if (key === "and" || key === "or" || key === "not") {
      condition = combinatorCondition(target, key, value, isField);
    } else if (isField && OPERATORS.has(key)) {
      condition = callOperator(target, key, value);
    } else {
      throw new OrmError(`Unknown field "${key}" in where object`);
    }
    if (Array.isArray(condition)) out.push(...condition);
    else if (condition) out.push(condition);
  }
  return out;
}
function fieldConditions(field, value) {
  if (isWorkable(value) || !isPlainObject(value)) {
    return [callOperator(field, "eq", value)];
  }
  return conditionsOf(field, value, true);
}
function combinatorCondition(target, key, value, isField) {
  const ctx = target[__ctx];
  const group = (kind, items) => combine(
    ctx,
    kind,
    items.map((o) => combine(ctx, "AND", conditionsOf(target, o, isField))).filter((g) => g !== void 0)
  );
  if (key !== "not") {
    return group(key === "and" ? "AND" : "OR", asObjectArray(key, value));
  }
  if (!isPlainObject(value)) {
    throw new OrmError(`"not" in a where object must be a filter object`);
  }
  const inner = group("AND", [value]);
  return inner ? prefixedFilter(ctx, "!", joiningFilter(ctx, "AND", inner)) : void 0;
}
function whereFromObject(row, input) {
  if (!isPlainObject(input)) {
    throw new OrmError("where() expects a callback or a filter object");
  }
  return combine(row[__ctx], "AND", conditionsOf(row, input, false));
}
function orderFromObject(row, input, prefix = []) {
  if (!isPlainObject(input)) {
    throw new OrmError("orderBy() expects a field, a callback or an object");
  }
  const names = fieldNames(row);
  const out = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === void 0) continue;
    if (!names.has(key)) {
      throw new OrmError(`Unknown field "${key}" in orderBy object`);
    }
    const path = [...prefix, key];
    if (typeof value === "string") {
      const direction = value.toUpperCase();
      if (direction !== "ASC" && direction !== "DESC") {
        throw new OrmError(
          `Invalid sort direction "${value}" for "${path.join(".")}"; expected "asc" or "desc"`
        );
      }
      out.push({ field: path.join("."), direction });
    } else if (isPlainObject(value)) {
      const field = fieldOf(row, key);
      out.push(...orderFromObject(field, value, path));
    } else {
      throw new OrmError(
        `Invalid sort direction for "${path.join(".")}"; expected "asc", "desc" or a nested object`
      );
    }
  }
  return out;
}

// src/query/select.ts
function defaultFetchOf(orm2, tables) {
  const names = typeof tables === "string" ? [tables] : tables;
  const registry = orm2.tables;
  const lists = names.map((name) => registry[name]?.defaultFetch ?? []);
  if (lists.length === 0) return [];
  const [first, ...rest] = lists;
  return first.filter((path) => rest.every((list) => list.includes(path)));
}
function fetchedSubjectSchema(orm2, tables, paths) {
  return resolveFetchObject(resolveSubjectSchema(orm2, tables), paths, orm2);
}
function withHoisted(fields, hoisted) {
  if (hoisted.length === 0) return fields;
  const sorts = hoisted.map((h) => `${h.sql} AS ${h.alias}`).join(", ");
  const aliases = hoisted.map((h) => h.alias).join(", ");
  return `${fields}, ${sorts} OMIT ${aliases}`;
}
function chainWhereInput(previous, input) {
  if (previous === void 0) return input;
  if (typeof previous === "function") return previous;
  if (typeof input === "function") return input;
  return { and: [previous, input] };
}
function splitSchema(schema, fields) {
  if (!(schema instanceof ObjectType) || fields.length === 0) return schema;
  const resolved = { ...schema.schema };
  for (const field of fields) {
    const type = resolved[field];
    if (type instanceof ArrayType && !Array.isArray(type.schema)) {
      resolved[field] = type.schema;
    }
  }
  return schema instanceof ModelType ? new ModelType(resolved, schema.model, schema.tb, schema.usesModelBase) : new ObjectType(resolved);
}
var SelectQuery = class extends Query {
  [__ctx];
  _only = false;
  tb;
  subject;
  constructor(orm2, subject) {
    super();
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this.subject = subject;
    if (typeof subject === "string") {
      this.tb = subject;
    } else if (Array.isArray(subject)) {
      this.tb = subject;
    } else if (isWorkable(subject)) {
      this.tb = subject[__type].tb;
    } else {
      this.tb = subject.table.name;
    }
    const fetch = defaultFetchOf(orm2, this.tb);
    if (fetch.length > 0) {
      this._fetch = fetch;
      this._fetchResolvedType = fetchedSubjectSchema(orm2, this.tb, fetch);
    }
  }
  /** Can a whole-row write answer replace a result without losing its shape? */
  get storeRow() {
    if (this._fetch?.length) return "fetched";
    return this._entry || this._split?.length || this._groupBy ? "projected" : "whole";
  }
  /** Provenance for plain, top-level projected fields. An output alias
   * alone cannot identify which field a write changed or cleared. */
  get storeProjection() {
    if (!this._entryFields || this._split?.length || this._groupBy)
      return void 0;
    const id = this[__ctx].id;
    const bare = displayContext({ contextId: id, bareRowsOf: id });
    const names = new Map(
      Object.keys(resolveSubjectSchema(this[__ctx].orm, this.tb).schema).map(
        (name) => [escapeIdent(name), name]
      )
    );
    const result = /* @__PURE__ */ new Map();
    for (const [alias, field] of this._entryFields) {
      if (!isFieldPath(field)) continue;
      const source = names.get(field[__display](bare));
      if (source !== void 0) result.set(alias, source);
    }
    return result;
  }
  get entry() {
    if (this._entry) return this._entry[__type];
    if (!this._fetchResolvedType && !this._split?.length && typeof this.tb === "string") {
      const row = storedRow(this[__ctx].orm.tables[this.tb]);
      if (row) return row;
    }
    const base = this._fetchResolvedType ?? resolveSubjectSchema(this[__ctx].orm, this.tb);
    return splitSchema(base, this._split ?? []);
  }
  get [__type]() {
    return this._only ? this.entry : t_exports.array(this.entry);
  }
  only() {
    return this.derive((next) => {
      next._only = true;
    });
  }
  /**
   * Build the row actionable handed to `.return()` / `.where()` / `.orderBy()`
   * callbacks: it renders as `$this` (or `$parent` when nested) and carries the
   * row's id, so traversal verbs called directly on it root at `<row>.id`.
   */
  rowActionable(type) {
    const base = actionable({
      [__ctx]: this[__ctx],
      [__type]: type,
      [__display]: (ctx) => {
        if (ctx.contextId !== this[__ctx].id) return "$parent";
        return ctx.bareRowsOf === this[__ctx].id ? "" : "$this";
      }
    });
    return traversableRow(
      base,
      resolveSubjectSchema(this[__ctx].orm, this.tb).schema
    );
  }
  return(cb) {
    const tb = this.rowActionable(this.entry);
    const predicable = cb(tb);
    const workable = inheritableIntoWorkable(
      predicable
    );
    const entry = sanitizeWorkable(workable);
    const fields = workable[__fields];
    const entryFields = fields ? Object.entries(fields) : void 0;
    return this.derive((next) => {
      const select = next;
      select._entry = entry;
      select._entryFields = entryFields;
    });
  }
  where(input) {
    const tb = this.rowActionable(
      resolveSubjectSchema(this[__ctx].orm, this.tb)
    );
    const condition = typeof input === "function" ? input(tb) : whereFromObject(tb, input);
    if (!condition) return this;
    const filter = sanitizeWorkable(condition);
    return this.derive((next) => {
      next._filter = andWhere(next._filter, filter);
      next._whereInput = chainWhereInput(next._whereInput, input);
    });
  }
  /** Remove every `.where()` condition set so far. */
  clearWhere() {
    return this.derive((next) => {
      next._filter = void 0;
      next._whereInput = void 0;
    });
  }
  /**
   * What a client needs to check a row against this query without asking the
   * database, or `undefined` when the query is more than a filter over a
   * table: a callback filter (a SurrealQL expression), a projection, `FETCH`,
   * `LIMIT`, `START`, `GROUP`, `SPLIT`, `.only()`, or several tables.
   *
   * - `where` is the object passed to `.where()`, if there is one.
   * - `ordered` tells that the rows come in an order the client does not
   *   reproduce, so a row it adds would be in the wrong place.
   */
  clientFilter() {
    const plain = typeof this.tb === "string" && typeof this.subject === "string" && !this._only && this._entry === void 0 && this._start === void 0 && this._limit === void 0 && this._groupBy === void 0 && this._split === void 0 && this._fetch === void 0;
    if (!plain) return void 0;
    const input = this._whereInput;
    if (typeof input === "function") return void 0;
    return {
      where: input,
      ordered: this._orderBy !== void 0
    };
  }
  start(start) {
    return this.derive((next) => {
      next._start = start;
    });
  }
  limit(limit) {
    return this.derive((next) => {
      next._limit = limit;
    });
  }
  _addOrderBy(field, direction, opts) {
    let entry;
    if (typeof field === "string") {
      entry = { field, direction, ...opts };
    } else {
      const workable = field(
        this.rowActionable(this.entry)
      );
      entry = {
        field: sanitizeWorkable(workable),
        direction,
        ...opts,
        hoist: !isFieldPath(workable)
      };
    }
    return this.derive((next) => {
      next._orderBy = [...next._orderBy ?? [], entry];
    });
  }
  orderBy(field, direction) {
    if (typeof field === "object" && field !== null) {
      const specs = orderFromObject(
        this.rowActionable(this.entry),
        field
      );
      return this.derive((next) => {
        next._orderBy = [...next._orderBy ?? [], ...specs];
      });
    }
    return this._addOrderBy(field, direction);
  }
  orderByNumeric(field, direction) {
    return this._addOrderBy(field, direction, { numeric: true });
  }
  orderByCollate(field, direction) {
    return this._addOrderBy(field, direction, { collate: true });
  }
  /**
   * Group rows by the given fields. A grouped query must have a `.return()`
   * projection that selects each of them, and its aggregates, as in
   * `db.select("post").groupBy("author").return((p) => ({ author: p.author, posts: count(p) }))`.
   * It cannot be combined with {@link split}.
   */
  groupBy(...fields) {
    if (fields.length === 0) {
      throw new OrmError("groupBy() needs at least one field");
    }
    this.assertNotSplit("groupBy");
    return this.derive((next) => {
      next._groupBy = fields;
    });
  }
  /**
   * Group all rows into one, for table-wide aggregates. Needs a `.return()`
   * projection of aggregates, such as `count(u)` or `math.mean(u.age)`.
   */
  groupAll() {
    this.assertNotSplit("groupAll");
    return this.derive((next) => {
      next._groupBy = "ALL";
    });
  }
  /**
   * Emit one row per element of the given array fields. SurrealDB does not allow
   * SPLIT and GROUP BY in the same query, so this cannot be combined with
   * {@link groupBy} or {@link groupAll}. Call it before {@link return}.
   */
  split(...fields) {
    if (this._groupBy !== void 0) {
      throw new OrmError(
        "split() cannot be combined with groupBy() or groupAll(): SurrealDB does not allow SPLIT and GROUP in one query"
      );
    }
    if (this._entry) {
      throw new OrmError(
        "split() must come before return(): the projection was typed before the split"
      );
    }
    return this.derive((next) => {
      next._split = fields;
    });
  }
  assertNotSplit(method) {
    if (this._split && this._split.length > 0) {
      throw new OrmError(
        `${method}() cannot be combined with split(): SurrealDB does not allow SPLIT and GROUP in one query`
      );
    }
  }
  /**
   * Fetch these relations: the result holds the records they reach in place of
   * their ids, and its type says so. The paths add to those fetched already,
   * the table's own ({@link TableSchema.withFetch}) included. Call before
   * `.return()` so its callback sees the resolved links.
   */
  fetch(...fields) {
    if (this._entry) {
      throw new OrmError(
        "fetch() must come before return(): the projection was typed before the fetch"
      );
    }
    const paths = [.../* @__PURE__ */ new Set([...this._fetch ?? [], ...fields])];
    const resolved = fetchedSubjectSchema(this[__ctx].orm, this.tb, paths);
    return this.derive((next) => {
      next._fetch = paths;
      next._fetchResolvedType = resolved;
    });
  }
  /**
   * Fetch nothing: drop the relations the table fetches by default
   * ({@link TableSchema.withFetch}) and any given to `.fetch()` so far, so each
   * link comes back as its record id. A `.fetch()` after it fetches again.
   * Call it before `.return()` and `.split()`, which type the row.
   */
  withoutFetch() {
    if (this._entry !== void 0 || this._split && this._split.length > 0) {
      throw new OrmError(
        "withoutFetch() must come before return() and split(): they typed the row with what it fetches"
      );
    }
    return this.derive((next) => {
      next._fetch = void 0;
      next._fetchResolvedType = void 0;
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  displaySubject(ctx) {
    if (typeof this.subject === "string")
      return ctx.var(new Table(this.subject));
    if (Array.isArray(this.subject))
      return this.subject.map((name) => ctx.var(new Table(name))).join(", ");
    if (isWorkable(this.subject)) return this.subject[__display](ctx);
    return ctx.var(this.subject);
  }
  /**
   * Whether every sort key is computed in the projection under an alias: it is
   * when the query returns an object and is not grouped.
   *
   * Such a projection is a list of fields, and SurrealDB 3.0.x refuses to sort
   * one by a field it does not select ("Missing order idiom"), as 3.1 and 3.2
   * still do. It refuses to sort an object `VALUE { … }` at all. Each sort key
   * selected under its own alias, and dropped again with OMIT, sorts the rows by
   * the stored row's field on every version, as `VALUE { … }` does from 3.1 on.
   */
  hoistsEverySort() {
    return this._entryFields !== void 0 && this._groupBy === void 0;
  }
  /**
   * What one ORDER BY term sorts by: a field idiom, or the alias of a key
   * pushed onto `hoisted` for the projection to compute.
   */
  displaySortKey(ctx, spec, hoistAll, hoisted) {
    const hoist = (sql) => {
      let alias = `__order_${hoisted.length}`;
      if (this._split?.length) {
        const stored = resolveSubjectSchema(this[__ctx].orm, this.tb).schema;
        while (Object.hasOwn(stored, alias) || this._entryFields?.some(([key]) => key === alias))
          alias += "_";
      }
      hoisted.push({ alias, sql });
      return alias;
    };
    if (typeof spec.field === "string") {
      const path = escapeIdiomPath(spec.field);
      if (!hoistAll) return path;
      const bare = ctx.bareRowsOf === this[__ctx].id;
      return hoist(bare ? path : `$this.${path}`);
    }
    if (spec.hoist || hoistAll) return hoist(spec.field[__display](ctx));
    return spec.field[__display]({ ...ctx, bareRowsOf: this[__ctx].id });
  }
  /**
   * The ORDER BY clause. SurrealQL only sorts by field idioms, so an expression
   * term orders by an alias instead, and its SurrealQL is collected into
   * `hoisted` for the projection to compute under that alias. A query that
   * returns an object sorts by an alias for every term
   * ({@link hoistsEverySort}).
   */
  displayOrderBy(ctx, hoisted) {
    if (!this._orderBy || this._orderBy.length === 0) return "";
    const hoistAll = this.hoistsEverySort();
    const orderParts = this._orderBy.map((spec) => {
      let part = this.displaySortKey(ctx, spec, hoistAll, hoisted);
      if (spec.collate) part += " COLLATE";
      if (spec.numeric) part += " NUMERIC";
      if (spec.direction) part += ` ${spec.direction}`;
      return part;
    });
    return (
      /* surql */
      ` ORDER BY ${orderParts.join(", ")}`
    );
  }
  /**
   * The projection after `SELECT`. A hoisted sort key is computed beside the
   * selected fields under its alias and dropped again with OMIT, so it cannot be
   * combined with a return() of a single value (a VALUE projection has no OMIT
   * to drop the alias from) or with a grouped query (SurrealDB needs the sort
   * key to be a selected field).
   *
   * A grouped or split query has to name its keys as selected fields, which an
   * object `VALUE { … }` cannot do, so its object projection is a field list
   * (`email AS writer, count(true) AS posts`), as is that of a sorted query
   * ({@link hoistsEverySort}). SurrealDB rejects a grouped query with no
   * projection, and one that does not select each of its keys, so both are
   * reported here as an {@link OrmError}.
   */
  displayProjection(ctx, bare, hoisted, thing) {
    this.assertHoistedSortAllowed(hoisted);
    if (!this._entry) return this.displayUnprojected(hoisted, thing);
    const fields = this._entryFields;
    if (!bare && hoisted.length === 0)
      return (
        /* surql */
        `VALUE ${this._entry[__display](ctx)}`
      );
    const exprs = fields ? fields.map(([, field]) => field[__display](ctx)) : [this._entry[__display](ctx)];
    const keys = this._groupBy === "ALL" ? [] : this._groupBy ?? this._split ?? [];
    const kind = this._groupBy !== void 0 ? "groupBy" : "split";
    for (const key of keys) {
      if (!exprs.includes(escapeIdiomPath(key))) {
        throw new OrmError(
          `${kind}("${key}") needs the return() projection to select "${key}" as a field`
        );
      }
    }
    if (!fields) return (
      /* surql */
      `VALUE ${exprs[0]}`
    );
    return withHoisted(
      fields.map(([alias], i) => `${exprs[i]} AS ${escapeIdent(alias)}`).join(", "),
      hoisted
    );
  }
  /**
   * A hoisted sort key is selected beside the row's fields, so it cannot be
   * combined with a return() of a single value or with a grouped query.
   */
  assertHoistedSortAllowed(hoisted) {
    if (hoisted.length === 0) return;
    if (this._groupBy !== void 0) {
      throw new OrmError(
        "orderBy() with an expression cannot be combined with groupBy() or groupAll(): the sort key must be a selected field. Sort by a field, or by a name the return() projection selects."
      );
    }
    if (this._entry && !this._entryFields) {
      throw new OrmError(
        "orderBy() with an expression cannot be combined with a return() of a single value: the sort key would be returned with each row. Return an object, or sort in your code."
      );
    }
  }
  /**
   * The projection of a query with no return(): `*`, with any hoisted sort keys
   * beside it.
   *
   * A record selected by its id names that id again as `id`. SurrealDB 3.0.x
   * answers `SELECT * FROM user:ada` without the row's `id` when the record was
   * written earlier in the same transaction (a batch is one), though a select of
   * the whole table keeps it; on every other version the alias is the id the
   * row already has.
   */
  displayUnprojected(hoisted, thing) {
    if (this._groupBy !== void 0) {
      throw new OrmError(
        "groupBy() and groupAll() need a return() projection of aggregates: SurrealDB cannot group SELECT *"
      );
    }
    const all = this.subject instanceof RecordId ? `*, ${thing} AS id` : "*";
    return withHoisted(all, hoisted);
  }
  /** Split before projection or sorting. On 4.x an alias can hide the split
   * field, and a sort key omitted beside SPLIT is unavailable to ORDER BY.
   * Empty arrays can survive SPLIT as a row, but have no element to return.
   */
  displaySource(ctx, thing, hoisted) {
    const where = this._filter?.[__display](ctx);
    if (this._split?.length) {
      const paths = this._split.map(escapeIdiomPath);
      const nonempty = paths.map((path) => `${path} != []`).join(" AND ");
      const filter = where ? `(${where}) AND ${nonempty}` : nonempty;
      const source2 = `${thing} WHERE ${filter} SPLIT ${paths.join(", ")}`;
      const direct = !this._entry || this._entryFields?.every(
        ([key, field]) => isFieldPath(field) && field[__display](ctx) === escapeIdent(key)
      );
      return direct && hoisted.length === 0 ? source2 : `(SELECT * FROM ${source2})`;
    }
    let source = where ? `${thing} WHERE ${where}` : thing;
    if (this._groupBy) {
      source += this._groupBy === "ALL" ? " GROUP ALL" : ` GROUP BY ${this._groupBy.map(escapeIdiomPath).join(", ")}`;
    }
    return source;
  }
  /** FETCH runs on the projected object. Follow a selected link to its output
   * key, including repeated aliases and paths below a renamed parent.
   */
  fetchPaths() {
    const paths = this._fetch?.map(escapeIdiomPath) ?? [];
    if (!paths.length || !this._entryFields) return paths;
    const id = this[__ctx].id;
    const bare = displayContext({ contextId: id, bareRowsOf: id });
    const selected = /* @__PURE__ */ new Set();
    const visit = (key, field) => {
      if (isFieldPath(field)) {
        const source = field[__display](bare);
        for (const path of paths) {
          if (path === source || path.startsWith(`${source}.`))
            selected.add(key + path.slice(source.length));
        }
        return;
      }
      const nested = field[__fields];
      if (nested) {
        for (const [alias, child] of Object.entries(nested))
          visit(`${key}.${escapeIdent(alias)}`, child);
      }
    };
    for (const [alias, field] of this._entryFields)
      visit(escapeIdent(alias), field);
    return [...selected];
  }
  [__display](inp) {
    const grouped = this._groupBy !== void 0;
    const split = this._split !== void 0 && this._split.length > 0;
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id,
      bareRowsOf: grouped || split ? this[__ctx].id : void 0
    });
    const thing = this.displaySubject(ctx);
    const start = this._start !== void 0 ? ctx.var(this._start) : void 0;
    const limit = this._limit !== void 0 ? ctx.var(this._limit) : void 0;
    const hoisted = [];
    const orderBy = this.displayOrderBy(ctx, hoisted);
    const predicates = this.displayProjection(
      ctx,
      grouped || split,
      hoisted,
      thing
    );
    const source = this.displaySource(ctx, thing, hoisted);
    let query = (
      /* surql */
      `SELECT ${predicates} FROM ${this._only ? "ONLY " : ""}${source}`
    );
    query += orderBy;
    if (limit) query += /* surql */
    ` LIMIT ${limit}`;
    if (start) query += /* surql */
    ` START ${start}`;
    const fetch = this.fetchPaths();
    if (fetch.length > 0) query += /* surql */
    ` FETCH ${fetch.join(", ")}`;
    if (this._timeout)
      query += /* surql */
      ` TIMEOUT <duration> ${ctx.var(this._timeout)}`;
    return `(${query})`;
  }
};
function resolveFetchObject(schema, paths, orm2) {
  const tailsByHead = /* @__PURE__ */ new Map();
  for (const path of paths) {
    const dot = path.indexOf(".");
    const head = dot === -1 ? path : path.slice(0, dot);
    const tail = dot === -1 ? void 0 : path.slice(dot + 1);
    const tails = tailsByHead.get(head) ?? [];
    if (tail !== void 0) tails.push(tail);
    tailsByHead.set(head, tails);
  }
  const resolved = { ...schema.schema };
  for (const [head, tails] of tailsByHead) {
    const fieldType = resolved[head];
    if (fieldType) resolved[head] = resolveFetchField(fieldType, tails, orm2);
  }
  return schema instanceof ModelType ? new ModelType(resolved, schema.model, schema.tb, schema.usesModelBase) : new ObjectType(resolved);
}
function resolveFetchField(fieldType, tails, orm2) {
  if (fieldType instanceof RecordType) {
    return resolveFetchRecord(fieldType, tails, orm2);
  }
  if (fieldType instanceof UnionType) {
    return new UnionType(
      fieldType.schema.map(
        (member) => resolveFetchField(member, tails, orm2)
      )
    );
  }
  if (fieldType instanceof OptionType) {
    return new OptionType(resolveFetchField(fieldType.schema, tails, orm2));
  }
  if (fieldType instanceof ArrayType) {
    return resolveFetchArray(fieldType, tails, orm2);
  }
  if (fieldType instanceof ObjectType && tails.length > 0) {
    return resolveFetchObject(fieldType, tails, orm2);
  }
  return fieldType;
}
function resolveFetchRecord(fieldType, tails, orm2) {
  const tb = fieldType.tb;
  if (typeof tb === "string") {
    return resolveFetchTable(tb, tails, orm2);
  }
  if (!Array.isArray(tb)) return fieldType;
  return new UnionType(tb.map((table) => resolveFetchTable(table, tails, orm2)));
}
function resolveFetchTable(tb, tails, orm2) {
  const target = orm2.tables[tb];
  if (!target) return new ObjectType({ id: new RecordType(tb) });
  return tails.length === 0 ? target.schema : resolveFetchObject(target.schema, tails, orm2);
}
function resolveFetchArray(fieldType, tails, orm2) {
  if (Array.isArray(fieldType.schema)) return fieldType;
  return new ArrayType(resolveFetchField(fieldType.schema, tails, orm2));
}

// src/query/create.ts
import { RecordId as RecordId2, Table as Table2 } from "surrealdb";

// src/schema/arguments.ts
import { Exit as Exit3, Schema, SchemaParser } from "effect";
import {
  BoundExcluded,
  BoundIncluded,
  RecordIdRange
} from "surrealdb";
function targetOf(name, table, keys) {
  if (keys.length === 0 || keys[0] === void 0 && !hasDescriptor(table))
    return name;
  return fromRawKey(table, keys[0]);
}
function checkedRange(table, range) {
  const bound = (value) => {
    if (!value) return void 0;
    const key = keyFor(table, value.value);
    return value instanceof BoundIncluded ? new BoundIncluded(key) : new BoundExcluded(key);
  };
  return new RecordIdRange(range.table, bound(range.begin), bound(range.end));
}
function checkDerived(table, fields) {
  const names = keyNames(table);
  for (const name of names) {
    if (fields.some((field) => field === name || field.startsWith(`${name}.`))) {
      throw new OrmError(`Cannot write derived key field "${name}"`);
    }
  }
}
var encoders = /* @__PURE__ */ new WeakMap();
function inputFor(tables, subject, operation, data) {
  return typeof subject === "string" ? encodeInput(tables[subject], operation, data) : data;
}
function encodeInput(table, operation, data) {
  const descriptor = descriptorOf(table);
  if (!descriptor) return data;
  const codec = descriptor[operation];
  if (!codec) throw new OrmError(`The descriptor has no ${operation} schema`);
  let encode = encoders.get(codec);
  if (!encode) {
    const parse = SchemaParser.encodeUnknownExit(
      Schema.make(codec.ast),
      { onExcessProperty: "error" }
    );
    encode = (input, op) => {
      const result = parse(input);
      if (Exit3.isFailure(result))
        throw new OrmError(`Invalid generated ${op} input`);
      return result.value;
    };
    encoders.set(codec, encode);
  }
  return encode(data, operation);
}
function insertData(table, data) {
  if (!hasDescriptor(table)) return data;
  const one = (row) => {
    if (!row || typeof row !== "object")
      throw new OrmError(`Expected a row for "${table.tb}"`);
    checkDerived(table, Object.keys(row));
    if (!("id" in row)) return encodeInput(table, "create", row);
    const { id, ...content } = row;
    const encoded = encodeInput(table, "create", content);
    if (!encoded || typeof encoded !== "object")
      throw new OrmError("Expected an encoded record");
    return { ...encoded, id: recordFor(table, id) };
  };
  return Array.isArray(data) ? data.map(one) : one(data);
}
function changedPaths(patch) {
  if (patch.op === "test") return [];
  const paths = patch.op === "move" ? [patch.from, patch.path] : [patch.path];
  return paths.map((path) => {
    const [key] = path.replace(/^\//, "").split("/");
    if (!key)
      throw new OrmError(
        "A root patch cannot replace a record with derived key fields"
      );
    return key.replaceAll("~1", "/").replaceAll("~0", "~");
  });
}
function writtenNames(state) {
  const keys = [
    state._set,
    state._merge,
    state._replace,
    state._content
  ].flatMap(
    (value) => value && typeof value === "object" ? Object.keys(value) : []
  );
  return keys.concat(
    state._unset ?? [],
    state._patch?.flatMap(changedPaths) ?? []
  );
}
function checkWrite(tables, subject, state, operation = "merge") {
  for (const name of typeof subject === "string" ? [subject] : subject) {
    const table = tables[name];
    if (!hasDescriptor(table)) continue;
    const fields = writtenNames(state);
    const presence = descriptorOf(table)?.presence;
    for (const field of fields) {
      const name2 = presence && Object.hasOwn(presence, field) ? field : field.split(".")[0];
      if (name2 && presence?.[name2]?.[operation] === "excluded")
        throw new OrmError(
          `Field "${name2}" cannot be modified by this operation`
        );
    }
    checkDerived(table, fields);
  }
}

// src/query/defaults.ts
import { escapeIdent as escapeIdent2 } from "surrealdb";
function schemaDefaults(schema) {
  if (!(schema instanceof ObjectType)) return [];
  const defaults = [];
  for (const [key, type] of Object.entries(
    schema.schema
  )) {
    if (key !== "id" && type._default !== void 0)
      defaults.push([key, type._default]);
  }
  return defaults;
}
function resolve(value) {
  return typeof value === "function" ? value() : value;
}
function isPlainObject2(value) {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function fillRecord(record, defaults) {
  const filled = { ...record };
  for (const [field, value] of defaults) {
    if (filled[field] === void 0) filled[field] = resolve(value);
  }
  return filled;
}
function fillData(data, defaults) {
  if (defaults.length === 0) return data;
  if (Array.isArray(data))
    return data.map(
      (row) => isPlainObject2(row) ? fillRecord(row, defaults) : row
    );
  return isPlainObject2(data) ? fillRecord(data, defaults) : data;
}
var containsExpr = (value) => Array.isArray(value) ? value.some(containsExpr) : isPlainObject2(value) && Object.values(value).some((v) => v instanceof SurqlExpression);
function renderData(data, ctx) {
  if (!containsExpr(data)) return ctx.var(data);
  if (Array.isArray(data))
    return `[${data.map((row) => renderData(row, ctx)).join(", ")}]`;
  const entries = Object.entries(data).filter(([, v]) => v !== void 0).map(([k, v]) => `${escapeIdent2(k)}: ${renderValue(v, ctx)}`);
  return `{ ${entries.join(", ")} }`;
}
function withDefaults(state, defaults) {
  if (defaults.length === 0) return state;
  const next = { ...state };
  const mode = state._modificationMode;
  if (mode === void 0 || mode === "set") {
    const set = { ...state._set };
    const covers = (key, field) => key === field || key.startsWith(`${field}.`);
    for (const [field, value] of defaults) {
      const present = Object.keys(set).some((k) => covers(k, field)) || (state._unset ?? []).some((u) => covers(u, field));
      if (!present) set[field] = resolve(value);
    }
    if (Object.keys(set).length > 0) next._set = set;
  } else if (mode === "content") {
    next._content = fillData(state._content, defaults);
  } else if (mode === "merge") {
    next._merge = fillData(state._merge, defaults);
  }
  return next;
}
function fillValues(fields, rows, defaults) {
  const missing = defaults.filter(([f]) => !fields.includes(f));
  const listed = defaults.filter(([f]) => fields.includes(f)).map(([f, v]) => [fields.indexOf(f), v]);
  return {
    fields: [...fields, ...missing.map(([f]) => f)],
    rows: rows.map((row) => {
      const filled = [...row];
      for (const [index, value] of listed) {
        if (filled[index] === void 0) filled[index] = resolve(value);
      }
      return [...filled, ...missing.map(([, v]) => resolve(v))];
    })
  };
}

// src/query/modification-methods.ts
function assertDottedRootsSupplied(data) {
  for (const key of Object.keys(data)) {
    const dot = key.indexOf(".");
    if (dot === -1) continue;
    const root = key.slice(0, dot);
    if (data[root] !== void 0) continue;
    throw new OrmError(
      `set() key "${key}" writes into "${root}", but "${root}" is not set in the same call. Set the parent object in full alongside it (for example .set({ ${root}: { \u2026 }, "${key}": \u2026 })): CREATE and RELATE would otherwise store a partial object that cannot be read back.`
    );
  }
}
function checkModificationMode(currentMode, newMode) {
  if (currentMode && currentMode !== newMode) {
    throw new OrmError(
      `Cannot use ${newMode}() when ${currentMode}() has already been used`
    );
  }
}
function applySet(state, data) {
  checkModificationMode(state._modificationMode, "set");
  state._modificationMode = "set";
  const processedData = processSetOperators(data);
  state._set = { ...state._set, ...processedData };
}
function applyUnset(state, fields) {
  checkModificationMode(state._modificationMode, "set");
  state._modificationMode = "set";
  state._unset = [...state._unset || [], ...fields];
}
function applyContent(state, data) {
  checkModificationMode(state._modificationMode, "content");
  state._modificationMode = "content";
  state._content = data;
}
function applyMerge(state, data) {
  checkModificationMode(state._modificationMode, "merge");
  state._modificationMode = "merge";
  state._merge = data;
}
function applyPatch(state, operations) {
  checkModificationMode(state._modificationMode, "patch");
  state._modificationMode = "patch";
  state._patch = operations;
}
function applyReplace(state, data) {
  checkModificationMode(state._modificationMode, "replace");
  state._modificationMode = "replace";
  state._replace = data;
}
function displaySetUnsetClause(state, ctx) {
  const unset = state._unset ?? [];
  const assignments = state._set ? generateSetAssignments(state._set, ctx) : [];
  if (assignments.length > 0) {
    for (const path of unset) {
      assignments.push(`${escapeIdiomPath(path)} = NONE`);
    }
    return ` SET ${assignments.join(", ")}`;
  }
  if (unset.length > 0) {
    return ` UNSET ${unset.map(escapeIdiomPath).join(", ")}`;
  }
  return "";
}
function displayModificationClause(state, ctx) {
  if (state._content) {
    return (
      /* surql */
      ` CONTENT ${renderData(state._content, ctx)}`
    );
  }
  if (state._merge) {
    return (
      /* surql */
      ` MERGE ${renderData(state._merge, ctx)}`
    );
  }
  if (state._patch) {
    return (
      /* surql */
      ` PATCH ${ctx.var(state._patch)}`
    );
  }
  if (state._replace) {
    return (
      /* surql */
      ` REPLACE ${ctx.var(state._replace)}`
    );
  }
  if (state._set || state._unset) {
    return displaySetUnsetClause(state, ctx);
  }
  return "";
}

// src/query/validate-input.ts
function computedFieldsOf(orm2, tb) {
  const schema = orm2.tables[tb];
  return schema?.computedFields ?? [];
}
function implicitFieldsOf(orm2, tb) {
  const schema = orm2.tables[tb];
  const descriptor = descriptorOf(schema);
  if (descriptor)
    return Object.keys(descriptor.presence).filter(
      (key) => descriptor.presence[key]?.create !== "required"
    );
  return "from" in schema ? ["id", "in", "out"] : ["id"];
}
var isPlainRecord = (value) => {
  if (typeof value !== "object" || value === null) return false;
  if (value instanceof SurqlExpression || isWorkable(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
function writtenFields(state) {
  const written = /* @__PURE__ */ new Set();
  const mode = state._modificationMode;
  if (mode === "set" || mode === "merge") {
    const data = mode === "set" ? state._set : state._merge;
    if (data === void 0) return written;
    if (!isPlainRecord(data)) return void 0;
    for (const [key, value] of Object.entries(data)) {
      if (value !== void 0) written.add(key.split(".")[0]);
    }
  }
  for (const key of state._unset ?? []) {
    written.delete(key.split(".")[0]);
  }
  return written;
}
function validateWrite(orm2, tb, schema, state, kind) {
  if (!(schema instanceof ObjectType)) return;
  if (hasDescriptor(orm2.tables[tb]) && (state._content !== void 0 || state._replace !== void 0 || state._merge !== void 0))
    return;
  const computed = computedFieldsOf(orm2, tb);
  const implicit = implicitFieldsOf(orm2, tb);
  const fills = kind === "create";
  const issues = [];
  if (state._content !== void 0) {
    issues.push(
      ...checkRecord(schema, state._content, {
        mode: "create",
        implicit,
        computed,
        fills
      })
    );
  }
  if (state._replace !== void 0) {
    issues.push(
      ...checkRecord(schema, state._replace, {
        mode: "create",
        implicit,
        computed,
        fills: false
      })
    );
  }
  if (state._merge !== void 0)
    issues.push(
      ...checkRecord(schema, state._merge, { mode: "update", computed })
    );
  if (state._set !== void 0)
    issues.push(...checkSet(schema, state._set, computed));
  const wholeRecord = state._content !== void 0 || state._replace !== void 0;
  const newRecord = kind !== "update";
  if (newRecord && !wholeRecord && state._modificationMode !== "patch") {
    const written = writtenFields(state);
    if (written !== void 0)
      issues.push(
        ...checkRequired(schema, written, { implicit, computed, fills })
      );
  }
  throwIfInvalid(issues, tb);
}

// src/query/write-fetch.ts
function writeFetchPaths(orm2, tb, ret, before) {
  if (ret !== void 0 && ret !== "after" && !(before && ret === "before")) {
    return [];
  }
  return defaultFetchOf(orm2, tb);
}
function fetchedWriteRow(orm2, row, paths) {
  if (paths.length === 0 || !(row instanceof ObjectType)) return row;
  return resolveFetchObject(row, paths, orm2);
}
function displayFetchedWrite(query, only, paths) {
  if (paths.length === 0) return `(${query})`;
  const fetch = paths.map(escapeIdiomPath).join(", ");
  return `(SELECT * FROM ${only ? "ONLY " : ""}(${query}) FETCH ${fetch})`;
}

// src/query/create.ts
var CreateQuery = class extends Query {
  constructor(orm2, tb, id) {
    super();
    this.tb = tb;
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this._lenient = true;
    this._id = id;
  }
  tb;
  [__ctx];
  _only = false;
  get schema() {
    return this[__ctx].orm.tables[this.tb].schema;
  }
  get [__type]() {
    const schema = this._return && typeof this._return !== "string" ? this._return[__type] : fetchedWriteRow(this[__ctx].orm, this.schema, this.fetchPaths());
    return this._only ? schema : t_exports.array(schema);
  }
  /** The relations the result fetches: the table's `withFetch()` paths. */
  fetchPaths() {
    return writeFetchPaths(this[__ctx].orm, this.tb, this._return, false);
  }
  only() {
    return this.derive((next) => {
      next._only = true;
    });
  }
  /**
   * Set fields. Fields that are not set are absent from the result, so the
   * result only types the fields that are known to be there.
   */
  set(data) {
    assertDottedRootsSupplied(data);
    return this.derive((next) => {
      applySet(next, data);
    });
  }
  content(data) {
    return this.derive((next) => {
      applyContent(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "create", data)
      );
      next._lenient = false;
    });
  }
  /** Merge fields into the record. Fields that are not merged are absent from the result. */
  merge(data) {
    return this.derive((next) => {
      applyMerge(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "merge", data)
      );
    });
  }
  patch(operations) {
    return this.derive((next) => {
      applyPatch(next, operations);
    });
  }
  /** Replace the record. REPLACE does not apply defaults, so only the given fields are known. */
  replace(data) {
    return this.derive((next) => {
      applyReplace(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "content", data)
      );
    });
  }
  return(value) {
    if (typeof value === "function") {
      const record = actionable({
        [__ctx]: this[__ctx],
        [__type]: this.schema,
        [__display]: ({ contextId }) => {
          return contextId === this[__ctx].id ? "$this" : "$parent";
        }
      });
      const inheritable = value(record);
      const workable = inheritableIntoWorkable(inheritable);
      const ret = sanitizeWorkable(workable);
      return this.derive((next) => {
        next._return = ret;
      });
    }
    const mode = value;
    return this.derive((next) => {
      next._return = mode;
      next._skipParse = mode === "diff";
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  validateInput() {
    validateWrite(this[__ctx].orm, this.tb, this.schema, this, "create");
  }
  [__display](inp) {
    checkWrite(this[__ctx].orm.tables, this.tb, this, "create");
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    let target;
    if (this._id !== void 0) {
      const recordId = new RecordId2(this.tb, this._id);
      target = ctx.var(recordId);
    } else {
      target = ctx.var(new Table2(this.tb));
    }
    let query = (
      /* surql */
      `CREATE ${this._only ? "ONLY " : ""}${target}`
    );
    query += displayModificationClause(
      withDefaults(this, schemaDefaults(this.schema)),
      ctx
    );
    if (this._return) {
      if (typeof this._return === "string") {
        query += /* surql */
        ` RETURN ${this._return.toUpperCase()}`;
      } else {
        query += /* surql */
        ` RETURN VALUE ${this._return[__display](ctx)}`;
      }
    }
    if (this._timeout) {
      query += /* surql */
      ` TIMEOUT ${ctx.var(this._timeout)}`;
    }
    return displayFetchedWrite(query, this._only, this.fetchPaths());
  }
};

// src/query/delete.ts
import { Table as Table3 } from "surrealdb";
var DeleteQuery = class extends Query {
  [__ctx];
  _only = false;
  _filter;
  _return;
  _timeout;
  tb;
  subject;
  constructor(orm2, subject) {
    super();
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this._lenient = true;
    this.subject = subject;
    if (typeof subject === "string") {
      this.tb = subject;
    } else if (isWorkable(subject)) {
      this.tb = subject[__type].tb;
    } else {
      this.tb = subject.table.name;
    }
  }
  get schema() {
    return resolveSubjectSchema(this[__ctx].orm, this.tb);
  }
  get [__type]() {
    let type;
    if (this._return === void 0 || this._return === "none") {
      type = this._only ? t_exports.option(t_exports.never()) : t_exports.array(t_exports.never());
    } else if (this._return === "after") {
      const element = t_exports.option(t_exports.never());
      type = this._only ? element : t_exports.array(element);
    } else {
      const schema = typeof this._return !== "string" ? this._return[__type] : this.schema;
      type = this._only ? schema : t_exports.array(schema);
    }
    return type;
  }
  only() {
    return this.derive((next) => {
      next._only = true;
    });
  }
  where(input) {
    const tb = actionable({
      [__ctx]: this[__ctx],
      [__type]: resolveSubjectSchema(this[__ctx].orm, this.tb),
      [__display]: ({ contextId }) => {
        return contextId === this[__ctx].id ? "$this" : "$parent";
      }
    });
    const condition = typeof input === "function" ? input(tb) : whereFromObject(tb, input);
    if (!condition) return this;
    const filter = sanitizeWorkable(condition);
    return this.derive((next) => {
      next._filter = andWhere(next._filter, filter);
    });
  }
  /** Remove every `.where()` condition set so far. */
  clearWhere() {
    return this.derive((next) => {
      next._filter = void 0;
    });
  }
  return(value) {
    if (typeof value === "function") {
      const tb = actionable({
        [__ctx]: this[__ctx],
        [__type]: this.schema,
        [__display]: ({ contextId }) => {
          return contextId === this[__ctx].id ? "$before" : "$parent";
        }
      });
      const predicable = value(tb);
      const workable = inheritableIntoWorkable(
        predicable
      );
      const ret = sanitizeWorkable(workable);
      return this.derive((next) => {
        next._return = ret;
      });
    }
    const mode = value;
    return this.derive((next) => {
      next._return = mode;
      next._skipParse = mode === "diff";
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  [__display](inp) {
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    const thing = typeof this.subject === "string" ? ctx.var(new Table3(this.subject)) : isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
    let query = (
      /* surql */
      `DELETE ${this._only ? "ONLY " : ""}${thing}`
    );
    if (this._filter)
      query += /* surql */
      ` WHERE ${this._filter[__display](ctx)}`;
    if (this._return) {
      if (typeof this._return === "string") {
        query += /* surql */
        ` RETURN ${this._return.toUpperCase()}`;
      } else {
        query += /* surql */
        ` RETURN VALUE ${this._return[__display](ctx)}`;
      }
    }
    if (this._timeout) {
      query += /* surql */
      ` TIMEOUT ${ctx.var(this._timeout)}`;
    }
    return `(${query})`;
  }
};

// src/query/insert.ts
import { escapeIdent as escapeIdent3, Table as Table4 } from "surrealdb";
var InsertQuery = class extends Query {
  constructor(orm2, tb, data) {
    super();
    this.tb = tb;
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    const table = orm2.tables[tb];
    if (!table) throw new OrmError(`Unknown table "${tb}"`);
    this._data = data === void 0 ? void 0 : insertData(table, data);
  }
  tb;
  [__ctx];
  _data;
  _fields;
  _values;
  _ignore;
  _onDuplicate;
  _return;
  _timeout;
  get schema() {
    return this[__ctx].orm.tables[this.tb].schema;
  }
  get [__type]() {
    if (this._return && typeof this._return !== "string") {
      return t_exports.array(this._return[__type]);
    }
    return t_exports.array(
      fetchedWriteRow(this[__ctx].orm, this.schema, this.fetchPaths())
    );
  }
  /** The relations the result fetches: the table's `withFetch()` paths. */
  fetchPaths() {
    return writeFetchPaths(this[__ctx].orm, this.tb, this._return, false);
  }
  fields(fields) {
    if (this._data) {
      throw new OrmError("Cannot use fields() with object-style insert");
    }
    if (hasDescriptor(this[__ctx].orm.tables[this.tb]) && new Set(fields).size !== fields.length)
      throw new OrmError("Duplicate insertion field");
    if (this._values)
      throw new OrmError("Cannot change INSERT fields after values()");
    checkDerived(this[__ctx].orm.tables[this.tb], fields);
    const columns = [...fields];
    const next = this.derive((query) => {
      query._fields = columns;
    });
    return Object.assign(next, { columns: Object.freeze(columns) });
  }
  values(...rows) {
    if (this._data) {
      throw new OrmError("Cannot use values() with object-style insert");
    }
    if (!this._fields) {
      throw new OrmError("Must call fields() before values()");
    }
    for (const row of rows) {
      if (row.length !== this._fields.length) {
        throw new OrmError(
          `Value row length (${row.length}) does not match fields length (${this._fields.length})`
        );
      }
    }
    const table = this[__ctx].orm.tables[this.tb];
    const fields = this._fields;
    const values = !hasDescriptor(table) ? rows : rows.map((row) => {
      const encoded = insertData(
        table,
        Object.fromEntries(fields.map((key, i) => [key, row[i]]))
      );
      if (!encoded || typeof encoded !== "object")
        throw new OrmError("Expected an encoded record");
      return fields.map((key) => Reflect.get(encoded, key));
    });
    return this.derive((next) => {
      next._values = [...next._values ?? [], ...values];
    });
  }
  /**
   * Add an `IGNORE` clause so duplicate records are silently skipped.
   *
   * @throws {OrmError} If {@link onDuplicate} has already been called.
   */
  ignore() {
    if (this._onDuplicate) {
      throw new OrmError("Cannot use both ignore() and onDuplicate()");
    }
    return this.derive((next) => {
      next._ignore = true;
    });
  }
  /**
   * Add an `ON DUPLICATE KEY UPDATE` clause.
   *
   * A row that conflicts is updated, not inserted, so the rows returned may be
   * records the update did not fully write. Only the id is typed as present.
   *
   * @param updates - Fields and values to update on conflict.
   * @throws {OrmError} If {@link ignore} has already been called.
   */
  onDuplicate(updates) {
    if (this._ignore) {
      throw new OrmError("Cannot use both ignore() and onDuplicate()");
    }
    checkWrite(this[__ctx].orm.tables, this.tb, { _set: updates });
    const processedData = processSetOperators(
      updates
    );
    return this.derive((next) => {
      next._onDuplicate = processedData;
      next._lenient = true;
    });
  }
  return(value) {
    if (typeof value === "function") {
      const tb = actionable({
        [__ctx]: this[__ctx],
        [__type]: this.schema,
        [__display]: ({ contextId }) => {
          return contextId === this[__ctx].id ? "$this" : "$parent";
        }
      });
      const predicable = value(tb);
      const workable = inheritableIntoWorkable(
        predicable
      );
      const ret = sanitizeWorkable(workable);
      return this.derive((next) => {
        next._return = ret;
      });
    }
    const mode = value;
    return this.derive((next) => {
      next._return = mode;
      next._skipParse = mode === "diff";
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  validateInput() {
    const schema = this.schema;
    if (!(schema instanceof ObjectType)) return;
    const orm2 = this[__ctx].orm;
    const options = {
      mode: "create",
      implicit: implicitFieldsOf(orm2, this.tb),
      computed: computedFieldsOf(orm2, this.tb)
    };
    const issues = [];
    if (hasDescriptor(orm2.tables[this.tb])) {
      if (this._onDuplicate)
        throwIfInvalid(
          checkSet(schema, this._onDuplicate, options.computed),
          this.tb
        );
      return;
    }
    if (this._data !== void 0) {
      if (Array.isArray(this._data)) {
        this._data.forEach((row, i) => {
          issues.push(...checkRecord(schema, row, options, `[${i}]`));
        });
      } else {
        issues.push(...checkRecord(schema, this._data, options));
      }
    } else if (this._fields && this._values) {
      const fields = this._fields;
      this._values.forEach((values, i) => {
        const row = Object.fromEntries(fields.map((f, j) => [f, values[j]]));
        issues.push(...checkRecord(schema, row, options, `[${i}]`));
      });
    }
    if (this._onDuplicate) {
      issues.push(...checkSet(schema, this._onDuplicate, options.computed));
    }
    throwIfInvalid(issues, this.tb);
  }
  [__display](inp) {
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    const table = ctx.var(new Table4(this.tb));
    let query = (
      /* surql */
      "INSERT"
    );
    if (this._ignore) query += /* surql */
    " IGNORE";
    query += /* surql */
    ` INTO ${table}`;
    const defaults = schemaDefaults(this.schema);
    if (this._data) {
      query += /* surql */
      ` ${renderData(fillData(this._data, defaults), ctx)}`;
    } else if (this._fields && this._values) {
      const filled = fillValues(this._fields, this._values, defaults);
      query += /* surql */
      ` (${filled.fields.map(escapeIdent3).join(", ")})`;
      const valueGroups = filled.rows.map(
        (row) => `(${row.map((v) => renderValue(v, ctx)).join(", ")})`
      );
      query += /* surql */
      ` VALUES ${valueGroups.join(", ")}`;
    }
    if (this._onDuplicate) {
      const assignments = generateSetAssignments(this._onDuplicate, ctx);
      query += /* surql */
      ` ON DUPLICATE KEY UPDATE ${assignments.join(", ")}`;
    }
    if (this._return) {
      if (typeof this._return === "string") {
        query += /* surql */
        ` RETURN ${this._return.toUpperCase()}`;
      } else {
        query += /* surql */
        ` RETURN VALUE ${this._return[__display](ctx)}`;
      }
    }
    if (this._timeout) {
      query += /* surql */
      ` TIMEOUT ${ctx.var(this._timeout)}`;
    }
    return displayFetchedWrite(query, false, this.fetchPaths());
  }
};

// src/query/live.ts
import { Cause as Cause2, Deferred as Deferred2, Effect as Effect6, Exit as Exit4, Fiber, Scope, Stream } from "effect";
import {
  BoundQuery as BoundQuery4,
  LiveQueryId,
  Surreal as Surreal2,
  SurrealCallTerminatedError,
  SurrealConnectionUnavailableError,
  SurrealLiveClosedError,
  Table as Table5,
  Uuid
} from "surrealdb";
var SEARCH_OPERATOR = /@\d*(?:,?(?:AND|OR))?@|<\|/;
var QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|⟨[^⟩]*⟩/g;
function refuseSearchPredicate(condition, contextId) {
  const sql = condition[__display](displayContext({ contextId }));
  if (!SEARCH_OPERATOR.test(sql.replace(QUOTED, ""))) return;
  throw new OrmError(
    "A live query cannot filter by a full-text match or a KNN predicate, anywhere in the filter. SurrealDB accepts one, but at the top of the filter, alone or inside and(), or() and not(), it never causes a notification. Inside a subquery it did deliver on 3.2.3, but that is untested on other versions, so it is refused there too. Filter by a plain condition, or use select() and refetch when the table changes."
  );
}
function endOf(cause) {
  if (Cause2.hasInterruptsOnly(cause)) return "quiet";
  const error = Cause2.squash(cause);
  if (error instanceof SurrealLiveClosedError) {
    if (error.reason === "killed") return "killed";
    if (error.reason === "disconnected") return "quiet";
    if ((error.cause instanceof SurrealConnectionUnavailableError || error.cause instanceof SurrealCallTerminatedError) && error.cause.reason === "closed")
      return "quiet";
  }
  if (error instanceof DOMException && error.name === "AbortError")
    return "quiet";
  return "failed";
}
function registerLive(plan, decode2) {
  return Effect6.gen(function* () {
    const db = yield* Surreal2;
    const decoder = decode2 === void 0 ? void 0 : decoderOf(decode2);
    if (plan.managed !== void 0) {
      const { resource, fields } = plan.managed;
      return decoder === void 0 ? yield* db.live(resource, fields) : yield* db.live(resource, { ...fields, decoder });
    }
    const [uuid] = yield* db.query(plan.query);
    if (!(uuid instanceof Uuid)) {
      return yield* Effect6.fail(
        new OrmError(
          `LIVE SELECT answered ${typeof uuid}, not the id of a live query`
        )
      );
    }
    const id = LiveQueryId(uuid.toString());
    return decoder === void 0 ? yield* db.liveOf(id) : yield* db.liveOf(id, { decoder });
  });
}
var registerScoped = (plan) => Effect6.gen(function* () {
  const scope = yield* Scope.make();
  const handle = yield* registerLive(plan).pipe(
    Scope.provide(scope),
    Effect6.onError((cause) => Scope.close(scope, Exit4.failCause(cause)))
  );
  const id = yield* handle.id.current;
  return { handle, scope, id };
}).pipe(
  Effect6.mapError(
    (error) => error instanceof SurrealLiveClosedError && error.cause !== void 0 ? error.cause : error
  )
);
var LiveSubscription = class {
  constructor(registration, mapValue, id, managed, signal) {
    this.managed = managed;
    this.#registration = registration;
    this.#id = id;
    this.#mapValue = mapValue;
    if (signal?.aborted) void this.kill();
    else if (signal) {
      const onAbort = () => void this.kill();
      signal.addEventListener("abort", onAbort, { once: true });
      this.#unlisten = () => signal.removeEventListener("abort", onAbort);
    }
    this.#followIds = managed ? Effect6.runFork(
      Stream.runForEach(
        registration.handle.id.changes,
        (next) => Effect6.sync(() => {
          this.#id = next;
        })
      ).pipe(Effect6.ignore)
    ) : void 0;
  }
  managed;
  #id;
  #alive = true;
  #killed;
  #unlisten;
  #registration;
  /** Completed by {@link kill}, which ends every stream over the subscription. */
  #ended = Deferred2.makeUnsafe();
  #followIds;
  #mapValue;
  /** The messages of `handle`'s events: no gap, and the end as the last message. */
  #messagesOf(observe) {
    const events = this.#registration.handle.events;
    const source = observe ? Stream.tap(
      events,
      (event) => Effect6.sync(() => {
        if (event.action === "GAP") observe({ reason: "gap" });
      })
    ) : events;
    const changes = source.pipe(
      // A gap is a restart after a reconnect, not a change of a record.
      Stream.filter(
        (event) => event.action !== "GAP"
      ),
      Stream.mapEffect(
        (event) => Effect6.try({
          try: () => ({
            action: event.action,
            recordId: event.id,
            value: this.#mapValue(event.value)
          }),
          catch: (error) => error
        })
      )
    );
    const ended2 = Stream.unwrap(
      Effect6.sync(() => {
        this.#end();
        return Stream.empty;
      })
    );
    return Stream.concat(changes, ended2).pipe(
      Stream.catchCause(
        (cause) => Stream.unwrap(
          Effect6.sync(() => {
            if (!this.#alive) return Stream.empty;
            this.#end();
            const end = endOf(cause);
            if (end === "killed") return Stream.succeed({ action: "KILLED" });
            if (end === "quiet") return Stream.empty;
            return Stream.fail(Cause2.squash(cause));
          })
        )
      ),
      Stream.interruptWhen(Deferred2.await(this.#ended))
    );
  }
  /**
   * The id of the underlying live subscription. A managed subscription is
   * re-registered when the connection is re-established, which changes its id.
   */
  get id() {
    return this.#id;
  }
  /**
   * Whether the subscription is still delivering notifications. It turns
   * `false` once the subscription is killed (by {@link kill}, by the server, or
   * by an aborted signal) or its session goes away.
   */
  get isAlive() {
    return this.#alive;
  }
  /**
   * Whether the SDK re-registers this subscription after the connection drops
   * and reconnects. An unmanaged subscription ends instead.
   */
  get isManaged() {
    return this.managed;
  }
  /**
   * The notifications, as a `Stream`: each change, and `KILLED` last when the
   * server ends the query. It ends when the subscription does.
   */
  get messages() {
    return this.#alive ? this.#messagesOf() : Stream.empty;
  }
  /**
   * Subscribe to notifications. Returns a function that unsubscribes this
   * handler (it does not kill the subscription — use {@link kill} for that).
   * Supply `observe` for registration gaps, terminal signals and source errors.
   * Without it, failed stream callbacks keep their existing asynchronous error behavior.
   */
  subscribe(handler, observe) {
    if (!this.#alive) {
      observe?.({ reason: "ended" });
      return () => {
      };
    }
    let stopped = false;
    const fiber = Effect6.runFork(
      Stream.runForEach(
        this.#messagesOf(observe),
        (message) => Effect6.sync(() => {
          if (!stopped) handler(message);
        })
      )
    );
    fiber.addObserver((exit) => {
      if (stopped) return;
      if (Exit4.isSuccess(exit)) {
        observe?.({ reason: "ended" });
        return;
      }
      if (Cause2.hasInterruptsOnly(exit.cause)) return;
      const error = Cause2.squash(exit.cause);
      if (observe) {
        observe({
          reason: error instanceof SurrealLiveClosedError && error.reason === "overflow" ? "overflow" : "source",
          error
        });
        return;
      }
      queueMicrotask(() => {
        throw error;
      });
    });
    return () => {
      if (stopped) return;
      stopped = true;
      Effect6.runFork(Fiber.interrupt(fiber));
    };
  }
  /** Async-iterate notifications: `for await (const msg of sub) { … }`. */
  [Symbol.asyncIterator]() {
    return Stream.toAsyncIterable(this.messages)[Symbol.asyncIterator]();
  }
  /** The subscription is over: it delivers nothing more. */
  #end() {
    if (!this.#alive) return;
    this.#alive = false;
    if (this.#followIds) Effect6.runFork(Fiber.interrupt(this.#followIds));
    this.#unlisten?.();
    this.#unlisten = void 0;
  }
  /**
   * Kill the live subscription and stop receiving updates. It never rejects:
   * a query whose connection is gone has ended with it.
   */
  kill() {
    this.#end();
    Deferred2.doneUnsafe(this.#ended, Exit4.void);
    this.#killed ??= Effect6.runPromise(
      Scope.close(this.#registration.scope, Exit4.void).pipe(
        Effect6.catchCause(() => Effect6.void)
      )
    );
    return this.#killed;
  }
};
var LiveQuery = class {
  [__ctx];
  _filter;
  _entry;
  _fetch;
  _fetchResolvedType;
  _diff = false;
  tb;
  subject;
  constructor(orm2, subject) {
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this.subject = subject;
    if (typeof subject === "string") {
      this.tb = subject;
    } else if (isWorkable(subject)) {
      this.tb = subject[__type].tb;
    } else {
      this.tb = subject.table.name;
    }
    const fetch = defaultFetchOf(orm2, this.tb);
    if (fetch.length > 0) {
      this._fetch = fetch;
      this._fetchResolvedType = resolveFetchObject(
        resolveSubjectSchema(orm2, this.tb),
        fetch,
        orm2
      );
    }
  }
  get entry() {
    return this._entry?.[__type] ?? this._fetchResolvedType ?? resolveSubjectSchema(this[__ctx].orm, this.tb);
  }
  get [__type]() {
    return this.entry;
  }
  /** Create a shallow clone of this live query. */
  clone() {
    return Object.assign(Object.create(Object.getPrototypeOf(this)), this);
  }
  /**
   * Return a shallow {@link clone} with `mutate` applied. Mirrors
   * `Query.derive`: chaining methods derive a new builder instead of mutating
   * `this`, so a base live query can be safely reused. Mutations must replace
   * mutable fields wholesale rather than mutating them in place.
   */
  derive(mutate) {
    const next = this.clone();
    mutate(next);
    return next;
  }
  return(cb) {
    const tb = actionable({
      [__ctx]: this[__ctx],
      [__type]: this.entry,
      [__display]: ({ contextId }) => {
        return contextId === this[__ctx].id ? "$this" : "$parent";
      }
    });
    const predicable = cb(tb);
    const workable = inheritableIntoWorkable(
      predicable
    );
    const entry = sanitizeWorkable(workable);
    return this.derive((next) => {
      next._entry = entry;
    });
  }
  where(input) {
    const tb = actionable({
      [__ctx]: this[__ctx],
      [__type]: resolveSubjectSchema(this[__ctx].orm, this.tb),
      [__display]: ({ contextId }) => {
        return contextId === this[__ctx].id ? "$this" : "$parent";
      }
    });
    const condition = typeof input === "function" ? input(tb) : whereFromObject(tb, input);
    if (!condition) return this;
    refuseSearchPredicate(condition, this[__ctx].id);
    const filter = sanitizeWorkable(condition);
    return this.derive((next) => {
      next._filter = andWhere(next._filter, filter);
    });
  }
  /** Remove every `.where()` condition set so far. */
  clearWhere() {
    return this.derive((next) => {
      next._filter = void 0;
    });
  }
  fetch(...fields) {
    const paths = [.../* @__PURE__ */ new Set([...this._fetch ?? [], ...fields])];
    const currentSchema = this._entry?.[__type] ?? resolveSubjectSchema(this[__ctx].orm, this.tb);
    const resolved = currentSchema instanceof ObjectType ? resolveFetchObject(currentSchema, paths, this[__ctx].orm) : void 0;
    return this.derive((next) => {
      next._fetch = paths;
      if (resolved) next._fetchResolvedType = resolved;
    });
  }
  /**
   * Receive updates as JSON Patch arrays (`LIVE SELECT DIFF`) instead of full
   * records. Mutually exclusive with a `.return()` projection.
   */
  diff() {
    return this.derive((next) => {
      next._diff = true;
    });
  }
  /** Whether the subject is a single record rather than a table. */
  get isRecordSubject() {
    return typeof this.subject !== "string";
  }
  /**
   * The table a live query reads. SurrealDB rejects `LIVE SELECT ... FROM
   * user:n1` ("Cannot execute LIVE statement using value"), so a record subject
   * selects its table and is filtered by id instead (see {@link recordFilter}).
   */
  displaySubject(ctx) {
    if (typeof this.subject === "string")
      return ctx.var(new Table5(this.subject));
    if (this.isRecordSubject && typeof this.tb === "string")
      return ctx.var(new Table5(this.tb));
    if (isWorkable(this.subject)) return this.subject[__display](ctx);
    return ctx.var(this.subject);
  }
  /** The `id = …` condition that selects a record subject, if there is one. */
  recordFilter(ctx) {
    if (!this.isRecordSubject || typeof this.tb !== "string") return void 0;
    const id = isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
    return `id = ${id}`;
  }
  [__display](inp) {
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    const thing = this.displaySubject(ctx);
    const recordFilter = this.recordFilter(ctx);
    const projection = this._diff ? "DIFF" : this._entry ? (
      /* surql */
      `VALUE ${this._entry[__display](ctx)}`
    ) : "*";
    let query = (
      /* surql */
      `LIVE SELECT ${projection} FROM ${thing}`
    );
    if (recordFilter && this._filter)
      query += /* surql */
      ` WHERE ${recordFilter} AND (${this._filter[__display](ctx)})`;
    else if (recordFilter) query += /* surql */
    ` WHERE ${recordFilter}`;
    else if (this._filter)
      query += /* surql */
      ` WHERE ${this._filter[__display](ctx)}`;
    if (this._fetch && this._fetch.length > 0)
      query += /* surql */
      ` FETCH ${this._fetch.map(escapeIdiomPath).join(", ")}`;
    return query;
  }
  /** Render the query as a SurrealQL string. */
  toString() {
    const ctx = displayContext();
    return this[__display](ctx);
  }
  /**
   * The table the SDK can subscribe to on our behalf, or `undefined` when this
   * query needs the unmanaged path.
   *
   * The SDK composes a managed `LIVE SELECT` itself, from a table, an optional
   * `WHERE`, `FETCH` and `DIFF`. It cannot carry a `.return()` projection (an
   * arbitrary expression), and its resource is a table: a record id or a
   * subquery as the subject stays on the unmanaged path.
   */
  get managedResource() {
    if (this._entry || typeof this.subject !== "string") return void 0;
    return new Table5(this.subject);
  }
  /** The filter as a query of its own, with the variables it defines. */
  get managedFilter() {
    const filter = this._filter;
    if (!filter) return void 0;
    const ctx = displayContext({ contextId: this[__ctx].id });
    const text = filter[__display](ctx);
    return new BoundQuery4(text, ctx.variables);
  }
  /**
   * How the live query is registered, without registering it: the table and
   * the options the SDK's `live` takes, when the SDK can keep it alive across
   * reconnects, and the `LIVE SELECT` to send by hand otherwise. The Promise
   * API and `surqlize/effect` both register it from this.
   */
  plan() {
    const resource = this.managedResource;
    if (!resource) {
      const ctx = displayContext();
      const text = this[__display](ctx);
      return { managed: void 0, query: new BoundQuery4(text, ctx.variables) };
    }
    const filter = this.managedFilter;
    const [first, ...rest] = (this._fetch ?? []).map(escapeIdiomPath);
    return {
      managed: {
        resource,
        fields: {
          restart: true,
          ...filter ? { where: filter } : {},
          ...first !== void 0 ? { fetch: [first, ...rest] } : {},
          ...this._diff ? { select: "diff" } : {}
        }
      },
      query: void 0
    };
  }
  /**
   * A notification's value as the query's type. A `.diff()` query's JSON Patch
   * arrays pass through unparsed. Throws a {@link TypeParseError} when the
   * value does not fit.
   */
  decodeValue(raw) {
    if (this._diff) return raw;
    const entry = this.entry;
    const value = entry.parse(raw);
    bindModelContexts(value, entry, this[__ctx].orm);
    return value;
  }
  /**
   * Start the live query and resolve to a typed {@link LiveSubscription}. The
   * core registers it, on the ORM's own client or session through its
   * `runEffect`.
   */
  execute() {
    const { surreal, request } = this[__ctx].orm;
    const call = callOptions(request);
    const register = Effect6.suspend(() => registerScoped(this.plan()));
    let runner;
    try {
      runner = sessionOf(surreal, "live()");
    } catch (error) {
      return Promise.reject(error);
    }
    const managed = this.managedResource !== void 0;
    return Promise.resolve(runner.runEffect(register, call)).then(
      (registration) => new LiveSubscription(
        registration,
        (raw) => this.decodeValue(raw),
        registration.id,
        managed,
        call.signal
      ),
      (error) => {
        throw diagnoseSdkError(surreal, error);
      }
    );
  }
  /**
   * Start the live query and subscribe `handler` in one step. Returns a stop
   * function that unsubscribes the handler and kills the subscription.
   * Await `stop.close()` before closing a short-lived client.
   */
  subscribe(handler, observe) {
    return this.execute().then((sub) => {
      const off = sub.subscribe(handler, observe);
      const close = () => {
        off();
        return sub.kill();
      };
      return Object.assign(
        () => {
          void close();
        },
        { close }
      );
    });
  }
  // biome-ignore lint/suspicious/noThenProperty: makes the builder awaitable
  then(onFulfilled, onRejected) {
    return this.execute().then(onFulfilled, onRejected);
  }
  catch(onRejected) {
    return this.execute().catch(onRejected);
  }
  finally(onFinally) {
    return this.execute().finally(onFinally);
  }
};

// src/query/relate.ts
import { Table as Table6 } from "surrealdb";
function targetNames(type) {
  const row = type instanceof ArrayType ? type.schema : type;
  const record = row instanceof ObjectType ? row.schema.id : row;
  if (!(record instanceof RecordType) || !record.tb) return [];
  return typeof record.tb === "string" ? [record.tb] : record.tb;
}
function checkedEnd(edge, side, end) {
  if (!hasDescriptor(edge)) return end;
  if (isWorkable(end)) {
    const allowed = side === "in" ? edge.from : edge.to;
    const tables = typeof allowed === "string" ? [allowed] : allowed;
    const actual = targetNames(end[__type]);
    if (!actual.length || tables.length && actual.some((tb) => !tables.includes(tb))) {
      throw new OrmError(`Invalid ${side} query for relation "${edge.tb}"`);
    }
    return end;
  }
  const check = (id) => {
    validateEndpoint(edge, side, id);
    return snapshotId(id);
  };
  return Array.isArray(end) ? end.map(check) : check(end);
}
var RelateQuery = class extends Query {
  constructor(orm2, edge, from, to) {
    super();
    this.edge = edge;
    this.from = from;
    this.to = to;
    const schema = orm2.tables[edge];
    if (!(schema instanceof EdgeSchema))
      throw new OrmError(`"${edge}" is not an edge table`);
    this.from = checkedEnd(schema, "in", from);
    this.to = checkedEnd(schema, "out", to);
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this._lenient = true;
  }
  edge;
  from;
  to;
  [__ctx];
  _only = false;
  _set;
  _content;
  _merge;
  _patch;
  _replace;
  _modificationMode;
  _return;
  _timeout;
  get schema() {
    return this[__ctx].orm.tables[this.edge].schema;
  }
  get [__type]() {
    let type;
    if (this._return === "none") {
      type = this._only ? t_exports.option(t_exports.never()) : t_exports.array(t_exports.never());
    } else {
      const row = this._return && typeof this._return !== "string" ? this._return[__type] : fetchedWriteRow(this[__ctx].orm, this.schema, this.fetchPaths());
      const element = this._return === "before" ? t_exports.option(row) : row;
      type = this._only ? element : t_exports.array(element);
    }
    return type;
  }
  /** The relations the result fetches: the edge table's `withFetch()` paths. */
  fetchPaths() {
    return writeFetchPaths(this[__ctx].orm, this.edge, this._return, false);
  }
  only() {
    return this.derive((next) => {
      next._only = true;
    });
  }
  /** Set fields on the edge. Fields that are not set are absent from the result. */
  set(data) {
    assertDottedRootsSupplied(data);
    return this.derive((next) => {
      applySet(next, data);
    });
  }
  content(data) {
    return this.derive((next) => {
      applyContent(
        next,
        inputFor(this[__ctx].orm.tables, this.edge, "create", data)
      );
      next._lenient = false;
    });
  }
  merge(data) {
    return this.derive((next) => {
      applyMerge(
        next,
        inputFor(this[__ctx].orm.tables, this.edge, "merge", data)
      );
    });
  }
  patch(operations) {
    return this.derive((next) => {
      applyPatch(next, operations);
    });
  }
  /** Replace the edge's data. REPLACE does not apply defaults, so only the given fields are known. */
  replace(data) {
    return this.derive((next) => {
      applyReplace(
        next,
        inputFor(this[__ctx].orm.tables, this.edge, "content", data)
      );
    });
  }
  return(value) {
    if (typeof value === "function") {
      const record = actionable({
        [__ctx]: this[__ctx],
        [__type]: this.schema,
        [__display]: ({ contextId }) => {
          return contextId === this[__ctx].id ? "$this" : "$parent";
        }
      });
      const inheritable = value(record);
      const workable = inheritableIntoWorkable(inheritable);
      const ret = sanitizeWorkable(workable);
      return this.derive((next) => {
        next._return = ret;
      });
    }
    const mode = value;
    return this.derive((next) => {
      next._return = mode;
      next._skipParse = mode === "diff";
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  validateInput() {
    validateWrite(this[__ctx].orm, this.edge, this.schema, this, "relate");
  }
  [__display](inp) {
    checkWrite(this[__ctx].orm.tables, this.edge, this, "create");
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    const edgeTable = ctx.var(new Table6(this.edge));
    let fromStr;
    if (Array.isArray(this.from)) {
      const fromIds = this.from.map((id) => ctx.var(id));
      fromStr = `[${fromIds.join(", ")}]`;
    } else if (isWorkable(this.from)) {
      fromStr = this.from[__display](ctx);
    } else {
      fromStr = ctx.var(this.from);
    }
    let toStr;
    if (Array.isArray(this.to)) {
      const toIds = this.to.map((id) => ctx.var(id));
      toStr = `[${toIds.join(", ")}]`;
    } else if (isWorkable(this.to)) {
      toStr = this.to[__display](ctx);
    } else {
      toStr = ctx.var(this.to);
    }
    let query = (
      /* surql */
      `RELATE ${this._only ? "ONLY " : ""}${fromStr}->${edgeTable}->${toStr}`
    );
    query += displayModificationClause(
      withDefaults(this, schemaDefaults(this.schema)),
      ctx
    );
    if (this._return) {
      if (typeof this._return === "string") {
        query += /* surql */
        ` RETURN ${this._return.toUpperCase()}`;
      } else {
        query += /* surql */
        ` RETURN VALUE ${this._return[__display](ctx)}`;
      }
    }
    if (this._timeout) {
      query += /* surql */
      ` TIMEOUT ${ctx.var(this._timeout)}`;
    }
    return displayFetchedWrite(query, this._only, this.fetchPaths());
  }
};

// src/query/update.ts
import { Table as Table7 } from "surrealdb";
var UpdateQuery = class extends Query {
  [__ctx];
  _only = false;
  _set;
  _unset;
  _content;
  _merge;
  _patch;
  _replace;
  _modificationMode;
  _filter;
  _return;
  _timeout;
  tb;
  subject;
  constructor(orm2, subject) {
    super();
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this._lenient = true;
    this.subject = subject;
    if (typeof subject === "string") {
      this.tb = subject;
    } else if (isWorkable(subject)) {
      this.tb = subject[__type].tb;
    } else {
      this.tb = subject.table.name;
    }
  }
  get schema() {
    return resolveSubjectSchema(this[__ctx].orm, this.tb);
  }
  get [__type]() {
    const schema = this._return && typeof this._return !== "string" ? this._return[__type] : fetchedWriteRow(this[__ctx].orm, this.schema, this.fetchPaths());
    return this._only ? schema : t_exports.array(schema);
  }
  /** The relations the result fetches: the table's `withFetch()` paths. */
  fetchPaths() {
    return writeFetchPaths(this[__ctx].orm, this.tb, this._return, true);
  }
  only() {
    return this.derive((next) => {
      next._only = true;
    });
  }
  /**
   * Set fields. A SET on an existing record leaves its other fields in place,
   * so those are typed as optional in the result.
   */
  set(data) {
    return this.derive((next) => {
      applySet(next, data);
    });
  }
  /** Remove fields from the record. Removed fields are absent from the result. */
  unset(fields) {
    return this.derive((next) => {
      applyUnset(next, [...fields]);
    });
  }
  /** Replace the record with the given fields, so the other fields are gone. */
  content(data) {
    return this.derive((next) => {
      applyContent(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "content", data)
      );
    });
  }
  merge(data) {
    return this.derive((next) => {
      applyMerge(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "merge", data)
      );
    });
  }
  patch(operations) {
    return this.derive((next) => {
      applyPatch(next, operations);
    });
  }
  /** Replace the record. The other fields of the record are gone. */
  replace(data) {
    return this.derive((next) => {
      applyReplace(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "content", data)
      );
    });
  }
  where(input) {
    const tb = actionable({
      [__ctx]: this[__ctx],
      [__type]: resolveSubjectSchema(this[__ctx].orm, this.tb),
      [__display]: ({ contextId }) => {
        return contextId === this[__ctx].id ? "$this" : "$parent";
      }
    });
    const condition = typeof input === "function" ? input(tb) : whereFromObject(tb, input);
    if (!condition) return this;
    const filter = sanitizeWorkable(condition);
    return this.derive((next) => {
      next._filter = andWhere(next._filter, filter);
    });
  }
  /** Remove every `.where()` condition set so far. */
  clearWhere() {
    return this.derive((next) => {
      next._filter = void 0;
    });
  }
  return(value) {
    if (typeof value === "function") {
      const tb = actionable({
        [__ctx]: this[__ctx],
        [__type]: this.schema,
        [__display]: ({ contextId }) => {
          return contextId === this[__ctx].id ? "$this" : "$parent";
        }
      });
      const predicable = value(tb);
      const workable = inheritableIntoWorkable(
        predicable
      );
      const ret = sanitizeWorkable(workable);
      return this.derive((next) => {
        next._return = ret;
      });
    }
    const mode = value;
    return this.derive((next) => {
      next._return = mode;
      next._skipParse = mode === "diff";
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  validateInput() {
    validateWrite(
      this[__ctx].orm,
      String(this.tb),
      this.schema,
      this,
      "update"
    );
  }
  [__display](inp) {
    checkWrite(this[__ctx].orm.tables, this.tb, this);
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    const thing = typeof this.subject === "string" ? ctx.var(new Table7(this.subject)) : isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
    let query = (
      /* surql */
      `UPDATE ${this._only ? "ONLY " : ""}${thing}`
    );
    query += displayModificationClause(this, ctx);
    if (this._filter)
      query += /* surql */
      ` WHERE ${this._filter[__display](ctx)}`;
    if (this._return) {
      if (typeof this._return === "string") {
        query += /* surql */
        ` RETURN ${this._return.toUpperCase()}`;
      } else {
        query += /* surql */
        ` RETURN VALUE ${this._return[__display](ctx)}`;
      }
    }
    if (this._timeout) {
      query += /* surql */
      ` TIMEOUT ${ctx.var(this._timeout)}`;
    }
    return displayFetchedWrite(query, this._only, this.fetchPaths());
  }
};

// src/query/upsert.ts
import { Table as Table8 } from "surrealdb";
var UpsertQuery = class extends Query {
  [__ctx];
  _only = false;
  _set;
  _content;
  _merge;
  _patch;
  _replace;
  _modificationMode;
  _filter;
  _return;
  _timeout;
  tb;
  subject;
  constructor(orm2, subject) {
    super();
    this[__ctx] = {
      orm: orm2,
      id: /* @__PURE__ */ Symbol()
    };
    this._lenient = true;
    this.subject = subject;
    if (typeof subject === "string") {
      this.tb = subject;
    } else if (isWorkable(subject)) {
      this.tb = subject[__type].tb;
    } else {
      this.tb = subject.table.name;
    }
  }
  get schema() {
    return resolveSubjectSchema(this[__ctx].orm, this.tb);
  }
  get [__type]() {
    const schema = this._return && typeof this._return !== "string" ? this._return[__type] : fetchedWriteRow(this[__ctx].orm, this.schema, this.fetchPaths());
    return this._only ? schema : t_exports.array(schema);
  }
  /** The relations the result fetches: the table's `withFetch()` paths. */
  fetchPaths() {
    return writeFetchPaths(this[__ctx].orm, this.tb, this._return, true);
  }
  only() {
    return this.derive((next) => {
      next._only = true;
    });
  }
  /**
   * Set fields. A SET leaves the fields it does not set in place, or absent if
   * the record is created, so those are typed as optional in the result.
   */
  set(data) {
    return this.derive((next) => {
      applySet(next, data);
    });
  }
  /** Replace the record with the given fields, so the other fields are gone. */
  content(data) {
    return this.derive((next) => {
      applyContent(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "content", data)
      );
    });
  }
  merge(data) {
    return this.derive((next) => {
      applyMerge(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "merge", data)
      );
    });
  }
  patch(operations) {
    return this.derive((next) => {
      applyPatch(next, operations);
    });
  }
  /** Replace the record. The other fields of the record are gone. */
  replace(data) {
    return this.derive((next) => {
      applyReplace(
        next,
        inputFor(this[__ctx].orm.tables, this.tb, "content", data)
      );
    });
  }
  where(cb) {
    const tb = actionable({
      [__ctx]: this[__ctx],
      [__type]: resolveSubjectSchema(this[__ctx].orm, this.tb),
      [__display]: ({ contextId }) => {
        return contextId === this[__ctx].id ? "$this" : "$parent";
      }
    });
    const filter = sanitizeWorkable(cb(tb));
    return this.derive((next) => {
      next._filter = andWhere(next._filter, filter);
    });
  }
  /** Remove every `.where()` condition set so far. */
  clearWhere() {
    return this.derive((next) => {
      next._filter = void 0;
    });
  }
  return(value) {
    if (typeof value === "function") {
      const tb = actionable({
        [__ctx]: this[__ctx],
        [__type]: this.schema,
        [__display]: ({ contextId }) => {
          return contextId === this[__ctx].id ? "$this" : "$parent";
        }
      });
      const predicable = value(tb);
      const workable = inheritableIntoWorkable(
        predicable
      );
      const ret = sanitizeWorkable(workable);
      return this.derive((next) => {
        next._return = ret;
      });
    }
    const mode = value;
    return this.derive((next) => {
      next._return = mode;
      next._skipParse = mode === "diff";
    });
  }
  timeout(duration) {
    return this.derive((next) => {
      next._timeout = duration;
    });
  }
  validateInput() {
    validateWrite(
      this[__ctx].orm,
      String(this.tb),
      this.schema,
      this,
      "update"
    );
  }
  [__display](inp) {
    checkWrite(
      this[__ctx].orm.tables,
      this.tb,
      this,
      this[storeCreate] ? "create" : "merge"
    );
    const ctx = displayContext({
      ...inp,
      contextId: this[__ctx].id
    });
    const thing = typeof this.subject === "string" ? ctx.var(new Table8(this.subject)) : isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
    let query = (
      /* surql */
      `UPSERT ${this._only ? "ONLY " : ""}${thing}`
    );
    query += displayModificationClause(this, ctx);
    if (this._filter)
      query += /* surql */
      ` WHERE ${this._filter[__display](ctx)}`;
    if (this._return) {
      if (typeof this._return === "string") {
        query += /* surql */
        ` RETURN ${this._return.toUpperCase()}`;
      } else {
        query += /* surql */
        ` RETURN VALUE ${this._return[__display](ctx)}`;
      }
    }
    if (this._timeout) {
      query += /* surql */
      ` TIMEOUT ${ctx.var(this._timeout)}`;
    }
    return displayFetchedWrite(query, this._only, this.fetchPaths());
  }
};

// src/schema/orm.ts
import { Effect as Effect7 } from "effect";
import {
  Duration as Duration2,
  GeometryPoint,
  RecordId as RecordId3,
  RecordIdRange as RecordIdRange2,
  Uuid as Uuid2
} from "surrealdb";

// src/schema/lookup.ts
var asArray = (x) => typeof x === "string" ? [x] : x;
function ensureNode(lookup, node) {
  if (!lookup.to[node]) lookup.to[node] = [];
  if (!lookup.from[node]) lookup.from[node] = [];
}
function addEdgeConnections(lookup, schema) {
  const { tb: via } = schema;
  for (const from of asArray(schema.from)) {
    lookup.to[from].push(via);
    lookup.from[via].push(from);
  }
  for (const to of asArray(schema.to)) {
    lookup.to[via].push(to);
    lookup.from[to].push(via);
  }
}
function createLookupFromSchemas(schemas) {
  const lookup = {
    to: {},
    from: {}
  };
  for (const schema of schemas) {
    if (schema instanceof EdgeSchema) {
      for (const from of asArray(schema.from)) ensureNode(lookup, from);
      ensureNode(lookup, schema.tb);
      for (const to of asArray(schema.to)) ensureNode(lookup, to);
    } else {
      ensureNode(lookup, schema.tb);
    }
  }
  for (const schema of schemas) {
    if (schema instanceof EdgeSchema) {
      addEdgeConnections(lookup, schema);
    }
  }
  return lookup;
}

// src/schema/orm.ts
function typeFromValue(value) {
  if (isWorkable(value)) return value[__type];
  if (value instanceof RecordId3) return t_exports.record(value.table.name);
  if (value instanceof Date) return t_exports.date();
  if (value instanceof Duration2) return t_exports.duration();
  if (value instanceof Uuid2) return t_exports.uuid();
  if (value instanceof GeometryPoint) return t_exports.point();
  if (value === null) return t_exports.null();
  if (value === void 0) return t_exports.none();
  switch (typeof value) {
    case "string":
      return t_exports.string();
    case "number":
      return t_exports.number();
    case "boolean":
      return t_exports.bool();
    case "object": {
      if (Array.isArray(value)) {
        if (value.length === 0) return t_exports.array(t_exports.never());
        return t_exports.array(value.map(typeFromValue));
      }
      const fields = Object.fromEntries(
        Object.entries(value).map(([key, field]) => [
          key,
          typeFromValue(field)
        ])
      );
      return t_exports.object(fields);
    }
    default:
      throw new OrmError(`Cannot infer a SurrealDB type for ${typeof value}`);
  }
}
var modelCaches = /* @__PURE__ */ new WeakMap();
var Orm = class _Orm {
  constructor(surreal, tables, lookup, options = {}) {
    this.surreal = surreal;
    this.tables = tables;
    this.lookup = lookup;
    this.validation = options.validate ?? false;
    this.request = options.request ?? {};
  }
  surreal;
  tables;
  lookup;
  /**
   * Whether queries check the data they write against the table schema before
   * sending it. Off by default; see {@link Orm.validated}.
   */
  validation;
  /** How every query of this ORM is sent: the signals of {@link Orm.withSignal}. */
  request;
  model(tb) {
    let cache = modelCaches.get(this);
    if (!cache) {
      cache = /* @__PURE__ */ new Map();
      modelCaches.set(this, cache);
    }
    const cached = cache.get(tb);
    if (cached) return cached;
    const schema = this.tables[tb];
    if (!(schema instanceof TableSchema) || !schema.attachedModel) {
      throw new OrmError(
        `Cannot get a model for table "${tb}": the ORM has no model class attached`
      );
    }
    const model = bindModelClass(
      schema.attachedModel,
      this,
      tb
    );
    cache.set(tb, model);
    return model;
  }
  validated(enabled = true) {
    return new _Orm(this.surreal, this.tables, this.lookup, {
      validate: enabled,
      request: this.request
    });
  }
  /**
   * Wrap a raw JavaScript value as an actionable SurrealQL expression. Record
   * ids keep their table type, so graph traversal can start directly from a
   * value: `db.value(new RecordId("person", "tobie")).out("authored")`.
   */
  value(value) {
    let checked = value;
    const source = this.tables;
    if (value instanceof RecordId3) {
      const table = source[value.table.name];
      if (table) checked = recordFor(table, value);
    } else if (value && typeof value === "object" && !isWorkable(value) && "id" in value && value.id instanceof RecordId3) {
      const table = source[value.id.table.name];
      if (hasDescriptor(table))
        checked = { ...value, id: recordFor(table, value.id) };
    }
    const ctx = {
      orm: this,
      id: /* @__PURE__ */ Symbol()
    };
    return actionable(
      intoWorkable(
        ctx,
        typeFromValue(value),
        checked
      )
    );
  }
  /**
   * Create (or overwrite) the computed fields of the registered tables in the
   * database, with `DEFINE FIELD OVERWRITE … COMPUTED …` (SurrealDB 3.0+). Pass
   * table names to restrict it to those tables. Safe to run repeatedly.
   *
   * @example
   * ```ts
   * await db.defineComputed();
   * ```
   */
  defineComputed(...tables) {
    const names = tables.length > 0 ? tables : Object.keys(this.tables);
    const statements = names.flatMap((name) => {
      const schema = this.tables[name];
      if (schema) requireLocal(schema);
      return schema instanceof TableSchema ? schema.computedStatements(this) : [];
    });
    if (statements.length === 0) return Promise.resolve();
    const text = `${statements.join(";\n")};`;
    return runFacade(
      this.surreal,
      this.request,
      (port) => executeText(text, port, {})
    );
  }
  // Method
  select(tb, ...keys) {
    if (tb instanceof RecordId3) {
      return new SelectQuery(this, recordFor(this.tables[tb.table.name], tb));
    }
    if (tb instanceof RecordIdRange2)
      return new SelectQuery(
        this,
        checkedRange(this.tables[tb.table.name], tb)
      );
    if (Array.isArray(tb)) return new SelectQuery(this, tb);
    if (isWorkable(tb))
      return new SelectQuery(this, tb);
    return new SelectQuery(
      this,
      targetOf(tb, this.tables[tb], keys)
    );
  }
  // Method
  live(tb, ...keys) {
    if (tb instanceof RecordId3) {
      return new LiveQuery(this, recordFor(this.tables[tb.table.name], tb));
    }
    if (isWorkable(tb))
      return new LiveQuery(this, tb);
    return new LiveQuery(this, targetOf(tb, this.tables[tb], keys));
  }
  // Method
  create(tb, ...keys) {
    return new CreateQuery(
      this,
      tb,
      keys.length === 0 || keys[0] === void 0 && !hasDescriptor(this.tables[tb]) ? void 0 : keyFor(this.tables[tb], keys[0])
    );
  }
  // Method
  insert(tb, data) {
    return new InsertQuery(this, tb, data);
  }
  // Method
  update(tb, ...keys) {
    if (tb instanceof RecordId3) {
      return new UpdateQuery(this, recordFor(this.tables[tb.table.name], tb));
    }
    if (isWorkable(tb))
      return new UpdateQuery(this, tb);
    return new UpdateQuery(
      this,
      targetOf(tb, this.tables[tb], keys)
    );
  }
  // Method
  delete(tb, ...keys) {
    if (tb instanceof RecordId3) {
      return new DeleteQuery(this, recordFor(this.tables[tb.table.name], tb));
    }
    if (isWorkable(tb))
      return new DeleteQuery(this, tb);
    return new DeleteQuery(
      this,
      targetOf(tb, this.tables[tb], keys)
    );
  }
  // Method
  upsert(tb, ...keys) {
    if (tb instanceof RecordId3) {
      return new UpsertQuery(this, recordFor(this.tables[tb.table.name], tb));
    }
    if (isWorkable(tb))
      return new UpsertQuery(this, tb);
    return new UpsertQuery(
      this,
      targetOf(tb, this.tables[tb], keys)
    );
  }
  // Method
  relate(edge, from, to) {
    return new RelateQuery(this, edge, from, to);
  }
  /**
   * Run a user-defined SurrealDB function and return the typed result.
   *
   * @param fn - A function callable created with {@link fn}.
   * @param args - Positional arguments matching the function's parameter types.
   *   Omit for functions that take no parameters.
   * @returns The typed result of the function execution.
   *
   * @example
   * ```ts
   * const greet = fn("greet", [t.string()], t.string());
   * const result = await db.run(greet, ["world"]); // typed as string
   * ```
   */
  run(fn, args) {
    if (!("withTransaction" in this.surreal)) {
      return Promise.reject(functionRefusal(this.surreal));
    }
    const schema = fn.schema;
    const check = () => {
      if (!this.validation) return;
      throwIfInvalid(
        checkArgs(schema.params, args ?? []),
        void 0,
        `arguments for fn::${schema.name}`
      );
    };
    return runFacade(
      this.surreal,
      this.request,
      (port) => runFunction(schema.name, args, schema.returns, check, port, {})
    );
  }
  /**
   * Run a statement of the SDK's protocol, version 1, through the SDK's
   * `execute`, on this ORM's connection or transaction and with its signals.
   * The statement is a surqlize query's, from {@link Query.statement}, or any
   * other producer's; the arguments are those its `bind` takes, and the result
   * is what its `decode` gives.
   *
   * ```ts
   * const adults = db.select("user").where((u) => u.age.gte(18)).statement();
   * const users = await db.execute(adults); // typed as `await` of the query is
   * ```
   *
   * It rejects with what the SDK's `execute` fails with: a failure of the
   * transport, a hook's error, or what the statement's `classify` made of the
   * server's failure.
   *
   * Its binding and decoding need no service, as a surqlize query's do: they
   * may be records or service-free Effects. The ORM does not know which
   * services its connection's layer provided; `surqlize/effect` runs one that
   * needs them.
   */
  execute(statement2, ...args) {
    return runFacade(
      this.surreal,
      this.request,
      (port) => executeStatement(
        statement2,
        args,
        port,
        {}
      ).pipe(Effect7.provideService(modelOwner, this))
    );
  }
  /**
   * Create a type-safe API client for user-defined API endpoints.
   *
   * @param endpoints - One or more {@link ApiEndpointSchema} definitions
   *   created with {@link api}.
   * @returns An {@link ApiClient} with typed HTTP methods.
   *
   * @example
   * ```ts
   * const usersEndpoint = api("/users", {
   *   get: { response: t.array(user.schema) },
   *   post: { request: t.object({ name: t.string() }), response: user.schema },
   * });
   *
   * const client = db.api(usersEndpoint);
   * const response = await client.get("/users");
   * ```
   */
  api(...endpoints) {
    return new ApiClient(
      this.surreal,
      endpoints,
      this.validation,
      this.request
    );
  }
  /**
   * Create a view of this ORM in which every query is abandoned when `signal`
   * aborts, which is how the work of a request handler is tied to the signal of
   * the request without passing it to every query:
   *
   * ```ts
   * const scoped = db.withSignal(request.signal);
   * const users = await scoped.select("user");
   * ```
   *
   * The view shares the connection and session of this ORM and changes neither,
   * so it is cheap to make one per request. Batches, transactions and live
   * subscriptions made through it are bound to the signal as well; a live
   * subscription is killed when the signal aborts.
   *
   * Aborting means "stop waiting", and nothing more: a write that was already
   * sent may or may not have been applied.
   */
  withSignal(signal) {
    return new _Orm(this.surreal, this.tables, this.lookup, {
      validate: this.validation,
      request: addSignal(this.request, signal)
    });
  }
  /**
   * Combine multiple queries into a single request that is applied atomically:
   * either every query takes effect or none does. Resolves to a tuple with the
   * result of each query.
   *
   * The batch runs as a stateless transaction, so it works over HTTP as well as
   * WebSockets, and can be configured with `.retry()`, `.signal()` and
   * `.requestTimeout()`.
   *
   * @param queries - The queries to batch together.
   * @returns A {@link BatchQuery} that can be awaited.
   */
  // biome-ignore lint/suspicious/noExplicitAny: required for generic constraint flexibility
  batch(...queries) {
    return new BatchQuery(this.surreal, queries, this.request);
  }
  /** Run ORM builders and service-free statements through one scoped SDK executor. */
  transactionWith(open, body, options) {
    return runScoped(this.surreal, this.request, this, open, body, options);
  }
  // Method
  transaction(cb) {
    const models = createModelTransactionLifecycle(this);
    return import("./transaction-BQYFHJ2E.js").then(({ Transaction: Tx }) => {
      const run = runTransaction(
        sessionOf(this.surreal, "transaction()"),
        this.request,
        (handle, control) => new Tx(
          handle,
          control,
          this.tables,
          this.lookup,
          { validate: this.validation, request: this.request },
          models
        ),
        cb
      );
      if (!cb) return run;
      return run.then(
        (result) => {
          commitModelTransactionLifecycle(models);
          return result;
        },
        (error) => {
          invalidateModelTransactionLifecycle(models);
          throw error;
        }
      );
    });
  }
};
function isSchemaMap(value) {
  return typeof value === "object" && value !== null && !(value instanceof TableSchema) && !(value instanceof EdgeSchema);
}
function orm(surreal, ...args) {
  return ormOver(surreal, args);
}
function ormOver(surreal, args) {
  const tables = args.length === 1 && isSchemaMap(args[0]) ? Object.values(args[0]) : args;
  const mapped = tables.reduce((acc, table) => {
    acc[table.tb] = table;
    return acc;
  }, {});
  const lookup = createLookupFromSchemas(tables);
  return new Orm(surreal, mapped, lookup);
}

export {
  storeCreate,
  storeWrites,
  isServerFailure,
  onSurreal,
  build,
  executeQuery,
  executeBatch,
  executeTransaction,
  QueryDecodeError,
  classifyFailure,
  queryOn,
  modelAttempts,
  scopedTransaction,
  ApiClient,
  BatchQuery,
  inputFor,
  checkWrite,
  applyContent,
  applyMerge,
  defaultFetchOf,
  SelectQuery,
  resolveFetchObject,
  CreateQuery,
  DeleteQuery,
  InsertQuery,
  registerLive,
  registerScoped,
  LiveSubscription,
  LiveQuery,
  RelateQuery,
  UpdateQuery,
  UpsertQuery,
  Orm,
  orm,
  ormOver
};
