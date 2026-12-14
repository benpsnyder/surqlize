import {
  computedFields,
  defineEvent,
  defineField,
  defineIndex,
  defineTable,
  flattenFields,
  renderingOrmOver
} from "./chunk-HYV5MFMI.js";
import {
  verifiedServer
} from "./chunk-KHSGRCAV.js";
import {
  EdgeSchema,
  OrmError,
  requireLocalDefinitions
} from "./chunk-5Z7QED6O.js";
import {
  __export
} from "./chunk-MLKGABMK.js";

// src/migrator/canonical.ts
var DURATION_UNITS = [
  ["y", 365n * 24n * 3600n * 1000000000n],
  ["w", 7n * 24n * 3600n * 1000000000n],
  ["d", 24n * 3600n * 1000000000n],
  ["h", 3600n * 1000000000n],
  ["m", 60n * 1000000000n],
  ["s", 1000000000n],
  ["ms", 1000000n],
  ["us", 1000n],
  ["ns", 1n]
];
var DURATION_PART = /(\d+)(ns|µs|us|ms|[ywdhms])/g;
var DURATION = /\b(?:\d+(?:ns|µs|us|ms|[ywdhms]))+\b/g;
function normaliseDuration(text) {
  let total = 0n;
  let matched = false;
  DURATION_PART.lastIndex = 0;
  for (const part of text.matchAll(DURATION_PART)) {
    const unit = part[2] === "\xB5s" ? "us" : part[2];
    const size = DURATION_UNITS.find(([name2]) => name2 === unit)?.[1];
    if (size === void 0) return text;
    total += BigInt(part[1]) * size;
    matched = true;
  }
  if (!matched) return text;
  if (total === 0n) return "0ns";
  let rest = total;
  let out = "";
  for (const [unit, size] of DURATION_UNITS) {
    const count = rest / size;
    if (count > 0n) {
      out += `${count}${unit}`;
      rest -= count * size;
    }
  }
  return out;
}
var AFTER_TYPE = /\s+(FLEXIBLE|DEFAULT|VALUE|READONLY|REFERENCE|ASSERT|PERMISSIONS|COMMENT)\b/i;
var RULES = [
  // `DEFINE FIELD x ON TABLE t` is stored as `DEFINE FIELD x ON t`
  [/\bON\s+TABLE\s+/gi, "ON "],
  // OVERWRITE says how a statement is applied, not what it defines
  [/\bDEFINE\s+(FIELD|TABLE)\s+OVERWRITE\s+/gi, "DEFINE $1 "],
  // A config is reported without its keyword: `DEFINE CONFIG GRAPHQL TABLES
  // AUTO` reads back as `GRAPHQL TABLES AUTO`. Stripped from both sides.
  [/^DEFINE\s+CONFIG\s+(OVERWRITE\s+)?/i, ""],
  // SurrealDB backticks identifiers when it stores them — function namespaces
  // (`rand`::uuid::v7()) and any field whose name is a reserved word (`by`).
  // Applied to both sides, so a genuine backtick inside a string literal would
  // be stripped from both and still compare equal.
  [/`([A-Za-z_][A-Za-z0-9_]*)`/g, "$1"],
  // Array element fields are reported with dots but defined with brackets
  [/\[\*\]/g, ".*"],
  // CONCURRENTLY says how to build an index, not what it is, and is not stored
  [/\s+CONCURRENTLY\b/gi, ""],
  // HNSW derives LM from M, as a long float. Comparing it adds nothing that
  // comparing M does not, and matching the printed precision is fragile.
  [/\s+LM\s+[\d.]+f?/gi, ""],
  // SurrealDB stores string literals single-quoted. Only rewrite literals with
  // no quote of either kind inside, so an apostrophe cannot change the meaning.
  [/"([^"'\\]*)"/g, "'$1'"],
  // A non-integer literal reads back with a float suffix, whatever the field's
  // declared type: `DEFAULT 1.5` on a decimal is stored as `DEFAULT 1.5f`.
  [/(\d+\.\d+)f\b/g, "$1"],
  // A set default reads back with a space after the cast: `DEFAULT <set>[]` is
  // stored as `DEFAULT <set> []`. Applied before whitespace is collapsed.
  [/<set>\s+\[/g, "<set>["],
  // `IN` is stored as `INSIDE`, and `NOT IN` as `NOT INSIDE`, which 3.3 writes
  // as one word: `NOTINSIDE`
  [/\bNOT\s*INSIDE\b/g, "NOT IN"],
  [/\bINSIDE\b/g, "IN"],
  // A THROW used as a value reads back parenthesised: `?? (THROW 'x')`
  [/\(\s*(THROW\s+'[^']*')\s*\)/g, "$1"],
  // A function body reads back without the semicolon before its closing brace
  [/;\s*\}/g, " }"],
  // Whitespace carries no meaning between tokens
  [/\s+/g, " "],
  // An empty block is stored spaced: `DEFAULT {}` reads back as `DEFAULT {  }`
  [/\{\s*\}/g, "{}"],
  // Nor does spacing around a separator: TOKENIZERS BLANK,CLASS is stored
  // unspaced while FILTERS LOWERCASE, ASCII is spaced.
  [/\s*,\s*/g, ", "]
];
function canonicalise(statement) {
  let result = statement.trim().replace(/;$/, "");
  for (const [pattern, replacement] of RULES) {
    result = result.replace(pattern, replacement);
  }
  result = result.replace(DURATION, normaliseDuration);
  const { body, comment, permissions } = extractTrailingClauses(result);
  const parts = [unwrapComputed(normaliseTypeClause(body).trim())];
  if (comment) parts.push(`COMMENT ${comment}`);
  if (/^DEFINE (FIELD|TABLE)\b/i.test(result)) {
    parts.push(
      normalisePermissions(permissions, /^DEFINE FIELD\b/i.test(result))
    );
  } else if (permissions && !/^FULL$/i.test(permissions)) {
    parts.push(`PERMISSIONS ${permissions}`);
  }
  return unwrapThen(parts.join(" ").trim());
}
function unwrapThen(statement) {
  const start = statement.search(/\bTHEN\s+\(/);
  if (start === -1) return statement;
  const open = statement.indexOf("(", start);
  const close = matchParen(statement, open);
  if (close === -1) return statement;
  return statement.slice(0, open) + statement.slice(open + 1, close) + statement.slice(close + 1);
}
function unwrapComputed(body) {
  const match = body.match(/\bCOMPUTED\s+/);
  if (match?.index === void 0) return body;
  const start = match.index + match[0].length;
  let expression = collapseDoubled(body.slice(start).trim());
  while (expression.startsWith("(") && matchParen(expression, 0) === expression.length - 1) {
    expression = expression.slice(1, -1).trim();
  }
  return `${body.slice(0, start)}${expression}`;
}
function collapseDoubled(expression) {
  let result = expression;
  for (let i = 0; i < result.length - 1; i++) {
    if (result[i] !== "(" || result[i + 1] !== "(") continue;
    const inner = matchParen(result, i + 1);
    if (inner === -1 || matchParen(result, i) !== inner + 1) continue;
    result = `${result.slice(0, i)}${result.slice(i + 1, inner + 1)}${result.slice(inner + 2)}`;
    i -= 1;
  }
  return result;
}
function matchParen(input, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < input.length; i++) {
    if (input[i] === "(") depth += 1;
    else if (input[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function extractTrailingClauses(statement) {
  const comment = statement.match(/\sCOMMENT\s+('[^']*'|"[^"]*")/i);
  const permissions = statement.match(
    /\sPERMISSIONS\s+(?=(?:FULL|NONE|FOR|WHERE)\b)(.+?)(?=\sCOMMENT\s|$)/i
  );
  let body = statement;
  if (comment) body = body.replace(comment[0], "");
  if (permissions) body = body.replace(permissions[0], "");
  return {
    body: body.trim(),
    comment: comment?.[1] ?? null,
    permissions: permissions?.[1]?.trim() ?? null
  };
}
function normalisePermissions(clause, isField) {
  const fallback = isField ? "FULL" : "NONE";
  const rules = {
    create: fallback,
    delete: fallback,
    select: fallback,
    update: fallback
  };
  if (clause && !/^(FULL|NONE)$/i.test(clause)) {
    for (const group of clause.split(/\bFOR\b/i)) {
      const trimmed = group.trim().replace(/,$/, "").trim();
      if (!trimmed) continue;
      const [operations, rule] = splitOperations(trimmed);
      for (const operation of operations) rules[operation] = rule;
    }
  } else if (clause) {
    for (const operation of OPERATIONS) rules[operation] = clause.toUpperCase();
  }
  return `PERMISSIONS ${OPERATIONS.map((op) => `FOR ${op} ${rules[op]}`).join(", ")}`;
}
function splitOperations(group) {
  const operations = [];
  let rest = group;
  while (true) {
    const match = rest.match(/^(create|delete|select|update)\s*,?\s*/i);
    if (!match) break;
    operations.push(match[1].toLowerCase());
    rest = rest.slice(match[0].length);
  }
  return [operations, rest.trim() || "FULL"];
}
var OPERATIONS = ["create", "delete", "select", "update"];
function equivalent(a, b) {
  return canonicalise(a) === canonicalise(b);
}
function normaliseTypeExpression(expression) {
  let out = "";
  let i = 0;
  while (i < expression.length) {
    if (expression.startsWith("option<", i)) {
      const open = i + "option".length;
      const close = matchAngleBracket(expression, open);
      if (close === -1) {
        out += expression.slice(i);
        break;
      }
      out += `none | ${normaliseTypeExpression(expression.slice(open + 1, close))}`;
      i = close + 1;
      continue;
    }
    const collection = collectionAt(expression, i);
    if (collection) {
      const open = i + collection.length;
      const close = matchAngleBracket(expression, open);
      if (close === -1) {
        out += expression.slice(i);
        break;
      }
      out += collapseElement(
        collection,
        normaliseTypeExpression(expression.slice(open + 1, close))
      );
      i = close + 1;
      continue;
    }
    out += expression[i];
    i += 1;
  }
  return out;
}
function collectionAt(expression, index) {
  if (expression.startsWith("array<", index)) return "array";
  if (expression.startsWith("set<", index)) return "set";
  return null;
}
function collapseElement(collection, inner) {
  return inner.trim() === "any" ? collection : `${collection}<${inner}>`;
}
function matchAngleBracket(input, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < input.length; i++) {
    if (input[i] === "<") depth += 1;
    else if (input[i] === ">") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function normaliseTypeClause(statement) {
  const start = statement.search(/\bTYPE\s+/i);
  if (start === -1) return statement;
  const typeStart = start + statement.slice(start).match(/\bTYPE\s+/i)[0].length;
  const rest = statement.slice(typeStart);
  const end = rest.search(AFTER_TYPE);
  const expression = end === -1 ? rest : rest.slice(0, end);
  const trailing = end === -1 ? "" : rest.slice(end);
  return statement.slice(0, typeStart) + normaliseTypeExpression(expression) + trailing;
}

// src/migrator/existing-rows.ts
function requireStep(value, reason) {
  if (!value) throw new OrmError(`Existing-row rename: ${reason}`);
}
var simple = (name2) => typeof name2 === "string" && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name2);
var copy = (table, from, to) => `UPDATE ${table} SET ${to} = ${from} RETURN NONE;`;
var empty = () => ({ changes: [], up: [], down: [], display: [] });
function step(options, up, down) {
  const { table, from, to, phase } = options;
  const kind = phase === "repoint" ? "index.modify" : "field.rename";
  return {
    up,
    down,
    display: up,
    changes: [
      {
        kind,
        target: `${table}.${from} -> ${to} (${phase})`,
        up,
        down,
        display: up
      }
    ]
  };
}
function validateColumns(schema, current, op) {
  const { from, to, table } = op;
  const fields = flattenFields(schema.fields).filter(
    (field2) => field2.name !== "id"
  );
  const field = fields[0];
  requireStep(
    fields.length === 1 && field?.name === to && field.ddl.previousNames?.includes(from),
    "declare one target with .was(source)"
  );
  requireStep(
    Object.keys(current.fields).every((name2) => name2 === from || name2 === to),
    "unexpected stored fields"
  );
  const existing = current.fields[from] ?? current.fields[to];
  requireStep(existing, "missing source");
  const grants = existing.split(" PERMISSIONS ")[1];
  requireStep(
    grants && /^(?:(?:FOR|select|create|update|delete|FULL|NONE|,| )+)$/.test(grants),
    "custom grant expressions require separate review"
  );
  const ddl = (name2) => `DEFINE FIELD ${name2} ON ${table} TYPE string PERMISSIONS ${grants}`;
  requireStep(
    equivalent(defineField(table, field), ddl(to)),
    "only a required string with the same simple permissions can be renamed"
  );
  for (const name2 of [from, to]) {
    const stored = current.fields[name2];
    requireStep(
      stored === void 0 || stored === ddl(name2),
      "unsupported stored type, default or permissions"
    );
  }
  return ddl;
}
function validateIndex(schema, current, op) {
  const { from, to, table } = op;
  const indexes = Object.entries(schema.ddl.indexes ?? {});
  requireStep(
    indexes.length === Object.keys(current.indexes).length && indexes.length <= 1,
    "declare the existing unique index"
  );
  const index = indexes[0];
  if (!index) return;
  const [name2, spec] = index;
  requireStep(
    simple(name2) && !spec.concurrently && spec.unique && spec.fields?.length === 1 && spec.fields[0] === to,
    "only a synchronous single-column unique index is supported"
  );
  const ddl = (field) => `DEFINE INDEX ${name2} ON ${table} FIELDS ${field} UNIQUE`;
  requireStep(
    equivalent(defineIndex(table, { name: name2, ...spec }), ddl(to)),
    "index options changed"
  );
  const stored = current.indexes[name2];
  requireStep(
    stored === ddl(from) || stored === ddl(to),
    "unexpected index definition"
  );
  return {
    name: name2,
    ddl,
    moved: stored === ddl(to),
    move: (field) => defineIndex(
      table,
      { name: name2, fields: [field], unique: true },
      { overwrite: true }
    )
  };
}
function existingRowsDiff(schema, current, op) {
  const { table, from, to, phase } = op;
  requireStep(
    ["copy", "repoint", "retire"].includes(phase) && op.kind === "rename-string" && simple(table) && simple(from) && simple(to) && from !== to && from !== "id" && to !== "id",
    "invalid names or operation"
  );
  requireStep(
    typeof current?.generation === "number" && Number.isSafeInteger(current.generation) && current.generation >= 0 && !Object.hasOwn(schema._fields, "id") && schema.tb === table && schema.ddl.schemafull !== false && equivalent(defineTable(schema), current.definition),
    "requires the matching 4.x SCHEMAFULL table"
  );
  requireStep(
    !Object.keys(current.events).length && !Object.keys(schema.ddl.events ?? {}).length,
    "events require a custom data migration"
  );
  const field = validateColumns(schema, current, op);
  const index = validateIndex(schema, current, op);
  const hasSource = Object.hasOwn(current.fields, from);
  const hasTarget = Object.hasOwn(current.fields, to);
  const guard = (state, indexed) => {
    const columns = state === "both" ? [from, to] : [state === "before" ? from : to];
    const fields = Object.fromEntries(
      columns.map((name2) => [name2, field(name2)])
    );
    const indexes = index ? { [index.name]: index.ddl(indexed) } : {};
    const catalog = `(INFO FOR TABLE ${table})`;
    return `IF ${catalog}.migrations.progress IS NOT NONE OR (INFO FOR DB).tables.${table} != ${JSON.stringify(current.definition)} OR ${catalog}.fields != ${JSON.stringify(fields)} OR ${catalog}.indexes != ${JSON.stringify(indexes)} OR ${catalog}.events != {} { THROW "Rename catalog changed" };`;
  };
  const check = (bad) => `IF array::len((SELECT VALUE id FROM ${table} WHERE ${bad} LIMIT 1)) > 0 { THROW "Rename would lose data" };`;
  const equal = check(
    `!type::is_string(${from}) OR !type::is_string(${to}) OR ${from} != ${to}`
  );
  const add = (a, b) => [
    check(`!type::is_string(${a}) OR ${b} IS NOT NONE`),
    `${field(b)} MIGRATE EXISTING ROWS AS rename_${b}_${current.generation} USING "";`,
    copy(table, a, b),
    equal
  ];
  const drop = (name2) => [
    equal,
    `REMOVE FIELD ${name2} ON TABLE ${table};`
  ];
  if (!hasSource) {
    requireStep(
      !index || index.moved,
      "index still refers to a removed column"
    );
    return empty();
  }
  if (phase === "copy") {
    if (hasTarget) return empty();
    requireStep(!index?.moved, "index moved before copy");
    return step(
      op,
      [guard("before", from), ...add(from, to)],
      [guard("both", from), ...drop(to)]
    );
  }
  requireStep(hasTarget, "copy the values first");
  if (phase === "repoint") {
    if (!index || index.moved) return empty();
    return step(
      op,
      [guard("both", from), equal, index.move(to)],
      [guard("both", to), equal, index.move(from)]
    );
  }
  requireStep(
    phase === "retire" && (!index || index.moved),
    "repoint the index before retiring the source"
  );
  return step(
    op,
    [guard("both", to), ...drop(from)],
    [guard("after", to), ...add(to, from)]
  );
}
function requirePriorStep(current, op, up) {
  const { from, to, table } = op;
  if (!current?.fields[from] || !current.fields[to]) return;
  const index = Object.keys(current.indexes)[0];
  const moved = index && defineIndex(
    table,
    { name: index, fields: [to], unique: true },
    { overwrite: true }
  );
  const switching = moved && current.indexes[index] === `DEFINE INDEX ${index} ON ${table} FIELDS ${to} UNIQUE`;
  requireStep(
    up?.includes(switching ? moved : copy(table, from, to)),
    "both columns exist without a matching approved step"
  );
}

// src/migrator/secrets.ts
var PLACEHOLDER = "<redacted>";
var REPORTED = "[REDACTED]";
var MARKER = "-- cannot restore access ";
var MARKER_REASON = ": its keys are not readable from the database";
var DEFINE_ACCESS = /^\s*DEFINE\s+ACCESS\s+(?:OVERWRITE\s+|IF\s+NOT\s+EXISTS\s+)?(`(?:[^`\\]|\\.)*`|⟨(?:[^⟩\\]|\\.)*⟩|\S+)/i;
function keyLiterals(statement) {
  const found = [];
  let i = 0;
  while (i < statement.length) {
    const char = statement[i];
    if (char === "'" || char === '"') {
      i = endOfString(statement, i);
      continue;
    }
    if (isKeyword(statement, i)) {
      let next = i + 3;
      while (/\s/.test(statement[next] ?? "")) next += 1;
      const quote = statement[next];
      if (quote === "'" || quote === '"') {
        const end = endOfString(statement, next);
        found.push({
          start: next,
          end,
          value: statement.slice(next + 1, end - 1)
        });
        i = end;
        continue;
      }
    }
    i += 1;
  }
  return found;
}
function endOfString(statement, start) {
  const quote = statement[start];
  let i = start + 1;
  while (i < statement.length) {
    if (statement[i] === "\\") i += 2;
    else if (statement[i] === quote) return i + 1;
    else i += 1;
  }
  return statement.length;
}
function isKeyword(statement, index) {
  if (statement.slice(index, index + 3).toUpperCase() !== "KEY") return false;
  return !/[A-Za-z0-9_]/.test(statement[index - 1] ?? "") && !/[A-Za-z0-9_]/.test(statement[index + 3] ?? "");
}
function redactSecrets(statement) {
  if (!DEFINE_ACCESS.test(statement)) return statement;
  let out = "";
  let from = 0;
  for (const { start, end } of keyLiterals(statement)) {
    out += statement.slice(from, start) + PLACEHOLDER;
    from = end;
  }
  return out + statement.slice(from);
}
function hidesKey(statement) {
  return DEFINE_ACCESS.test(statement) && keyLiterals(statement).some(({ value }) => value === REPORTED);
}
function restoreStatement(reported) {
  if (!hidesKey(reported)) return `${reported};`;
  const name2 = DEFINE_ACCESS.exec(reported)?.[1] ?? "";
  return `${MARKER}${name2}${MARKER_REASON}`;
}
function unrestorableAccess(down) {
  for (const statement of down) {
    if (statement.startsWith(MARKER)) {
      const named = statement.slice(MARKER.length);
      return named.endsWith(MARKER_REASON) ? named.slice(0, -MARKER_REASON.length) : named;
    }
    if (hidesKey(statement)) return DEFINE_ACCESS.exec(statement)?.[1];
  }
  return void 0;
}

// src/migrator/diff.ts
function diff(definitions2, current, options = {}) {
  requireLocalDefinitions(definitions2);
  const drafts = [];
  const schemas = definitions2.filter(isTableSchema);
  const entities = definitions2.filter(isDatabaseEntity);
  if (options.existingRows) {
    const schema = schemas[0];
    const stored = current.tables[options.existingRows.table];
    if (!schema || !stored || definitions2.length !== 1 || options.removeMissing)
      throw new OrmError("Review one existing table without removeMissing");
    return existingRowsDiff(schema, stored, options.existingRows);
  }
  const declared = new Set(schemas.map((s) => s.tb));
  const render = {
    tables: Object.fromEntries(schemas.map((s) => [s.tb, s]))
  };
  if (schemas.some((s) => "computedFields" in s && s.computedFields.length)) {
    render.orm = renderingOrmOver(schemas);
  }
  const entityChanges = diffEntities(entities, current, options);
  drafts.push(...entityChanges.first);
  for (const schema of schemas) {
    const table = current.tables[schema.tb];
    if (table) {
      drafts.push(...diffTable(schema, table, options, render));
    } else {
      drafts.push(createTable(schema, render));
    }
  }
  if (options.removeMissing) {
    for (const name2 of Object.keys(current.tables)) {
      if (declared.has(name2)) continue;
      drafts.push({
        kind: "table.remove",
        target: name2,
        up: [`REMOVE TABLE ${name2};`],
        // The table's definition is known, but its data is not, so a
        // rollback can only restore the shape.
        down: [`${current.tables[name2]?.definition};`]
      });
    }
  }
  drafts.push(...entityChanges.last);
  const changes2 = drafts.map(
    (draft) => ({ ...draft, display: draft.up.map(redactSecrets) })
  );
  return {
    changes: changes2,
    up: changes2.flatMap((c) => c.up),
    display: changes2.flatMap((c) => c.display),
    down: [...changes2].reverse().flatMap((c) => c.down)
  };
}
function createTable(schema, render) {
  const up = defineSchemaStatements(schema, render);
  return {
    kind: "table.create",
    target: schema.tb,
    up,
    down: [`REMOVE TABLE ${schema.tb};`]
  };
}
function diffTable(schema, current, options, render) {
  const changes2 = [];
  const desiredTable = defineTable(schema, render);
  if (!same(desiredTable, current.definition)) {
    changes2.push({
      kind: "table.modify",
      target: schema.tb,
      up: [defineTable(schema, { ...render, overwrite: true })],
      down: [overwriteStored(current.definition)]
    });
  }
  changes2.push(...diffFields(schema, current, options, render));
  changes2.push(...diffAttachments(schema, current, options));
  return changes2;
}
function diffAttachments(schema, current, options) {
  return [
    ...diffNamed(
      schema.ddl.indexes ?? {},
      current.indexes,
      "index",
      (name2, spec, overwrite) => defineIndex(schema.tb, { name: name2, ...spec }, { overwrite }),
      (name2) => `REMOVE INDEX ${name2} ON TABLE ${schema.tb};`,
      options
    ),
    ...diffNamed(
      schema.ddl.events ?? {},
      current.events,
      "event",
      (name2, spec, overwrite) => defineEvent(schema.tb, { name: name2, ...spec }, { overwrite }),
      (name2) => `REMOVE EVENT ${name2} ON TABLE ${schema.tb};`,
      options
    )
  ].map((change) => ({
    ...change,
    target: `${schema.tb}.${change.target}`
  }));
}
function diffNamed(declared, stored, kind, define, remove, options) {
  const changes2 = [];
  const renamedFrom = /* @__PURE__ */ new Set();
  for (const [name2, spec] of Object.entries(declared)) {
    const existing = stored[name2];
    const oldName = !existing ? spec.previousNames?.find((previous) => stored[previous]) : void 0;
    if (oldName) {
      renamedFrom.add(oldName);
      changes2.push({
        kind: `${kind}.modify`,
        target: `${oldName} -> ${name2}`,
        up: [define(name2, spec, false), remove(oldName)],
        down: [`${stored[oldName]};`, remove(name2)]
      });
      continue;
    }
    if (!existing) {
      changes2.push({
        kind: `${kind}.create`,
        target: name2,
        up: [define(name2, spec, false)],
        down: [remove(name2)]
      });
      continue;
    }
    if (!same(define(name2, spec, false), existing)) {
      changes2.push({
        kind: `${kind}.modify`,
        target: name2,
        up: [define(name2, spec, true)],
        down: [overwriteStored(existing)]
      });
    }
  }
  if (!options.removeMissing) return changes2;
  for (const [name2, existing] of Object.entries(stored)) {
    if (name2 in declared || renamedFrom.has(name2)) continue;
    changes2.push({
      kind: `${kind}.remove`,
      target: name2,
      up: [remove(name2)],
      down: [`${existing};`]
    });
  }
  return changes2;
}
function diffFields(schema, current, options, render) {
  const changes2 = [];
  const fields = definableFields(schema);
  const renamedFrom = /* @__PURE__ */ new Set();
  for (const field of fields) {
    const stored = current.fields[storedName(field.name)];
    const oldName = renameSource(field, current);
    if (oldName) {
      renamedFrom.add(oldName);
      changes2.push(renameField(schema, field, oldName, current, render));
      continue;
    }
    if (!stored) {
      changes2.push({
        kind: "field.create",
        target: `${schema.tb}.${field.name}`,
        up: [defineField(schema.tb, field, render)],
        down: [`REMOVE FIELD ${field.name} ON TABLE ${schema.tb};`]
      });
      continue;
    }
    const desired = defineField(schema.tb, field, render);
    if (!same(desired, stored)) {
      changes2.push({
        kind: "field.modify",
        target: `${schema.tb}.${field.name}`,
        up: [defineField(schema.tb, field, { ...render, overwrite: true })],
        // The stored definition, over the one this puts in its place.
        down: [overwriteStored(stored)]
      });
    }
  }
  const computed = computedFields(schema, render);
  const overwrites = computedFields(schema, { ...render, overwrite: true });
  for (const [index, field] of computed.entries()) {
    const stored = current.fields[field.name];
    if (!stored) {
      changes2.push({
        kind: "field.create",
        target: `${schema.tb}.${field.name}`,
        up: [field.sql],
        down: [`REMOVE FIELD ${field.name} ON TABLE ${schema.tb};`]
      });
    } else if (!same(field.sql, stored)) {
      changes2.push({
        kind: "field.modify",
        target: `${schema.tb}.${field.name}`,
        up: [overwrites[index]?.sql ?? field.sql],
        // The stored definition, over the one this puts in its place.
        down: [overwriteStored(stored)]
      });
    }
  }
  if (!options.removeMissing) return changes2;
  const declaredNames = /* @__PURE__ */ new Set([
    ...fields.map((f) => storedName(f.name)),
    ...computed.map((f) => f.name)
  ]);
  changes2.push(
    ...removeUndeclaredFields(schema, current, declaredNames, renamedFrom)
  );
  return changes2;
}
function overwriteStored(stored) {
  return restoreDefinition(stored).replace(
    /^DEFINE (\w+) /i,
    "DEFINE $1 OVERWRITE "
  );
}
function restoreDefinition(stored) {
  return restoreStatement(
    /^(?:GRAPHQL|API)\b/i.test(stored) ? `DEFINE CONFIG ${stored}` : stored
  );
}
function removeUndeclaredFields(schema, current, declaredNames, renamedFrom) {
  const changes2 = [];
  for (const [name2, stored] of Object.entries(current.fields)) {
    if (declaredNames.has(name2) || renamedFrom.has(name2)) continue;
    if (isArrayElement(name2, declaredNames)) continue;
    if (isDatabaseOwned(name2, schema)) continue;
    changes2.push({
      kind: "field.remove",
      target: `${schema.tb}.${name2}`,
      up: [`REMOVE FIELD ${name2} ON TABLE ${schema.tb};`],
      down: [`${stored};`]
    });
  }
  return changes2;
}
function renameField(schema, field, oldName, current, render) {
  const tb = schema.tb;
  return {
    kind: "field.rename",
    target: `${tb}.${oldName} -> ${field.name}`,
    up: [
      defineField(tb, field, render),
      `UPDATE ${tb} SET ${field.name} = ${oldName};`,
      `REMOVE FIELD ${oldName} ON TABLE ${tb};`,
      `UPDATE ${tb} UNSET ${oldName};`
    ],
    down: [
      `${current.fields[oldName]};`,
      `UPDATE ${tb} SET ${oldName} = ${field.name};`,
      `REMOVE FIELD ${field.name} ON TABLE ${tb};`,
      `UPDATE ${tb} UNSET ${field.name};`
    ]
  };
}
function renameSource(field, current) {
  const previous = field.ddl.previousNames;
  if (!previous?.length) return null;
  if (current.fields[storedName(field.name)]) return null;
  return previous.find((name2) => current.fields[storedName(name2)]) ?? null;
}
function isDatabaseOwned(name2, schema) {
  if (name2 === "id") return true;
  return schema instanceof EdgeSchema && (name2 === "in" || name2 === "out");
}
function isArrayElement(name2, declared) {
  const marker2 = name2.indexOf(".*");
  if (marker2 === -1) return false;
  return declared.has(name2.slice(0, marker2));
}
function isTableSchema(definition) {
  return "tb" in definition;
}
function isDatabaseEntity(definition) {
  return "kind" in definition && "define" in definition;
}
function diffEntities(entities, current, options) {
  const result = { first: [], last: [] };
  const seen = /* @__PURE__ */ new Map();
  for (const entity of entities) {
    const stored = current.entities[entity.kind] ?? {};
    const claimed = seen.get(entity.kind) ?? /* @__PURE__ */ new Set();
    claimed.add(entity.key);
    seen.set(entity.kind, claimed);
    const change = diffEntity(entity, stored);
    if (!change) continue;
    if (change.renamedFrom) claimed.add(change.renamedFrom);
    result.first.push(change.change);
    if (change.last) result.last.push(change.last);
  }
  if (options.removeMissing) {
    const removals = removeUndeclaredEntities(entities, current, seen);
    result.first.push(...removals.first);
    result.last.push(...removals.last);
  }
  return result;
}
function removedAfterTables(entity) {
  return entity.kind === "analyzer";
}
var sequenceRollback = "-- A sequence counter cannot be recovered from INFO.";
function keepSequence(entity, name2) {
  if (entity.kind === "sequence")
    throw new OrmError(
      `Cannot automatically change, rename or remove sequence ${name2}. Its current counter is unavailable. Keep its definition unchanged.`
    );
}
function diffEntity(entity, stored) {
  const existing = stored[entity.key];
  if (!existing) {
    const oldName = entity.previousNames?.find((previous) => stored[previous]);
    if (oldName) {
      keepSequence(entity, oldName);
      const target = `${entity.kind} ${oldName} -> ${entity.name}`;
      if (removedAfterTables(entity)) {
        return {
          renamedFrom: oldName,
          change: {
            kind: "entity.modify",
            target,
            up: [entity.define()],
            down: [entity.remove()]
          },
          last: {
            kind: "entity.modify",
            target,
            up: [removeNamed(entity, oldName)],
            down: [`${stored[oldName]};`]
          }
        };
      }
      return {
        renamedFrom: oldName,
        change: {
          kind: "entity.modify",
          target,
          up: [entity.define(), removeNamed(entity, oldName)],
          down: [restoreDefinition(stored[oldName] ?? ""), entity.remove()]
        }
      };
    }
    return {
      change: {
        kind: "entity.create",
        target: `${entity.kind} ${entity.name}`,
        up: [entity.define()],
        down: [entity.kind === "sequence" ? sequenceRollback : entity.remove()]
      }
    };
  }
  if (entity.opaque) return null;
  if (same(entity.define(), existing)) return null;
  keepSequence(entity, entity.name);
  return {
    change: {
      kind: "entity.modify",
      target: `${entity.kind} ${entity.name}`,
      up: [entity.define({ overwrite: true })],
      down: [overwriteStored(existing)]
    }
  };
}
function removeUndeclaredEntities(entities, current, seen) {
  const result = { first: [], last: [] };
  for (const [kind, stored] of Object.entries(current.entities)) {
    const entity = entities.find((candidate) => candidate.kind === kind);
    if (!entity) continue;
    const when = removedAfterTables(entity) ? result.last : result.first;
    for (const [name2, existing] of Object.entries(stored)) {
      if (seen.get(kind)?.has(name2)) continue;
      keepSequence(entity, name2);
      when.push({
        kind: "entity.remove",
        target: `${kind} ${name2}`,
        up: [removeNamed(entity, name2)],
        down: [restoreDefinition(existing)]
      });
    }
  }
  return result;
}
function removeNamed(entity, name2) {
  return entity.remove(name2);
}
function defineSchemaStatements(schema, render) {
  const statements2 = [defineTable(schema, render)];
  for (const field of definableFields(schema)) {
    statements2.push(defineField(schema.tb, field, render));
  }
  for (const field of computedFields(schema, render)) {
    statements2.push(field.sql);
  }
  for (const [name2, index] of Object.entries(schema.ddl.indexes ?? {})) {
    statements2.push(defineIndex(schema.tb, { name: name2, ...index }));
  }
  for (const [name2, event] of Object.entries(schema.ddl.events ?? {})) {
    statements2.push(defineEvent(schema.tb, { name: name2, ...event }));
  }
  return statements2;
}
function definableFields(schema) {
  const declared = schema._fields;
  const computed = new Set(
    "computedFields" in schema ? schema.computedFields : []
  );
  return flattenFields(schema.fields).filter((field) => {
    if (schema instanceof EdgeSchema && (field.name === "in" || field.name === "out")) {
      return false;
    }
    if (computed.has(field.name.split(/[.[]/)[0])) return false;
    return !(field.name === "id" && !("id" in declared));
  });
}
function storedName(name2) {
  return name2.replace(/\[\*\]/g, ".*");
}
function same(a, b) {
  return canonicalise(a) === canonicalise(b);
}

// src/migrator/errors.ts
import { Data, Effect } from "effect";
var migratorOrmError = (message) => new OrmError(message);
var MigrationModifiedError = class extends Data.TaggedError(
  "MigrationModifiedError"
) {
};
var IrreversibleMigrationError = class extends Data.TaggedError(
  "IrreversibleMigrationError"
) {
};
var sendOn = (db) => (text, bindings) => bindings === void 0 ? db.query(text) : db.query(text, { bindings });
var sendThrough = (connection) => (text, bindings) => Effect.tryPromise({
  try: () => bindings === void 0 ? connection.query(text) : connection.query(text, { bindings }),
  catch: (error) => error
});
var attempt = (work) => Effect.suspend(() => {
  try {
    return Effect.succeed(work());
  } catch (error) {
    return error instanceof OrmError && error._tag === "OrmError" ? Effect.fail(error) : Effect.die(error);
  }
});
function hasVersion(connection) {
  return "version" in connection && typeof connection.version === "function";
}
var serverVersion = (connection) => Effect.suspend(() => {
  if (!hasVersion(connection)) return Effect.succeed(void 0);
  return Effect.tryPromise({
    try: () => connection.version(),
    catch: (error) => error
  }).pipe(Effect.map((v) => typeof v === "string" ? v : void 0));
});

// src/migrator/introspect.ts
import { Effect as Effect2, Predicate } from "effect";
var ENTITY_KEYS = {
  analyzer: "analyzers",
  param: "params",
  function: "functions",
  sequence: "sequences",
  access: "accesses",
  config: "configs"
};
var DB_KEYS = [
  "tables",
  ...Object.values(ENTITY_KEYS)
];
var TABLE_KEYS = [
  "fields",
  "indexes",
  "events"
];
var MIGRATIONS_TABLE = "_migrations";
function introspect(surreal) {
  return Effect2.runPromise(introspectWith(sendThrough(surreal)));
}
var introspectWith = (send) => Effect2.gen(function* () {
  const [dbAnswer] = yield* send("INFO FOR DB;");
  const dbInfo = yield* definitions(dbAnswer, "INFO FOR DB", DB_KEYS);
  const tableNames = Object.keys(dbInfo?.tables ?? {}).filter(
    (name2) => name2 !== MIGRATIONS_TABLE
  );
  const tables = {};
  for (const name2 of tableNames) {
    const [tableAnswer] = yield* send(`INFO FOR TABLE ${name2};`);
    const info = yield* definitions(
      tableAnswer,
      `INFO FOR TABLE ${name2}`,
      TABLE_KEYS
    );
    tables[name2] = {
      ...generationOf(tableAnswer),
      name: name2,
      definition: dbInfo?.tables?.[name2] ?? "",
      fields: info?.fields ?? {},
      indexes: info?.indexes ?? {},
      events: info?.events ?? {}
    };
  }
  const entities = {};
  for (const [kind, key] of Object.entries(ENTITY_KEYS)) {
    entities[kind] = dbInfo?.[key] ?? {};
  }
  return { tables, entities };
});
var definitions = (answer, statement, keys) => Effect2.gen(function* () {
  if (answer === void 0 || answer === null) return {};
  if (typeof answer !== "object" || Array.isArray(answer)) {
    return yield* Effect2.fail(
      migratorOrmError(`${statement} did not answer an object`)
    );
  }
  const read = {};
  for (const key of keys) {
    const value = answer[key];
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      continue;
    }
    read[key] = yield* statements(value, statement, key);
  }
  return read;
});
var statements = (value, statement, key) => {
  const entries = {};
  for (const [name2, definition] of Object.entries(value)) {
    if (typeof definition !== "string") {
      return Effect2.fail(
        migratorOrmError(
          `${statement} answered a definition of ${key}.${name2} that is not a statement`
        )
      );
    }
    entries[name2] = definition;
  }
  return Effect2.succeed(entries);
};
function generationOf(answer) {
  if (!Predicate.isObject(answer) || !Predicate.isObject(answer.migrations))
    return {};
  const generation = answer.migrations.generation;
  return typeof generation === "number" && Number.isSafeInteger(generation) && generation >= 0 ? { generation } : {};
}

// src/migrator/migrate.ts
import { Clock, Effect as Effect5, Predicate as Predicate3 } from "effect";
import { RecordId as RecordId2 } from "surrealdb";

// src/migrator/history-write.ts
import { Effect as Effect3, Predicate as Predicate2 } from "effect";
import { RecordId } from "surrealdb";
var HISTORY_MARKER = "__surqlize_head";
var marker = new RecordId(MIGRATIONS_TABLE, HISTORY_MARKER);
var begin = `BEGIN TRANSACTION;
LET $entries = (SELECT * FROM ${MIGRATIONS_TABLE} WHERE id != $marker ORDER BY ordinal DESC, appliedAt DESC);
LET $actual = (SELECT * FROM ONLY $marker);
IF array::len($entries) != $count OR $entries[0] != $head OR $actual != $metadata OR ($actual = NONE AND $entries[0].ordinal != NONE) {
 THROW "Migration history changed. Inspect the database and plan again."
};
UPSERT $marker CONTENT { revision: <string>rand::uuid(), count: $nextCount } RETURN NONE;`;
function sameStatements(value, expected) {
  return Array.isArray(value) && value.length === expected.length && value.every((statement, i) => statement === expected[i]);
}
function acknowledged(value, expected) {
  return Predicate2.isObject(value) && value.id instanceof RecordId && value.id.table.name === MIGRATIONS_TABLE && value.id.id !== HISTORY_MARKER && value.appliedAt === expected.appliedAt && value.checksum === expected.checksum && value.ordinal === expected.ordinal && value.historyChecksum === expected.historyChecksum && sameStatements(value.up, expected.up) && sameStatements(value.down, expected.down);
}
function write(send, snapshot, statements2, next, empty2) {
  const { head, count, revision } = snapshot;
  const action = next ? `CREATE ONLY ${MIGRATIONS_TABLE} CONTENT $migration;` : "DELETE ONLY $target RETURN BEFORE;";
  const guards = empty2.map(
    (_, i) => `IF array::len((SELECT VALUE id FROM $empty${i} LIMIT 1)) > 0 { THROW "Stage the analyzer and full-text index separately. The table is no longer empty." };`
  );
  const text = [
    begin,
    ...guards,
    ...statements2,
    action,
    "COMMIT TRANSACTION;"
  ].join("\n");
  return Effect3.gen(function* () {
    const answers = yield* send(text, {
      ...Object.fromEntries(empty2.map((table, i) => [`empty${i}`, table])),
      marker,
      count,
      metadata: revision === null ? void 0 : { id: marker, count, revision },
      head: head ?? void 0,
      nextCount: count + (next ? 1 : -1),
      ...next ? { migration: next } : { target: head?.id }
    });
    const row = answers.at(-2);
    const expected = next ?? head;
    if (!expected || answers.at(-1) !== void 0 || !acknowledged(row, expected) || !next && !row.id.equals(head?.id)) {
      return yield* Effect3.fail(
        migratorOrmError(
          "Missing or mismatched migration acknowledgement. Inspect the history before retrying."
        )
      );
    }
    return row;
  });
}
var applyHistory = (send, snapshot, next, statements2, empty2 = []) => write(send, snapshot, statements2, next, empty2);
var undoHistory = (send, snapshot, empty2 = []) => write(send, snapshot, snapshot.head.down, null, empty2);

// src/migrator/search.ts
import { Effect as Effect4 } from "effect";
import { Table } from "surrealdb";
var stage = () => migratorOrmError(
  "Stage the analyzer and full-text index separately. Create a new analyzer, switch the index, verify search and only then retire the old analyzer."
);
function words(statement) {
  const tokens = statement.match(/`(?:[^`\\]|\\.)*`|⟨(?:[^⟩\\]|\\.)*⟩|[^\s;]+/gu) ?? [];
  const end = tokens.indexOf("COMMENT");
  return end < 0 ? tokens : tokens.slice(0, end);
}
function name(token) {
  if (!token) return void 0;
  if (token.startsWith("`") || token.startsWith("\u27E8"))
    return token.slice(1, -1).replace(/\\(.)/gu, "$1");
  return token;
}
function analyzer(statement) {
  if (!statement.startsWith("DEFINE ANALYZER ")) return void 0;
  const tokens = words(statement);
  return name(tokens[tokens[2] === "OVERWRITE" ? 3 : 2]);
}
function dependency(statement) {
  if (!statement.startsWith("DEFINE INDEX ")) return void 0;
  const tokens = words(statement);
  const on = tokens.indexOf("ON");
  const clause = tokens.indexOf("ANALYZER", on + 1);
  if (on < 0 || clause < 0) return void 0;
  const table = name(
    tokens[on + 1] === "TABLE" ? tokens[on + 2] : tokens[on + 1]
  );
  const using = name(tokens[clause + 1]);
  return table && using ? { table, using, overwrite: tokens[2] === "OVERWRITE" } : void 0;
}
function changes(statements2) {
  const names = new Set(
    statements2.map(analyzer).filter((value) => value !== void 0)
  );
  const tables = /* @__PURE__ */ new Set();
  const overwrites = /* @__PURE__ */ new Set();
  for (const statement of statements2) {
    const index = dependency(statement);
    if (index?.overwrite) overwrites.add(index.table);
    if (index && names.has(index.using)) tables.add(index.table);
  }
  return { names, tables, overwrites };
}
function inUse(schema, names) {
  const tables = /* @__PURE__ */ new Set();
  for (const table of Object.values(schema.tables)) {
    for (const statement of Object.values(table.indexes)) {
      const index = dependency(statement);
      if (index && names.has(index.using)) tables.add(table.name);
    }
  }
  return tables;
}
function targets(schema, up, down, release) {
  const tables = inUse(schema, up.names);
  const supports = (floor) => verifiedServer(release, floor);
  if (!supports("4.0.0")) {
    for (const table of [...up.tables, ...down.tables]) tables.add(table);
  }
  if (!supports("3.1.6")) {
    for (const table of [...up.overwrites, ...down.overwrites])
      tables.add(table);
  }
  return [...tables].filter((table) => Object.hasOwn(schema.tables, table));
}
var checkSearch = (send, forward, inverse, version, current) => Effect4.gen(function* () {
  const up = changes(forward);
  const down = changes(inverse);
  if (!up.names.size && !down.names.size && !up.overwrites.size && !down.overwrites.size)
    return [];
  const schema = current ?? (yield* introspectWith(send));
  const release = version && (yield* version);
  const empty2 = targets(schema, up, down, release).map(
    (name2) => new Table(name2)
  );
  for (const target of empty2) {
    const [rows] = yield* send("SELECT VALUE id FROM $target LIMIT 1;", {
      target
    });
    if (!Array.isArray(rows) || rows.length)
      return yield* Effect4.fail(stage());
  }
  return empty2;
});

// src/migrator/migrate.ts
function plan(surreal, schemas, options = {}) {
  return Effect5.runPromise(planWith(sendThrough(surreal), schemas, options));
}
function migrate(surreal, schemas, options, ...[expected]) {
  return Effect5.runPromise(
    migrateWith(
      sendThrough(surreal),
      schemas,
      options,
      expected,
      serverVersion(surreal)
    )
  );
}
function rollback(surreal, expected) {
  return Effect5.runPromise(
    rollbackWith(sendThrough(surreal), expected, serverVersion(surreal))
  );
}
function applied(surreal) {
  return Effect5.runPromise(appliedWith(sendThrough(surreal)));
}
var planWith = (send, schemas, options = {}) => Effect5.gen(function* () {
  yield* attempt(() => requireLocalDefinitions(schemas));
  const { snapshot } = yield* historyWith(send);
  const current = yield* introspectWith(send);
  return yield* planAgainst(current, schemas, options, snapshot);
});
var planAgainst = (current, schemas, options, snapshot) => Effect5.map(
  attempt(() => {
    const result = diff(schemas, current, options);
    const op = options.existingRows;
    if (op) requirePriorStep(current.tables[op.table], op, snapshot.head?.up);
    return result;
  }),
  (result) => ({
    ...result,
    hasChanges: result.up.length > 0,
    history: {
      revision: snapshot.revision,
      count: snapshot.count,
      headId: snapshot.head === null ? null : String(snapshot.head.id)
    }
  })
);
var changed = () => migratorOrmError(
  "Migration preview changed. Inspect the database and plan again."
);
function matchesPlan(pending, expected) {
  return pending.history.revision === expected.history?.revision && pending.history.count === expected.history.count && pending.history.headId === expected.history.headId && JSON.stringify([pending.up, pending.down]) === JSON.stringify([expected.up, expected.down]);
}
function matchesEntry(actual, expected) {
  const fields = (entry) => [
    String(entry.id),
    entry.appliedAt,
    entry.up,
    entry.down,
    entry.checksum,
    entry.ordinal,
    entry.historyChecksum
  ];
  return JSON.stringify(fields(actual)) === JSON.stringify(fields(expected));
}
var reviewedExistingRows = (expected, version) => Effect5.gen(function* () {
  const release = version ? yield* version : void 0;
  if (!expected || !verifiedServer(release, "4.0.0") || !/^(?:surrealdb-)?4\./.test(release ?? ""))
    return yield* Effect5.fail(
      migratorOrmError(
        "Existing rows require a reviewed preview and a 4.x server"
      )
    );
});
var migrateWith = (send, schemas, options = {}, expected, version) => Effect5.gen(function* () {
  yield* attempt(() => requireLocalDefinitions(schemas));
  const { snapshot, entries } = yield* historyWith(send);
  if (!entries.every(validForwardChecksum))
    return yield* Effect5.fail(
      migratorOrmError(
        "Migration history has been modified since it was applied. Reconcile it before continuing."
      )
    );
  const current = yield* introspectWith(send);
  const pending = yield* planAgainst(current, schemas, options, snapshot);
  if (expected && !matchesPlan(pending, expected))
    return yield* Effect5.fail(changed());
  if (!pending.hasChanges) return null;
  if (options.existingRows) yield* reviewedExistingRows(expected, version);
  const empty2 = yield* checkSearch(
    send,
    pending.up,
    pending.down,
    version,
    current
  );
  if (snapshot.revision === null && snapshot.count === 0)
    yield* ensureMigrationsTable(send);
  const ordinal = (snapshot.head?.ordinal ?? 0) + 1;
  if (!Number.isSafeInteger(ordinal))
    return yield* Effect5.fail(invalidOrder());
  const now = yield* Clock.currentTimeMillis;
  const entry = {
    ordinal,
    appliedAt: new Date(now).toISOString(),
    up: pending.display,
    down: pending.down,
    checksum: checksum(pending.display)
  };
  return yield* applyHistory(
    send,
    snapshot,
    { ...entry, historyChecksum: historyChecksum(entry) },
    pending.up,
    empty2
  );
});
var checkOrder = (history) => history.length > 1 && history.at(-1)?.ordinal === void 0 ? Effect5.fail(invalidOrder()) : Effect5.void;
var rollbackWith = (send, expected, version) => Effect5.gen(function* () {
  const { entries, snapshot } = yield* historyWith(send);
  const last = snapshot.head;
  if (expected && (!last || !matchesEntry(last, expected)))
    return yield* Effect5.fail(changed());
  if (!last) return null;
  yield* checkOrder(entries);
  yield* rollbackable(last);
  const empty2 = yield* checkSearch(send, last.down, [], version);
  return yield* undoHistory(send, { ...snapshot, head: last }, empty2);
});
var appliedWith = (send) => Effect5.map(historyWith(send), ({ entries }) => entries);
var historyWith = (send) => Effect5.gen(function* () {
  const [rows] = yield* send(
    `SELECT * FROM ${MIGRATIONS_TABLE} ORDER BY ordinal ASC, appliedAt ASC;`
  ).pipe(
    Effect5.catchTag(
      "SurrealNotFoundError",
      (error) => error.details?.kind === "Table" && error.details.details.name === MIGRATIONS_TABLE ? Effect5.succeed([[]]) : Effect5.fail(error)
    )
  );
  return yield* appliedMigrations(rows ?? []);
});
function checksum(statements2) {
  const input = statements2.join("\n");
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
var ensureMigrationsTable = (send) => send(`DEFINE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} SCHEMALESS;`);
function historyChecksum(entry) {
  return checksum([
    JSON.stringify([entry.ordinal, entry.appliedAt, entry.up, entry.down])
  ]);
}
var rollbackable = (migration) => Effect5.suspend(() => {
  const refused = refusal(migration);
  return refused === void 0 ? Effect5.void : Effect5.fail(refused);
});
function refusal(migration) {
  const actual = checksum(migration.up);
  if (actual !== migration.checksum) {
    return new MigrationModifiedError({
      message: `Migration ${migration.id} has been modified since it was applied (expected checksum ${migration.checksum}, got ${actual}). Rolling it back would not undo what actually ran.`,
      migration,
      actual
    });
  }
  if (migration.down.some(
    (line) => line === sequenceRollback || /^\s*(?:DEFINE|REMOVE)\s+SEQUENCE\b/i.test(line)
  ))
    return migratorOrmError(
      "Cannot roll back a sequence. Its current counter is unavailable. Recover from a verified backup."
    );
  const hidden = unrestorableAccess(migration.down);
  if (hidden === void 0) return void 0;
  return new IrreversibleMigrationError({
    message: `Migration ${migration.id} cannot be rolled back: it would restore the access method ${hidden}, and its keys cannot be read from the database. Restoring it from what the database reports would set its key to the text [REDACTED], which anyone can sign a token with. Recreate it by hand with a key of your own, then delete this migration from ${MIGRATIONS_TABLE}.`,
    migration,
    access: hidden
  });
}
var isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
var invalidOrder = () => migratorOrmError(
  `Cannot determine migration order. Inspect ${MIGRATIONS_TABLE} and reconcile the history with a verified backup before rollback.`
);
function markerId(id) {
  return id instanceof RecordId2 ? id.table.name === MIGRATIONS_TABLE && id.id === HISTORY_MARKER : id === `${MIGRATIONS_TABLE}:${HISTORY_MARKER}`;
}
function historyRevision(row, count, revision) {
  if (revision !== null || Object.keys(row).length !== 3 || typeof row.revision !== "string" || row.revision.length === 0 || row.count !== count)
    return Effect5.fail(invalidOrder());
  return Effect5.succeed(row.revision);
}
function follows(previous, entry) {
  if (entry.ordinal !== void 0)
    return entry.ordinal === (previous?.ordinal ?? 0) + 1;
  return previous === void 0 || previous.ordinal === void 0 && previous.appliedAt < entry.appliedAt;
}
var appliedMigrations = (rows) => Effect5.gen(function* () {
  if (!Array.isArray(rows))
    return yield* Effect5.fail(
      migratorOrmError(
        `Expected the rows of ${MIGRATIONS_TABLE}, got ${typeof rows}`
      )
    );
  const entries = [];
  let revision = null;
  for (const [index, row] of rows.entries()) {
    if (Predicate3.isObject(row) && markerId(row.id)) {
      revision = yield* historyRevision(row, rows.length - 1, revision);
      continue;
    }
    const item = yield* migrationRow(row, index);
    if (!follows(entries.at(-1), item))
      return yield* Effect5.fail(invalidOrder());
    entries.push(item);
  }
  const head = entries.at(-1) ?? null;
  if (revision === null && head?.ordinal !== void 0)
    return yield* Effect5.fail(invalidOrder());
  return { entries, snapshot: { head, count: entries.length, revision } };
});
function validForwardChecksum(entry) {
  return checksum(entry.up) === entry.checksum;
}
function migrationRow(value, index) {
  const invalid = () => Effect5.fail(
    migratorOrmError(
      `Row ${index} of ${MIGRATIONS_TABLE} is not a recorded migration`
    )
  );
  if (!Predicate3.isObject(value)) return invalid();
  const {
    id,
    appliedAt,
    up,
    down,
    checksum: checksum2,
    ordinal,
    historyChecksum: digest
  } = value;
  if (!(id instanceof RecordId2 || typeof id === "string") || typeof appliedAt !== "string" || !isStrings(up) || !isStrings(down) || typeof checksum2 !== "string")
    return invalid();
  const entry = { id, appliedAt, up, down, checksum: checksum2 };
  if (ordinal === void 0 && digest === void 0)
    return Effect5.succeed(entry);
  if (typeof ordinal !== "number" || !Number.isSafeInteger(ordinal) || ordinal < 1 || typeof digest !== "string")
    return Effect5.fail(invalidOrder());
  const numbered = { ...entry, ordinal, historyChecksum: digest };
  if (historyChecksum(numbered) !== digest || !validForwardChecksum(numbered))
    return Effect5.fail(
      migratorOrmError(
        `Migration ${id} has been modified since it was applied. Verify the history before continuing.`
      )
    );
  return Effect5.succeed(numbered);
}

// src/migrator/effect.ts
var effect_exports = {};
__export(effect_exports, {
  applied: () => applied2,
  introspect: () => introspect2,
  migrate: () => migrate2,
  plan: () => plan2,
  rollback: () => rollback2,
  rollbackable: () => rollbackable
});
import { Surreal } from "surrealdb";
var plan2 = (schemas, options = {}) => Surreal.use((db) => planWith(sendOn(db), schemas, options));
var migrate2 = (schemas, options, ...[expected]) => Surreal.use(
  (db) => migrateWith(sendOn(db), schemas, options, expected, db.version)
);
var rollback2 = (expected) => Surreal.use((db) => rollbackWith(sendOn(db), expected, db.version));
var applied2 = () => Surreal.use((db) => appliedWith(sendOn(db)));
var introspect2 = () => Surreal.use((db) => introspectWith(sendOn(db)));

export {
  canonicalise,
  equivalent,
  diff,
  MigrationModifiedError,
  IrreversibleMigrationError,
  MIGRATIONS_TABLE,
  introspect,
  plan,
  migrate,
  rollback,
  applied,
  checkOrder,
  checksum,
  rollbackable,
  effect_exports
};
