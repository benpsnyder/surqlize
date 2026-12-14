import {
  EdgeSchema,
  OrmError,
  TableSchema,
  descriptorKey,
  edge,
  t_exports,
  table
} from "../chunk-QSJ74XUU.js";
import "../chunk-MLKGABMK.js";

// src/surrealkit/index.ts
import { Layer, Schema } from "effect";
import { NoneAsAbsent } from "effect-surrealkit";
import { layerSurreal } from "effect-surrealkit/client";
import { isVersionSupported } from "surrealdb";
import { SurrealClient } from "effect-surrealkit/client";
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
  if (!version || !/^(?:surrealdb-)?\d+\.\d+\.\d+(?:\+[a-z0-9.-]+)?$/i.test(version) || !isVersionSupported(version, "3.1.6"))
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
    return edge(
      edgeTables(descriptor.edge.in, descriptor.name),
      descriptor.name,
      edgeTables(descriptor.edge.out, descriptor.name),
      fields
    );
  }
  return table(descriptor.name, fields);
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
export {
  EdgeSchema,
  SurrealClient,
  TableSchema,
  clientLayer,
  fieldOf,
  fromStore,
  fromTable,
  layer
};
