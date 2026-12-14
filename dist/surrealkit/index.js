import {
  verifiedServer
} from "../chunk-KHSGRCAV.js";
import {
  EdgeSchema,
  OrmError,
  TableSchema,
  descriptorKey,
  edge,
  external,
  t_exports,
  table
} from "../chunk-5Z7QED6O.js";
import "../chunk-MLKGABMK.js";

// src/surrealkit/index.ts
import { Layer, Schema } from "effect";
import { NoneAsAbsent } from "effect-surrealkit";
import {
  layerSurreal,
  withScopedTransaction
} from "effect-surrealkit/client";
import { SurrealClient } from "effect-surrealkit/client";

// src/surrealkit/handoff.ts
import { Data, Effect } from "effect";
import {
  canonicalJson,
  DocumentError,
  decodeDocument,
  semanticProjection
} from "effect-surrealkit/emitter";
import { escapeIdent } from "surrealdb";
var SchemaHandoffError = class extends Data.TaggedError("SchemaHandoffError") {
};
var primitive = {
  bool: "bool",
  int: "int",
  float: "float",
  number: "number",
  string: "string",
  datetime: "date",
  duration: "duration",
  decimal: "decimal",
  bytes: "bytes",
  uuid: "uuid"
};
var unsupported = {
  functions: "stored function",
  params: "parameter",
  accesses: "access method",
  analyzers: "analyzer",
  sequences: "sequence",
  buckets: "bucket",
  apis: "API",
  modules: "module",
  configs: "configuration",
  users: "user"
};
function nameable(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && escapeIdent(name) === name && name !== "__proto__";
}
function checkField(field, report) {
  for (const key of [
    "flexible",
    "readonly",
    "inline",
    "default",
    "value",
    "computed",
    "assert",
    "reference",
    "comment"
  ]) {
    const setting = field[key];
    if (setting !== void 0 && setting !== false)
      report(key, `field ${key} cannot be preserved`);
  }
  if (!Object.values(field.permissions).every((v) => v === true))
    report("permissions", "only FULL field permissions are supported");
}
function column(field, path, seen, issues, seenTable) {
  const report = (key, reason) => issues.push({ pointer: `${path}/${key}`, reason });
  const name = field.path[0];
  if (!name || field.path.length !== 1 || !nameable(name) || name === "id")
    report("path", "expected a single ordinary field name other than id");
  else if (seen.has(name)) report("path", "duplicate field name");
  else seen.add(name);
  checkField(field, report);
  const kind = field.kind?.kind;
  if (!kind || !Object.hasOwn(primitive, kind)) {
    report("kind", `unsupported field kind: ${kind ?? "undeclared"}`);
    return;
  }
  if (field.define !== void 0 && field.define !== `DEFINE FIELD ${name} ON ${seenTable} TYPE ${field.optional ? "none | " : ""}${kind} PERMISSIONS FULL`)
    report(
      "define",
      "field definition differs from its supported canonical form"
    );
  const type = `t.${primitive[kind]}()`;
  return `${JSON.stringify(name)}: ${field.optional ? `t.option(${type})` : type}`;
}
function render(source, index, seen, issues) {
  const path = `/tables/${index}`;
  const report = (key, reason) => issues.push({ pointer: `${path}/${key}`, reason });
  if (!nameable(source.name) || source.name === "_migrations")
    report("name", "expected an ordinary, non-reserved table name");
  if (seen.has(source.name)) report("name", "duplicate table name");
  seen.add(source.name);
  if (source.type.kind !== "normal")
    report("type", `unsupported table type: ${source.type.kind}`);
  if (!source.schemafull)
    report("schemafull", "a SCHEMALESS table is not representable");
  if (source.drop) report("drop", "DROP cannot be preserved");
  for (const k of [
    "idKey",
    "idKeyNames",
    "view",
    "changefeed",
    "comment"
  ])
    if (source[k] !== void 0) report(k, `table ${k} cannot be preserved`);
  if (!Object.values(source.permissions).every((v) => v === false))
    report("permissions", "only NONE table permissions are supported");
  for (const key of ["indexes", "events"])
    for (const [i, item] of source[key].entries())
      report(
        `${key}/${i}`,
        `${key} entry ${JSON.stringify(item.name)} cannot be preserved`
      );
  if (source.define !== void 0 && source.define !== `DEFINE TABLE ${source.name} TYPE NORMAL SCHEMAFULL PERMISSIONS NONE`)
    report(
      "define",
      "table definition differs from its supported canonical form"
    );
  const fields = /* @__PURE__ */ new Set();
  const columns = source.fields.map(
    (field, i) => column(field, `${path}/fields/${i}`, fields, issues, source.name)
  );
  return `  table(${JSON.stringify(source.name)}, { ${columns.join(", ")} }).permissions("NONE")`;
}
function checkDocument(doc, issues) {
  for (const [key, kind] of Object.entries(unsupported)) {
    for (const index of doc[key].keys())
      issues.push({
        pointer: `/${key}/${index}`,
        reason: `${kind} cannot be preserved`
      });
  }
  for (const [index, d] of doc.diagnostics.entries())
    issues.push({
      pointer: `/diagnostics/${index}`,
      reason: `unresolved ${d.severity} ${d.code} at ${d.source}${d.span ? ` [${d.span.start}, ${d.span.end})` : ""}: ${d.reason}`,
      ...d.span && { span: d.span }
    });
}
var handoffSchema = (input, source = "schema.v2.json") => Effect.gen(function* () {
  const doc = yield* decodeDocument(input).pipe(
    Effect.mapError(
      (error) => new DocumentError({ message: `${source}: ${error.message}` })
    )
  );
  const digest = yield* Effect.tryPromise({
    try: async () => crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        canonicalJson(semanticProjection({ ...doc }))
      )
    ),
    catch: () => new SchemaHandoffError({
      issues: [
        {
          pointer: "/semanticDigest",
          reason: "cannot compute SHA-256 over canonical document"
        }
      ],
      message: `${source}#/semanticDigest: cannot compute SHA-256 over canonical document`
    })
  });
  const hex = Array.from(
    new Uint8Array(digest),
    (v) => v.toString(16).padStart(2, "0")
  ).join("");
  const issues = [];
  if (doc.semanticDigest !== `sha256:${hex}`)
    issues.push({
      pointer: "/semanticDigest",
      reason: "digest mismatch; regenerate the document"
    });
  if (doc.tables.length === 0)
    issues.push({
      pointer: "/tables",
      reason: "expected at least one table"
    });
  const names = /* @__PURE__ */ new Set();
  const tables = doc.tables.map(
    (entry, index) => render(entry, index, names, issues)
  );
  checkDocument(doc, issues);
  if (issues.length)
    return yield* Effect.fail(
      new SchemaHandoffError({
        issues,
        message: issues.map((i) => `${source}#${i.pointer}: ${i.reason}`).join("\n")
      })
    );
  return `import { table, t } from "surqlize";

export default [
${tables.join(",\n")},
];
`;
});

// src/surrealkit/index.ts
var PREFIX = "effect-surrealkit/";
function representationOf(ast) {
  const found = ast.annotations?.representation;
  return typeof found?.id === "string" && found.id.startsWith(PREFIX) ? found : void 0;
}
function holding(base, ast) {
  const schema = Schema.make(ast);
  base.buildSchema = () => schema;
  return base;
}
function recordTables(types) {
  const tables = [];
  for (const member of types) {
    const found = representationOf(member);
    const table2 = found?.payload?.table;
    if (found?.id !== `${PREFIX}RecordIdFor` || table2 === void 0)
      return void 0;
    tables.push(table2);
  }
  return tables;
}
function leafOf(ast) {
  const found = representationOf(ast);
  if (found === void 0) return void 0;
  switch (found.id?.slice(PREFIX.length)) {
    case "RecordIdFor":
      return found.payload?.table === void 0 ? t_exports.record() : t_exports.record(found.payload.table);
    case "RecordIdAny":
      return t_exports.record();
    case "String":
      return t_exports.string();
    case "Int":
      return t_exports.int();
    case "Float":
      return t_exports.float();
    case "SurrealNumber":
      return t_exports.number();
    case "Int64":
      return t_exports.bigint();
    case "DateTime":
      return t_exports.any();
    case "Duration":
      return t_exports.duration();
    case "Uuid":
      return t_exports.uuid();
    case "Decimal":
      return t_exports.decimal();
    case "Bytes":
      return t_exports.bytes();
    default:
      return t_exports.any();
  }
}
function fieldOf(ast) {
  const leaf = leafOf(ast);
  if (leaf !== void 0) return holding(leaf, ast);
  switch (ast._tag) {
    case "String":
    case "TemplateLiteral":
      return holding(t_exports.string(), ast);
    case "Number":
      return holding(t_exports.number(), ast);
    case "Boolean":
      return holding(t_exports.bool(), ast);
    case "BigInt":
      return holding(t_exports.bigint(), ast);
    case "Null":
      return t_exports.null();
    case "Literal":
      return holding(literalBase(typeof ast.literal), ast);
    case "Objects": {
      const fields = {};
      for (const property of ast.propertySignatures) {
        const type = fieldOf(property.type);
        fields[String(property.name)] = property.type.context?.isOptional ? optional(type) : type;
      }
      return holding(t_exports.object(fields), ast);
    }
    case "Arrays":
      return ast.elements.length === 0 && ast.rest.length === 1 ? holding(t_exports.array(fieldOf(ast.rest[0])), ast) : holding(t_exports.any(), ast);
    case "Union":
      return unionOf(ast);
    case "Suspend":
      return holding(t_exports.any(), ast);
    default:
      return holding(t_exports.any(), ast);
  }
}
function optional(type) {
  return type.name === "option" ? type : t_exports.option(type);
}
function literalBase(kind) {
  switch (kind) {
    case "string":
      return t_exports.string();
    case "number":
      return t_exports.number();
    case "boolean":
      return t_exports.bool();
    case "bigint":
      return t_exports.bigint();
    default:
      return t_exports.any();
  }
}
function unionOf(ast) {
  const defined = ast.types.filter((member) => member._tag !== "Undefined");
  if (defined.length < ast.types.length) {
    if (defined.length === 0) return t_exports.none();
    const inner = defined.length === 1 ? fieldOf(defined[0]) : unionOf({ ...ast, types: defined });
    return holding(optional(inner), ast);
  }
  const nonNull = ast.types.filter((member) => member._tag !== "Null");
  if (nonNull.length < ast.types.length && nonNull.length > 0) {
    const inner = nonNull.length === 1 ? fieldOf(nonNull[0]) : unionOf({ ...ast, types: nonNull });
    return holding(t_exports.union([t_exports.null(), inner]), ast);
  }
  const tables = recordTables(ast.types);
  if (tables !== void 0) return holding(t_exports.record(tables), ast);
  const kinds = new Set(
    ast.types.map(
      (member) => member._tag === "Literal" ? typeof member.literal : member._tag
    )
  );
  if (kinds.size === 1) {
    const [kind] = kinds;
    if (kind === "string" || kind === "number" || kind === "boolean")
      return holding(literalBase(kind), ast);
  }
  return holding(t_exports.any(), ast);
}
function conditionalChildren(field) {
  return Object.values(field.fields ?? {}).some(
    (child) => child.select !== true || conditionalChildren(child)
  );
}
function checkVisibleRead(descriptor, visibility, version) {
  if (visibility !== "visible" && descriptor.visible !== descriptor.select)
    return;
  if (!Object.values(descriptor.fieldPermissions ?? {}).some(conditionalChildren))
    return;
  if (!verifiedServer(version, "3.1.6"))
    throw new OrmError(
      "Nested field permissions require a verified server version from 3.1.6. Pass serverVersion from the connected client or select only public fields."
    );
}
function fieldsOf(descriptor, visibility) {
  const read = descriptor[visibility];
  if (!read)
    throw new OrmError(
      `No ${visibility} schema for table "${descriptor.name}"`
    );
  const ast = read.ast;
  if (ast._tag !== "Objects")
    throw new OrmError(
      `The select schema of table "${descriptor.name}" is not a struct`
    );
  const fields = {};
  for (const property of ast.propertySignatures) {
    const type = fieldOf(property.type);
    fields[String(property.name)] = property.type.context?.isOptional ? optional(type) : type;
  }
  if (!fields.id)
    throw new OrmError(`Missing record id on table "${descriptor.name}"`);
  Object.assign(fields.id, {
    [descriptorKey]: {
      names: descriptor.idParts ?? [],
      codecs: { ...descriptor, read, visibility },
      accepts: Schema.is(descriptor.id),
      row: holding(t_exports.object(fields), NoneAsAbsent(read).ast)
    }
  });
  return fields;
}
function edgeTables(schemas, relation) {
  if (schemas.some(
    (schema) => representationOf(schema.ast)?.id === `${PREFIX}RecordIdAny`
  ))
    return [];
  const tables = recordTables(schemas.map((schema) => schema.ast));
  if (tables === void 0 || tables.length === 0)
    throw new OrmError(
      `The endpoints of relation "${relation}" are not record ids of named tables`
    );
  return tables;
}
function fromTable(descriptor, options) {
  const visibility = options?.visibility ?? "select";
  checkVisibleRead(descriptor, visibility, options?.serverVersion);
  const fields = fieldsOf(descriptor, visibility);
  if (descriptor.type === "relation" && descriptor.edge !== void 0) {
    return external(
      edge(
        edgeTables(descriptor.edge.in, descriptor.name),
        descriptor.name,
        edgeTables(descriptor.edge.out, descriptor.name),
        fields
      )
    );
  }
  return external(table(descriptor.name, fields));
}
function fromStore(store, options) {
  return Object.fromEntries(
    Object.entries(store.tables).map(([name, descriptor]) => [
      name,
      options ? fromTable(descriptor, options) : fromTable(descriptor)
    ])
  );
}
var clientLayer = layerSurreal;
var layer = (surreal) => Layer.provideMerge(clientLayer, surreal);
var kitTransaction = withScopedTransaction;
export {
  EdgeSchema,
  SchemaHandoffError,
  SurrealClient,
  TableSchema,
  clientLayer,
  fieldOf,
  fromStore,
  fromTable,
  handoffSchema,
  kitTransaction,
  layer
};
