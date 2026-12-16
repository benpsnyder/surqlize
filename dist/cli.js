#!/usr/bin/env node
import {
  checkOrder,
  effect_exports,
  rollbackable
} from "./chunk-XMAH4W5X.js";
import "./chunk-APRPWN4F.js";
import "./chunk-INCGMM6X.js";
import "./chunk-KHSGRCAV.js";
import "./chunk-6LJS2HJV.js";
import "./chunk-MLKGABMK.js";

// src/cli.ts
import { Cause as Cause2, Effect as Effect5 } from "effect";

// src/cli/index.ts
import { existsSync as existsSync2 } from "fs";
import { writeFile } from "fs/promises";
import { parseArgs } from "util";
import {
  Cause,
  Context,
  Data as Data3,
  Duration,
  Effect as Effect4,
  Layer,
  Redacted,
  Schedule
} from "effect";
import {
  Auth,
  Database,
  isHttpUrl,
  isWebSocketUrl,
  Namespace,
  Surreal,
  SurrealAuthenticationError
} from "surrealdb";

// src/cli/config.ts
import { existsSync } from "fs";
import { resolve } from "path";
import { pathToFileURL } from "url";
import { Data, Effect } from "effect";
var UnknownEnvironmentError = class extends Error {
  constructor(requested, available) {
    const list = available.length ? available.join(", ") : "none defined";
    super(`No environment named '${requested}'. Available: ${list}`);
    this.requested = requested;
    this.available = available;
    this.name = "UnknownEnvironmentError";
  }
  requested;
  available;
  _tag = "UnknownEnvironmentError";
};
var CONFIG_FILES = [
  "surqlize.config.ts",
  "surqlize.config.mts",
  "surqlize.config.js",
  "surqlize.config.mjs"
];
var DEFAULTS = {
  schema: "./schema.ts",
  url: "ws://localhost:8000",
  namespace: "test",
  database: "test",
  username: "root",
  password: "root"
};
var ModuleImportError = class extends Data.TaggedError("ModuleImportError") {
};
var resolveConfig = (overrides = {}, cwd = process.cwd(), environment) => Effect.gen(function* () {
  const file = yield* readConfigFile(cwd);
  const { environments, ...base } = file;
  if (environment && !environments?.[environment]) {
    return yield* Effect.fail(
      new UnknownEnvironmentError(
        environment,
        Object.keys(environments ?? {})
      )
    );
  }
  return {
    ...DEFAULTS,
    ...definedOnly(base),
    ...definedOnly(environment ? environments?.[environment] ?? {} : {}),
    ...fromEnvironment(),
    ...definedOnly(overrides)
  };
});
var listEnvironments = (cwd = process.cwd()) => readConfigFile(cwd).pipe(
  Effect.map((file) => Object.keys(file.environments ?? {}))
);
var readConfigFile = (cwd) => Effect.suspend(() => {
  const path = CONFIG_FILES.map((filename) => resolve(cwd, filename)).find(
    (candidate) => existsSync(candidate)
  );
  if (path === void 0) return Effect.succeed({});
  return importFile(path).pipe(
    Effect.map((module) => module.default ?? module)
  );
});
function fromEnvironment() {
  return definedOnly({
    schema: process.env.SURREAL_SCHEMA,
    url: process.env.SURREAL_URL,
    namespace: process.env.SURREAL_NAMESPACE,
    database: process.env.SURREAL_DATABASE,
    username: process.env.SURREAL_USERNAME,
    password: process.env.SURREAL_PASSWORD
  });
}
function definedOnly(source) {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== void 0)
  );
}
var importFile = (path) => Effect.suspend(() => {
  const url = `${pathToFileURL(path).href}?t=${Date.now()}`;
  if (!existsSync(path)) {
    return Effect.fail(
      new ModuleImportError({ message: `No such file: ${path}`, path })
    );
  }
  return Effect.tryPromise({
    try: () => import(url),
    catch: (error) => importFailure(path, error)
  });
});
function importFailure(path, error) {
  const message = error instanceof Error ? error.message : String(error);
  if (path.endsWith(".ts") && /Unknown file extension/.test(message)) {
    return new ModuleImportError({
      message: `Could not import ${path}.
Importing TypeScript directly needs Bun, or Node 22.6+ with --experimental-strip-types. Alternatively point at a compiled .js file.`,
      path
    });
  }
  return new ModuleImportError({
    message: `Could not import ${path}: ${message}`,
    path
  });
}

// src/cli/output.ts
import { Effect as Effect2 } from "effect";
var enabled = process.stdout.isTTY === true && !process.env.NO_COLOR && process.env.TERM !== "dumb";
function paint(code, text) {
  return enabled ? `\x1B[${code}m${text}\x1B[0m` : text;
}
var style = {
  bold: (text) => paint(1, text),
  dim: (text) => paint(2, text),
  red: (text) => paint(31, text),
  green: (text) => paint(32, text),
  yellow: (text) => paint(33, text),
  blue: (text) => paint(34, text),
  cyan: (text) => paint(36, text)
};
function info(message) {
  console.log(message);
}
function success(message) {
  console.log(`${style.green("\u2714")} ${message}`);
}
function warn(message) {
  console.log(`${style.yellow("!")} ${message}`);
}
function fail(message) {
  console.error(`${style.red("\u2716")} ${message}`);
}
function printStatements(statements) {
  for (const statement of statements) {
    console.log(
      statement.startsWith("--") ? style.dim(statement) : style.cyan(statement)
    );
  }
}
var say = {
  info: (message) => Effect2.sync(() => info(message)),
  success: (message) => Effect2.sync(() => success(message)),
  warn: (message) => Effect2.sync(() => warn(message)),
  fail: (message) => Effect2.sync(() => fail(message)),
  statements: (statements) => Effect2.sync(() => printStatements(statements))
};

// src/cli/schema.ts
import { resolve as resolve2 } from "path";
import { Data as Data2, Effect as Effect3 } from "effect";
var EmptySchemaError = class extends Data2.TaggedError("EmptySchemaError") {
};
var readDefinitions = (path) => Effect3.gen(function* () {
  const module = yield* importFile(resolve2(process.cwd(), path));
  const found = [];
  for (const value of Object.values(module)) {
    collect(value, found);
  }
  if (!found.length) {
    return yield* Effect3.fail(
      new EmptySchemaError({
        message: `${path} exports no table, edge or database definitions.
Export them individually, or as a default-exported object.`,
        path
      })
    );
  }
  return found;
});
function collect(value, into) {
  if (isDefinition(value)) {
    if (!into.includes(value)) into.push(value);
    return;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const nested of Object.values(value)) collect(nested, into);
    return;
  }
  if (Array.isArray(value)) {
    for (const nested of value) collect(nested, into);
  }
}
function isDefinition(value) {
  if (!value || typeof value !== "object") return false;
  const candidate = value;
  const isTable = typeof candidate.tb === "string" && "fields" in candidate;
  const isEntity = typeof candidate.kind === "string" && typeof candidate.define === "function";
  return isTable || isEntity;
}

// src/cli/index.ts
var USAGE = `
${style.bold("surqlize")} \u2014 schema migrations for SurrealDB

${style.bold("Usage")}
  surqlize <command> [options]

${style.bold("Commands")}
  init        Create a schema file and a config file
  plan        Show what would change, without changing it
  migrate     Apply the schema to the database
  status      List the migrations that have been applied
  rollback    Undo the most recent migration
  validate    Load the schema and report what it declares, without connecting
  config      Show the settings in force, and the environments available

${style.bold("Options")}
  -u, --url <url>              SurrealDB address
  -n, --namespace <name>       Namespace
  -d, --database <name>        Database
  -U, --username <name>        Username
  -p, --password <pass>        Password
  -s, --schema <path>          Path to the schema module
  -e, --env <name>             Use a named environment from the config file
      --remove-missing         Drop tables and fields the schema no longer declares
      --yes                    Do not ask for confirmation
  -h, --help                   Show this message

Settings are read from surqlize.config.ts, then SURREAL_* environment
variables, then these flags.
`.trim();
var OPTIONS = {
  url: { type: "string", short: "u" },
  namespace: { type: "string", short: "n" },
  database: { type: "string", short: "d" },
  username: { type: "string", short: "U" },
  password: { type: "string", short: "p" },
  schema: { type: "string", short: "s" },
  env: { type: "string", short: "e" },
  level: { type: "string" },
  output: { type: "string", short: "o" },
  stdout: { type: "boolean" },
  "remove-missing": { type: "boolean" },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" }
};
var main = (argv) => Effect4.suspend(() => {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true
    });
  } catch (error) {
    return say.fail(error instanceof Error ? error.message : String(error)).pipe(Effect4.as(1));
  }
  const command = parsed.positionals[0];
  const flags = parsed.values;
  if (flags.help || !command) {
    return say.info(USAGE).pipe(Effect4.as(flags.help ? 0 : 1));
  }
  return dispatch(command, flags);
}).pipe(
  Effect4.catchCause(
    (cause) => Effect4.sync(() => {
      const error = Cause.squash(cause);
      fail(error instanceof Error ? error.message : String(error));
      return 1;
    })
  )
);
function dispatch(command, flags) {
  const overrides = {
    url: flags.url,
    namespace: flags.namespace,
    database: flags.database,
    username: flags.username,
    password: flags.password,
    schema: flags.schema
  };
  const environment = flags.env;
  const config = resolveConfig(overrides, process.cwd(), environment);
  const options = {
    removeMissing: flags["remove-missing"] === true,
    assumeYes: flags.yes === true
  };
  switch (command) {
    case "init":
      return initCommand();
    case "config":
      return Effect4.flatMap(config, (c) => configCommand(c, environment));
    case "validate":
      return Effect4.flatMap(config, validateCommand);
    case "plan":
    case "diff":
      return Effect4.flatMap(config, (c) => planCommand(c, options));
    case "migrate":
      return Effect4.flatMap(config, (c) => migrateCommand(c, options));
    case "status":
      return Effect4.flatMap(config, statusCommand);
    case "rollback":
      return Effect4.flatMap(config, (c) => rollbackCommand(c, options));
    default:
      return Effect4.gen(function* () {
        yield* say.fail(`Unknown command: ${command}`);
        yield* say.info(USAGE);
        return 1;
      });
  }
}
var CONNECT_TIMEOUT = Duration.seconds(10);
var ConnectError = class extends Data3.TaggedError("ConnectError") {
};
function reasonOf(error) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error !== "object" || error === null) return String(error);
  const cause = "cause" in error ? error.cause : void 0;
  if (typeof cause === "object" && cause !== null && "message" in cause && typeof cause.message === "string" && cause.message)
    return cause.message;
  return "_tag" in error ? String(error._tag) : String(error);
}
function transport(config) {
  const auth = Auth.provider(
    Effect4.succeed({
      username: config.username,
      password: Redacted.make(config.password)
    })
  );
  const { url } = config;
  if (isWebSocketUrl(url))
    return Surreal.layerWebSocket(url, {
      auth,
      reconnect: Schedule.recurs(0)
    });
  if (isHttpUrl(url)) return Surreal.layerHttp(url, { auth });
  return Layer.effect(
    Surreal,
    Effect4.fail(
      new Error(
        "the address must start with ws://, wss://, http:// or https://"
      )
    )
  );
}
function connection(config) {
  return Layer.effect(
    Surreal,
    Effect4.gen(function* () {
      const services = yield* Layer.build(transport(config)).pipe(
        Effect4.timeoutOrElse({
          duration: CONNECT_TIMEOUT,
          orElse: () => Effect4.fail(
            new ConnectError({
              message: `Could not reach ${config.url} within ${Duration.toSeconds(CONNECT_TIMEOUT)}s.`,
              cause: void 0
            })
          )
        }),
        Effect4.mapError(
          (error) => (
            // A refused sign-in is the server's answer, not a failure to
            // connect, and a timeout already says where it was trying.
            error instanceof SurrealAuthenticationError || error instanceof ConnectError ? error : (
              // The address goes in the message: the driver reports a
              // refused connection without saying where it was trying to reach.
              new ConnectError({
                message: `Could not connect to ${config.url}: ${reasonOf(error)}`,
                cause: error
              })
            )
          )
        )
      );
      const surreal = Context.get(services, Surreal);
      yield* surreal.use({
        namespace: Namespace(config.namespace),
        database: Database(config.database)
      });
      return surreal;
    })
  );
}
function names(definitions) {
  return definitions.map(
    (definition) => "tb" in definition ? definition.tb : definition.name
  );
}
function withSchema(config, body) {
  return readDefinitions(config.schema).pipe(
    Effect4.flatMap(
      (definitions) => body(definitions).pipe(Effect4.provide(connection(config)))
    )
  );
}
function initCommand() {
  const files = [
    ["schema.ts", SCHEMA_TEMPLATE],
    ["surqlize.config.ts", CONFIG_TEMPLATE]
  ];
  return Effect4.gen(function* () {
    for (const [name, contents] of files) {
      if (existsSync2(name)) {
        yield* say.warn(`${name} already exists \u2014 leaving it alone`);
        continue;
      }
      yield* Effect4.tryPromise({
        try: () => writeFile(name, contents, "utf-8"),
        catch: (error) => error
      });
      yield* say.success(`Created ${name}`);
    }
    yield* say.info("");
    yield* say.info(
      `Next: edit ${style.bold("schema.ts")}, then run ${style.bold("surqlize plan")}`
    );
    return 0;
  });
}
function validateCommand(config) {
  return Effect4.gen(function* () {
    const definitions = yield* readDefinitions(config.schema);
    const tables = definitions.filter((d) => "tb" in d);
    const entities = definitions.filter((d) => "kind" in d);
    yield* say.success(`${config.schema} is valid`);
    yield* say.info(
      `  Tables and edges: ${names(tables).join(", ") || "none"}`
    );
    if (entities.length)
      yield* say.info(`  Other definitions: ${names(entities).join(", ")}`);
    return 0;
  });
}
function configCommand(config, environment) {
  return Effect4.gen(function* () {
    if (environment) yield* say.success(`Environment: ${environment}`);
    for (const [key, value] of Object.entries(config)) {
      yield* say.info(
        `  ${key.padEnd(10)} ${key === "password" ? "********" : value}`
      );
    }
    const environments = yield* listEnvironments();
    yield* say.info(
      environments.length ? `
  Environments: ${environments.join(", ")}` : "\n  No environments defined"
    );
    return 0;
  });
}
function planCommand(config, options) {
  return withSchema(
    config,
    (definitions) => Effect4.gen(function* () {
      const pending = yield* effect_exports.plan(definitions, options);
      if (!pending.hasChanges) {
        yield* say.success("The database matches the schema \u2014 nothing to do");
        return 0;
      }
      yield* say.info(style.bold(`${pending.changes.length} change(s):`));
      for (const change of pending.changes) {
        yield* say.info(`  ${style.dim(change.kind)} ${change.target}`);
      }
      yield* say.info("");
      yield* say.info(style.bold("Statements:"));
      yield* say.statements(pending.display);
      return 0;
    })
  );
}
function migrateCommand(config, options) {
  return withSchema(
    config,
    (definitions) => Effect4.gen(function* () {
      const pending = yield* effect_exports.plan(definitions, options);
      if (!pending.hasChanges) {
        yield* say.success("The database matches the schema \u2014 nothing to do");
        return 0;
      }
      yield* say.info(style.bold("Statements to apply:"));
      yield* say.statements(pending.display);
      yield* say.info("");
      if (options.removeMissing && !options.assumeYes) {
        const destructive = pending.changes.filter(
          (c) => c.kind.endsWith("remove")
        );
        if (destructive.length && !(yield* confirm(destructive.length))) {
          yield* say.warn("Cancelled");
          return 1;
        }
      }
      const result = yield* effect_exports.migrate(definitions, options, pending);
      yield* say.success(`Applied ${result?.up.length ?? 0} statement(s)`);
      return 0;
    })
  );
}
function statusCommand(config) {
  return Effect4.gen(function* () {
    const history = yield* effect_exports.applied();
    if (!history.length) {
      yield* say.info("No migrations have been applied");
      return 0;
    }
    yield* say.info(style.bold(`${history.length} migration(s):`));
    for (const migration of history) {
      yield* say.info(
        `  ${style.dim(migration.appliedAt)}  ${migration.up.length} statement(s)  ${style.dim(migration.checksum)}`
      );
    }
    return 0;
  }).pipe(Effect4.provide(connection(config)));
}
function rollbackCommand(config, options) {
  return Effect4.gen(function* () {
    const history = yield* effect_exports.applied();
    const last = history.at(-1);
    if (!last) {
      yield* say.warn("No migrations to roll back");
      return 0;
    }
    yield* checkOrder(history);
    yield* rollbackable(last);
    yield* say.info(style.bold("Statements to apply:"));
    yield* say.statements(last.down);
    yield* say.info("");
    if (!options.assumeYes && !(yield* confirm(last.down.length))) {
      yield* say.warn("Cancelled");
      return 1;
    }
    yield* effect_exports.rollback(last);
    yield* say.success("Rolled back");
    return 0;
  }).pipe(Effect4.provide(connection(config)));
}
function confirm(count) {
  return Effect4.gen(function* () {
    if (!process.stdin.isTTY) {
      yield* say.fail(
        "Refusing to continue without a terminal to confirm on. Pass --yes."
      );
      return false;
    }
    yield* Effect4.sync(
      () => process.stdout.write(
        `${style.yellow("!")} ${count} statement(s) will remove things. Continue? [y/N] `
      )
    );
    const answer = yield* Effect4.callback((resume) => {
      const input = process.stdin;
      const flowing = input.readableFlowing;
      const finish = (text) => {
        release();
        resume(Effect4.succeed(text));
      };
      const onData = (data) => finish(data.toString().trim());
      const onEnd = () => finish("");
      function release() {
        input.off("data", onData);
        input.off("end", onEnd);
        if (!flowing) input.pause();
      }
      input.once("end", onEnd);
      input.once("data", onData);
      return Effect4.sync(release);
    });
    return /^y(es)?$/i.test(answer);
  });
}
var SCHEMA_TEMPLATE = `/**
 * Your database schema.
 *
 * Every table and edge exported here is one Surqlize will manage. Run
 * \`surqlize plan\` to see what it would change, then \`surqlize migrate\` to apply it.
 */
import { expr, t, table } from "surqlize";

export const user = table("user", {
  name: t.string().assert("string::len($value) > 0"),
  email: t.string().assert("string::is_email($value)"),
  createdAt: t.date().default(expr("time::now()")).readonly(),
})
  .index("email_idx", { fields: ["email"], unique: true });
`;
var CONFIG_TEMPLATE = `/**
 * Where Surqlize connects, and which file describes the schema.
 *
 * Add an \`environments\` block to describe more than one deployment, then
 * select one with \`--env <name>\`.
 */
export default {
  schema: "./schema.ts",

  url: "ws://localhost:8000",
  namespace: "test",
  database: "test",
  username: "root",
  password: "root",
};
`;

// src/cli.ts
Effect5.runFork(
  main(process.argv.slice(2)).pipe(
    Effect5.flatMap(
      (code) => Effect5.sync(() => {
        process.exitCode = code;
      })
    ),
    // main() reports its own failures, so reaching here means a bug rather
    // than a bad command. Say so plainly instead of failing silently.
    Effect5.catchCause(
      (cause) => Effect5.sync(() => {
        const error = Cause2.squash(cause);
        console.error(error instanceof Error ? error.stack : String(error));
        process.exitCode = 1;
      })
    )
  )
);
