#!/usr/bin/env node
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err2) => function __init() {
  if (err2) throw err2[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err2 = [e], e;
  }
};
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};

// src/error.ts
var OrmError, ValidationError, DuplicateSurrealError, TypeParseError;
var init_error = __esm({
  "src/error.ts"() {
    "use strict";
    OrmError = class extends Error {
      // Every subclass sets its own literal tag by a field of its own.
      _tag = "OrmError";
    };
    ValidationError = class extends OrmError {
      constructor(issues, table, subject) {
        const where = subject ?? (table === void 0 ? "data" : `data for table "${table}"`);
        const count = `${issues.length} validation error${issues.length === 1 ? "" : "s"}`;
        super(
          `Invalid ${where}: ${count}
${issues.map((i) => `  - ${i.message}`).join("\n")}`
        );
        this.issues = issues;
        this.table = table;
        this.name = "ValidationError";
      }
      issues;
      table;
      _tag = "ValidationError";
    };
    DuplicateSurrealError = class extends OrmError {
      /** Its tag, as a statement's `classify` gives it to the SDK. */
      _tag = "DuplicateSurrealError";
      constructor(options) {
        super(
          [
            "Query subjects could not be encoded: this looks like more than one copy of the `surrealdb` package is installed.",
            "The connection passed to Surqlize comes from a different `surrealdb` install than the one Surqlize imports, so the SDK's `instanceof` checks fail and subjects such as `Table` are sent as empty objects.",
            "To fix it, make sure a single copy of `surrealdb` is resolved: run `npm ls surrealdb` (or `bun pm ls --all`), dedupe or add an `overrides`/`resolutions` entry so one version is used, and avoid `file:` dependencies that bring their own `node_modules`.",
            "If the project is symlinked and TypeScript reports `Property '#private' in type 'Surreal' refers to a different member`, set `preserveSymlinks: true`."
          ].join(" "),
          options
        );
        this.name = "DuplicateSurrealError";
      }
    };
    TypeParseError = class extends Error {
      _tag = "TypeParseError";
      name;
      expected;
      found;
      constructor(name2, expected, found) {
        if (Array.isArray(expected)) {
          const expected_str = expected.length <= 1 ? expected.join("") : expected.length === 2 ? expected.join(" or ") : `${expected.slice(0, -1).join(", ")} or ${expected.slice(-1)}`;
          super(`Expected ${expected_str} but found ${found}`);
        } else {
          super(`Expected ${expected} but found ${found}`);
        }
        this.name = name2;
        this.expected = expected;
        this.found = found;
      }
    };
  }
});

// src/types/effect-schema.ts
function entry(type) {
  let found = cache.get(type);
  if (!found) {
    found = { schema: owned(type, type.buildSchema()) };
    cache.set(type, found);
  }
  return found;
}
function schemaOf(type) {
  return entry(type).schema;
}
function owned(type, schema) {
  return schema.annotate({ [OWNER]: type });
}
function guard(type, is) {
  return owned(type, import_effect.Schema.declare(is));
}
function converting(type, accepts, is, to) {
  return guard(type, (value) => accepts(value)).pipe(
    import_effect.Schema.decodeTo(guard(type, is), {
      decode: import_effect.SchemaGetter.transform(to),
      encode: import_effect.SchemaGetter.transform((value) => value)
    })
  );
}
function isOf(type, value) {
  const found = entry(type);
  found.is ??= import_effect.Schema.is(found.schema);
  return found.is(value);
}
function decode(type, value) {
  const found = entry(type);
  found.decode ??= import_effect.SchemaParser.decodeUnknownExit(
    found.schema,
    OPTIONS
  );
  const exit = found.decode(value);
  if (import_effect.Exit.isSuccess(exit)) return exit.value;
  const failure = import_effect.Cause.squash(exit.cause);
  if (!import_effect.SchemaIssue.isIssue(failure)) throw failure;
  throw parseError(type, failure);
}
function ownerOf(issue) {
  const ast = "ast" in issue ? issue.ast : void 0;
  return ast?.annotations?.[OWNER];
}
function child(type, key) {
  const inner = type.schema;
  if (type.name === "object" && inner && typeof inner === "object") {
    const field = inner[key];
    if (field) return field;
  }
  if (type.name === "array" && Array.isArray(inner)) {
    const element = inner[Number(key)];
    if (element) return element;
  }
  return type;
}
function parseError(type, issue) {
  let owner = type;
  let current = issue;
  for (; ; ) {
    owner = ownerOf(current) ?? owner;
    switch (current._tag) {
      case "Pointer":
        for (const key of current.path) owner = child(owner, key);
        current = current.issue;
        continue;
      case "Encoding":
        current = current.issue;
        continue;
      case "Composite":
        current = current.issues[0];
        continue;
      case "AnyOf": {
        if (owner.name === "option") {
          const inner = owner.schema;
          const first = current.issues[0];
          if (first) {
            owner = inner;
            current = first;
            continue;
          }
          return new TypeParseError(inner.name, inner.expected, current.input);
        }
        return new TypeParseError(owner.name, owner.expected, current.input);
      }
      case "Filter":
        return new TypeParseError(
          owner.name,
          owner.expected,
          current.input ?? current.issue.input
        );
      default:
        return new TypeParseError(owner.name, owner.expected, current.input);
    }
  }
}
var import_effect, OWNER, OPTIONS, cache;
var init_effect_schema = __esm({
  "src/types/effect-schema.ts"() {
    "use strict";
    import_effect = require("effect");
    init_error();
    OWNER = "surqlize/type";
    OPTIONS = { reportInput: true };
    cache = /* @__PURE__ */ new WeakMap();
  }
});

// src/types/classes.ts
function pathSegment(prop) {
  if (typeof prop === "string" && IDENTIFIER.test(prop)) return `.${prop}`;
  return `[${JSON.stringify(prop)}]`;
}
function fieldDefault(value, always) {
  if (typeof value === "function") return void 0;
  if (value instanceof SurqlExpression) {
    return { value: value.sql, always, expression: true };
  }
  return { value, always };
}
function patchDdl(type, patch) {
  const next = Object.assign(
    Object.create(Object.getPrototypeOf(type)),
    type
  );
  const draft = { ...type.ddl };
  patch(draft);
  next.ddl = draft;
  return next;
}
function isDateLike(value) {
  if (value instanceof Date) return true;
  return typeof value === "object" && value !== null && "toDate" in value && typeof value.toDate === "function";
}
function structOf(fields) {
  const struct = {};
  for (const [key, type] of Object.entries(fields)) {
    const schema = schemaOf(type);
    struct[key] = isOf(type, void 0) ? import_effect2.Schema.optionalKey(schema) : schema;
  }
  return import_effect2.Schema.StructWithRest(import_effect2.Schema.Struct(struct), [
    import_effect2.Schema.Record(import_effect2.Schema.String, import_effect2.Schema.Unknown)
  ]);
}
var import_effect2, import_surrealdb, IDENTIFIER, SurqlExpression, AbstractType, LiteralType, StringType, NumberType, BigIntType, BoolType, NullType, NoneType, NeverType, DateType, DurationType, PointType, UuidType, OptionType, RecordType, GraphType, ObjectType, ArrayType, UnionType, IntType, FloatType, DecimalType, BytesType, GeometryType, RangeType, AnyType, SetType;
var init_classes = __esm({
  "src/types/classes.ts"() {
    "use strict";
    import_effect2 = require("effect");
    import_surrealdb = require("surrealdb");
    init_effect_schema();
    IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
    SurqlExpression = class {
      constructor(sql) {
        this.sql = sql;
      }
      sql;
    };
    AbstractType = class {
      /** The value a read gives. */
      infer = void 0;
      /**
       * The value a write takes: `infer`, except that an array or a set may be
       * readonly, at any depth.
       */
      accept = void 0;
      /**
       * This type as an Effect Schema. Decoding a value the database returned
       * gives a `T`, converted where the type converts (a `DateTime` to a `Date`,
       * say); its type side is what a written value is checked against.
       */
      get effectSchema() {
        return schemaOf(this);
      }
      /** Whether `value` already is a value of this type: what a write is checked against. */
      validate(value) {
        return isOf(this, value);
      }
      /** The default applied on create when the field is absent. See {@link default}. */
      /**
       * Give this field a default, applied by CREATE, INSERT and RELATE when the
       * field is omitted. `.content()`, `.merge()` and INSERT also apply it when the
       * key is `undefined`; `.set()` does not, because the key was supplied. The
       * field becomes optional in create input while its output type is unchanged.
       * Accepts a static value, a function (e.g. `() => new Date()`, evaluated per
       * query), or an {@link expr} SurrealQL expression evaluated by the database.
       *
       * Returns a copy; the original type is left untouched.
       */
      default(value) {
        const copy2 = patchDdl(this, (d) => {
          d.default = fieldDefault(value, false);
          if (d.default === void 0) delete d.default;
        });
        copy2._default = value;
        return copy2;
      }
      /**
       * Schema metadata used to generate `DEFINE FIELD`. Empty unless one of the
       * modifiers below has been used, and never affects the inferred type.
       */
      ddl = {};
      /**
       * Decode `value` by this type's {@link effectSchema}, or throw if it does
       * not match this type.
       *
       * @throws {TypeParseError} Naming the innermost type that failed and the
       *   value it was given.
       */
      parse(value) {
        return decode(this, value);
      }
      get(prop) {
        return [new NoneType(), pathSegment(prop)];
      }
      // -------------------------------------------------------------------------
      // Schema modifiers
      //
      // Each returns a shallow clone carrying the updated metadata, mirroring the
      // immutability of the query builders (see `Query.derive`). Types are shared
      // freely — the same `t.string()` can be assigned to two fields — so mutating
      // in place would let one field's constraints leak into another.
      //
      // These are typed with a `this` *parameter* rather than a polymorphic `this`
      // return type. Both preserve the concrete subclass through a chain, but a
      // polymorphic `this` in the signature makes `AbstractType` non-assignable to
      // a subtype-constrained generic, which breaks `Workable<C, R>` inference
      // throughout the query builder.
      // -------------------------------------------------------------------------
      /**
       * Add an `ASSERT` condition. Call more than once to require several — they
       * are joined with `AND`.
       */
      assert(condition) {
        return patchDdl(this, (d) => {
          d.assert = [...d.assert ?? [], condition];
        });
      }
      /**
       * Set a `DEFAULT ALWAYS` value, re-applied on every update. As with
       * {@link default}, a string is data and SurrealQL is written with {@link expr}:
       * `t.date().defaultAlways(expr("time::now()"))`.
       */
      defaultAlways(value) {
        return patchDdl(this, (d) => {
          d.default = fieldDefault(value, true);
          if (d.default === void 0) delete d.default;
        });
      }
      /**
       * Set a `VALUE` expression, evaluated on write.
       *
       * Named `valueExpr` rather than `value` because {@link LiteralType} already
       * exposes a `value` accessor.
       */
      valueExpr(expression) {
        return patchDdl(this, (d) => {
          d.value = expression;
        });
      }
      /** Set a `VALUE { … }` expression, deferred until the field is read. */
      computed(expression) {
        return patchDdl(this, (d) => {
          d.computed = expression;
        });
      }
      /** Mark the field `READONLY` — it cannot be changed after creation. */
      readonly() {
        return patchDdl(this, (d) => {
          d.readonly = true;
        });
      }
      /** Mark the field `FLEXIBLE`, allowing values outside the declared type. */
      flexible() {
        return patchDdl(this, (d) => {
          d.flexible = true;
        });
      }
      /**
       * Set the field's `PERMISSIONS`: a SurrealQL clause as a string, or a rule per
       * operation (`select`, `create` and `update`; a field has no `delete`). A rule
       * is `"full"`, `"none"`, SurrealQL, or a typed condition built with `where()`.
       *
       * An operation left out takes SurrealDB's default for a field, which is
       * `FULL`.
       *
       * @example
       * ```ts
       * t.string().permissions({
       *   select: where((row, { auth }) => row.owner.eq(auth.id)),
       *   update: "none",
       * });
       * ```
       */
      permissions(rules) {
        return patchDdl(this, (d) => {
          d.permissions = rules;
        });
      }
      /** Attach a `COMMENT` to the field. */
      comment(text) {
        return patchDdl(this, (d) => {
          d.comment = text;
        });
      }
      /** Declare the field a `REFERENCE`, optionally naming the referenced table. */
      references(table) {
        return patchDdl(this, (d) => {
          d.reference = { ...d.reference, table };
        });
      }
      /** Set what happens to this field when the record it references is deleted. */
      onDelete(action) {
        return patchDdl(this, (d) => {
          d.reference = { ...d.reference, onDelete: action };
        });
      }
      /**
       * Record previous names for this field so a rename is migrated as a rename —
       * the value is carried across — rather than as a drop and a create.
       */
      was(...names2) {
        return patchDdl(this, (d) => {
          d.previousNames = [...d.previousNames ?? [], ...names2];
        });
      }
    };
    LiteralType = class extends AbstractType {
      constructor(_value) {
        super();
        this._value = _value;
      }
      _value;
      name = "literal";
      get expected() {
        return `\`${this.value}\``;
      }
      get value() {
        return this._value;
      }
      buildSchema() {
        return import_effect2.Schema.Literal(this.value);
      }
    };
    StringType = class extends AbstractType {
      name = "string";
      expected = "string";
      buildSchema() {
        return import_effect2.Schema.String;
      }
    };
    NumberType = class extends AbstractType {
      name = "number";
      expected = "number";
      buildSchema() {
        return import_effect2.Schema.Number;
      }
    };
    BigIntType = class extends AbstractType {
      name = "bigint";
      expected = "bigint";
      /**
       * A `bigint`. A safe integer the SDK decoded as a `number` (a small value,
       * such as a date near the epoch) decodes to a `bigint`, so the result always
       * has the declared type.
       */
      buildSchema() {
        return converting(
          this,
          (value) => typeof value === "bigint" || typeof value === "number" && Number.isSafeInteger(value),
          (value) => typeof value === "bigint",
          (value) => typeof value === "number" ? BigInt(value) : value
        );
      }
    };
    BoolType = class extends AbstractType {
      name = "bool";
      expected = "boolean";
      buildSchema() {
        return import_effect2.Schema.Boolean;
      }
    };
    NullType = class extends AbstractType {
      name = "null";
      expected = "null";
      buildSchema() {
        return import_effect2.Schema.Null;
      }
    };
    NoneType = class extends AbstractType {
      name = "none";
      expected = "undefined";
      buildSchema() {
        return import_effect2.Schema.Undefined;
      }
    };
    NeverType = class extends AbstractType {
      name = "never";
      expected = "never";
      buildSchema() {
        return import_effect2.Schema.Never;
      }
    };
    DateType = class extends AbstractType {
      name = "date";
      expected = "Date";
      /**
       * A `Date`, or a SurrealDB `DateTime`, which a write may carry as it is and
       * which decodes to a `Date`.
       */
      buildSchema() {
        return converting(
          this,
          isDateLike,
          isDateLike,
          (value) => value instanceof Date ? value : value.toDate()
        );
      }
    };
    DurationType = class extends AbstractType {
      name = "duration";
      expected = "Duration";
      buildSchema() {
        return import_effect2.Schema.instanceOf(import_surrealdb.Duration);
      }
    };
    PointType = class extends AbstractType {
      name = "point";
      expected = "GeometryPoint";
      buildSchema() {
        return import_effect2.Schema.instanceOf(import_surrealdb.GeometryPoint);
      }
    };
    UuidType = class extends AbstractType {
      name = "uuid";
      expected = "Uuid";
      buildSchema() {
        return import_effect2.Schema.instanceOf(import_surrealdb.Uuid);
      }
    };
    OptionType = class extends AbstractType {
      constructor(_schema) {
        super();
        this._schema = _schema;
      }
      _schema;
      name = "option";
      get expected() {
        return `Option<${this.schema.expected}>`;
      }
      get schema() {
        return this._schema;
      }
      /**
       * `undefined`, or a value of the inner type, decoded by it so its
       * conversions (e.g. dates) apply. A defined value that fails fails as the
       * inner type.
       */
      buildSchema() {
        return import_effect2.Schema.Union([import_effect2.Schema.Undefined, schemaOf(this.schema)]);
      }
    };
    RecordType = class extends AbstractType {
      constructor(_tb) {
        super();
        this._tb = _tb;
      }
      _tb;
      name = "record";
      get expected() {
        if (this._tb === void 0) return "RecordId";
        const tables2 = Array.isArray(this._tb) ? this._tb : [this._tb];
        return `RecordId<${tables2.join(" | ")}>`;
      }
      get tb() {
        return this._tb;
      }
      buildSchema() {
        const tb = this._tb;
        return guard(this, (value) => {
          if (!(value instanceof import_surrealdb.RecordId)) return false;
          if (tb === void 0) return true;
          const table = value.table.name;
          return Array.isArray(tb) ? tb.some((t) => t === table) : tb === table;
        });
      }
    };
    GraphType = class extends AbstractType {
      constructor(_tb) {
        super();
        this._tb = _tb;
      }
      _tb;
      name = "graph";
      get expected() {
        return `array<record<${String(this._tb)}>>`;
      }
      get tb() {
        return this._tb;
      }
      buildSchema() {
        const tb = this._tb;
        return import_effect2.Schema.Array(
          guard(
            this,
            (value) => value instanceof import_surrealdb.RecordId && (tb === "*" || value.table.name === tb)
          )
        );
      }
    };
    ObjectType = class extends AbstractType {
      constructor(_schema) {
        super();
        this._schema = _schema;
      }
      _schema;
      name = "object";
      get expected() {
        let str = "{";
        for (const [key, val2] of Object.entries(this.schema)) {
          str += ` ${key}: ${val2.expected},`;
        }
        return `${str} }`;
      }
      get schema() {
        return this._schema;
      }
      /**
       * A Struct of the fields, each decoded by its type. A field whose type admits
       * `undefined` may be left out. Keys outside the schema are kept as they
       * are.
       */
      buildSchema() {
        return structOf(this.schema);
      }
      get(prop) {
        if (prop in this.schema) {
          return [this.schema[prop], pathSegment(prop)];
        }
        return [new NoneType(), pathSegment(prop)];
      }
    };
    ArrayType = class extends AbstractType {
      /**
       * @param _schema - The element type, or a tuple of types
       * @param _max - The most elements the array may hold, as SurrealDB's
       *   `array<T, max>`. SurrealQL takes a maximum only — a lower bound is a
       *   parse error — so a minimum has to be an `ASSERT`.
       */
      constructor(_schema, _max) {
        super();
        this._schema = _schema;
        this._max = _max;
      }
      _schema;
      _max;
      name = "array";
      get expected() {
        let str = "[";
        if (Array.isArray(this.schema)) {
          for (const val2 of this.schema) {
            str += ` ${val2.expected},`;
          }
        } else {
          str += ` ${this.schema.expected},`;
        }
        return `${str} ]`;
      }
      get schema() {
        return this._schema;
      }
      /** The declared maximum length, if any. */
      get max() {
        return this._max;
      }
      /** Whether `length` is within the declared maximum, if there is one. */
      withinBound(length) {
        return this._max === void 0 || length <= this._max;
      }
      /**
       * An array of the element type, or a tuple of exactly the given types, with
       * no more elements than the declared maximum.
       */
      buildSchema() {
        const schema = this.schema;
        const length = Array.isArray(schema) ? schema.length : void 0;
        const fits = (value) => this.withinBound(value.length) && (length === void 0 || value.length === length);
        const elements = Array.isArray(schema) ? import_effect2.Schema.Tuple(schema.map(schemaOf)) : import_effect2.Schema.Array(schemaOf(schema));
        return guard(
          this,
          (value) => Array.isArray(value) && fits(value)
        ).pipe(
          import_effect2.Schema.decodeTo(
            owned(
              this,
              elements.check(
                import_effect2.Schema.makeFilter(fits)
              )
            )
          )
        );
      }
      get(prop) {
        const i = Number.parseInt(prop, 10);
        if (Array.isArray(this.schema)) {
          if (i in this.schema) {
            return [
              this.schema[i],
              `[${JSON.stringify(i)}]`
            ];
          }
        } else {
          return [
            new UnionType([this.schema, new NoneType()]),
            `[${JSON.stringify(i)}]`
          ];
        }
        return [new NoneType(), `[${JSON.stringify(i)}]`];
      }
    };
    UnionType = class extends AbstractType {
      constructor(_schema) {
        super();
        this._schema = _schema;
      }
      _schema;
      name = "union";
      get expected() {
        return this.schema.map((val2) => val2.expected);
      }
      get schema() {
        return this._schema;
      }
      /**
       * A value of the first member it already is a value of, decoded by that
       * member so its conversions (e.g. dates) apply. A value of none of them
       * fails as the union.
       */
      buildSchema() {
        return import_effect2.Schema.Union(
          this.schema.map(
            (member) => guard(this, (value) => member.validate(value)).pipe(
              import_effect2.Schema.decodeTo(schemaOf(member))
            )
          )
        );
      }
    };
    IntType = class extends NumberType {
      buildSchema() {
        return import_effect2.Schema.Number.check(import_effect2.Schema.isInt());
      }
    };
    FloatType = class extends NumberType {
    };
    DecimalType = class extends AbstractType {
      // Keep the number function family; see the note above.
      name = "number";
      expected = "Decimal | number";
      buildSchema() {
        return import_effect2.Schema.Union([import_effect2.Schema.instanceOf(import_surrealdb.Decimal), import_effect2.Schema.Number]);
      }
    };
    BytesType = class extends AbstractType {
      name = "bytes";
      expected = "Uint8Array";
      /** Decodes an `ArrayBuffer` to a `Uint8Array` over its bytes, without copying. */
      buildSchema() {
        return converting(
          this,
          (value) => value instanceof Uint8Array || value instanceof ArrayBuffer,
          (value) => value instanceof Uint8Array,
          (value) => value instanceof ArrayBuffer ? new Uint8Array(value) : value
        );
      }
    };
    GeometryType = class extends AbstractType {
      constructor(_kind) {
        super();
        this._kind = _kind;
      }
      _kind;
      name = "geometry";
      get expected() {
        return this._kind ? `Geometry<${this._kind}>` : "Geometry";
      }
      get kind() {
        return this._kind;
      }
      buildSchema() {
        return import_effect2.Schema.instanceOf(import_surrealdb.Geometry);
      }
    };
    RangeType = class extends AbstractType {
      name = "range";
      expected = "Range";
      buildSchema() {
        return import_effect2.Schema.instanceOf(import_surrealdb.Range);
      }
    };
    AnyType = class extends AbstractType {
      name = "any";
      expected = "any";
      buildSchema() {
        return import_effect2.Schema.Unknown;
      }
    };
    SetType = class extends AbstractType {
      /**
       * @param _schema - The element type
       * @param _max - The most members the set may hold, as `set<T, max>`
       */
      constructor(_schema, _max) {
        super();
        this._schema = _schema;
        this._max = _max;
      }
      _schema;
      _max;
      name = "set";
      get expected() {
        return `Set<${this._schema.expected}>`;
      }
      get schema() {
        return this._schema;
      }
      /** The declared maximum size, if any. */
      get max() {
        return this._max;
      }
      /**
       * A `Set` of the element type, of no more members than the declared
       * maximum. Decoding gives a new `Set` of the decoded members.
       */
      buildSchema() {
        const max = this._max;
        const fits = (value) => max === void 0 || value.size <= max;
        return guard(
          this,
          (value) => value instanceof Set && fits(value)
        ).pipe(
          import_effect2.Schema.decodeTo(
            owned(
              this,
              import_effect2.Schema.ReadonlySet(schemaOf(this._schema)).check(import_effect2.Schema.makeFilter(fits))
            )
          )
        );
      }
    };
  }
});

// src/standard-schema.ts
function pathOf(path) {
  if (path === "(root)" || path === "") return [];
  const segments = [];
  for (const [, key, index, quoted] of path.matchAll(SEGMENT)) {
    if (key !== void 0) segments.push(key);
    else if (index !== void 0) segments.push(Number(index));
    else if (quoted !== void 0) segments.push(JSON.parse(quoted));
  }
  return segments;
}
function installStandardSchema() {
  if (Object.hasOwn(AbstractType.prototype, "~standard")) return;
  Object.defineProperty(AbstractType.prototype, "~standard", {
    configurable: true,
    get() {
      return {
        version: 1,
        vendor: "surqlize",
        validate: (value) => {
          const issues = checkValue(this, value);
          return issues.length === 0 ? { value } : { issues: issues.map(toStandard) };
        }
      };
    }
  });
}
var SEGMENT, toStandard;
var init_standard_schema = __esm({
  "src/standard-schema.ts"() {
    "use strict";
    init_classes();
    init_validation();
    SEGMENT = /([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]/g;
    toStandard = (issue) => ({
      // The message of an issue starts with its path, which a Standard Schema
      // issue carries separately.
      message: issue.message.slice(issue.path.length + 2),
      path: pathOf(issue.path)
    });
  }
});

// src/types/t.ts
var t_exports = {};
__export(t_exports, {
  _null: () => _null,
  any: () => any,
  array: () => array,
  bigint: () => bigint,
  bool: () => bool,
  bytes: () => bytes,
  date: () => date,
  decimal: () => decimal,
  duration: () => duration,
  float: () => float,
  geometry: () => geometry,
  int: () => int,
  literal: () => literal,
  never: () => never,
  none: () => none,
  null: () => _null,
  number: () => number,
  object: () => object,
  option: () => option,
  point: () => point,
  range: () => range,
  record: () => record,
  set: () => set,
  string: () => string,
  union: () => union,
  uuid: () => uuid
});
function string() {
  return new StringType();
}
function number() {
  return new NumberType();
}
function int() {
  return new IntType();
}
function float() {
  return new FloatType();
}
function decimal() {
  return new DecimalType();
}
function duration() {
  return new DurationType();
}
function bytes() {
  return new BytesType();
}
function any() {
  return new AnyType();
}
function geometry(kind) {
  return new GeometryType(kind);
}
function range() {
  return new RangeType();
}
function set(schema, max) {
  return new SetType(schema, max);
}
function bool() {
  return new BoolType();
}
function _null() {
  return new NullType();
}
function none() {
  return new NoneType();
}
function never() {
  return new NeverType();
}
function date() {
  return new DateType();
}
function bigint() {
  return new BigIntType();
}
function point() {
  return new PointType();
}
function uuid() {
  return new UuidType();
}
function option(schema) {
  return new OptionType(schema);
}
function object(schema) {
  return new ObjectType(schema);
}
function array(schema, max) {
  return new ArrayType(schema, max);
}
function union(schema) {
  return new UnionType(schema);
}
function literal(value) {
  return new LiteralType(value);
}
function record(table) {
  return new RecordType(table);
}
var init_t = __esm({
  "src/types/t.ts"() {
    "use strict";
    init_standard_schema();
    init_classes();
    installStandardSchema();
  }
});

// src/types/index.ts
var init_types = __esm({
  "src/types/index.ts"() {
    "use strict";
    init_classes();
    init_t();
  }
});

// src/query/subject.ts
function resolveSubjectSchema(orm, tb) {
  const tables2 = orm.tables;
  if (typeof tb === "string") return tables2[tb].schema;
  return mergeSchemas(tb.map((name2) => tables2[name2].schema));
}
function mergeSchemas(members) {
  const occurrences = /* @__PURE__ */ new Map();
  for (const member of members) {
    for (const [key, type] of Object.entries(member.schema)) {
      const list = occurrences.get(key);
      if (list) list.push(type);
      else occurrences.set(key, [type]);
    }
  }
  const fields = {};
  for (const [key, types] of occurrences) {
    const distinct = dedupeByExpected(types);
    let type = distinct.length === 1 ? distinct[0] : new UnionType(distinct);
    if (types.length < members.length) type = new OptionType(type);
    fields[key] = type;
  }
  return new ObjectType(fields);
}
function dedupeByExpected(types) {
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const type of types) {
    const key = JSON.stringify(type.expected);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(type);
  }
  return result;
}
var init_subject = __esm({
  "src/query/subject.ts"() {
    "use strict";
    init_types();
  }
});

// src/utils/workable.ts
function intoWorkable(ctx, type, value) {
  if (isWorkable(value)) {
    return value;
  }
  return {
    [__ctx]: ctx,
    [__display](ctx2) {
      return ctx2.var(value);
    },
    [__type]: type
  };
}
function optional(type) {
  return type instanceof OptionType ? type : new OptionType(type);
}
function linkedSchema(orm, tb) {
  const names2 = typeof tb === "string" ? [tb] : Array.isArray(tb) ? tb : [];
  const schemas = [];
  for (const name2 of names2) {
    const schema = orm.tables[name2]?.schema;
    if (schema) schemas.push(schema);
  }
  if (schemas.length === 0) return void 0;
  return schemas.length === 1 ? schemas[0] : mergeSchemas(schemas);
}
function resolveAccessType(orm, type) {
  if (type instanceof OptionType) {
    const inner = resolveAccessType(orm, type.schema);
    return { target: inner.target, rewrap: (f) => optional(inner.rewrap(f)) };
  }
  if (type instanceof GraphType && type.tb !== "*") {
    const schema = orm.tables[type.tb]?.schema;
    if (schema) return { target: schema, rewrap: (f) => new ArrayType(f) };
  }
  if (type instanceof RecordType) {
    const schema = linkedSchema(orm, type.tb);
    if (schema) return { target: schema, rewrap: (f) => f };
  }
  if (type instanceof UnionType) {
    const schemas = type.schema.filter(
      (member) => member instanceof ObjectType
    );
    if (schemas.length === type.schema.length && schemas.length > 0) {
      return { target: mergeSchemas(schemas), rewrap: (f) => f };
    }
  }
  return { target: type, rewrap: (f) => f };
}
function workableGet(workable, key) {
  const { target, rewrap } = resolveAccessType(
    workable[__ctx].orm,
    workable[__type]
  );
  const [fieldType, path] = target.get(key);
  const type = rewrap(fieldType);
  return {
    [__ctx]: workable[__ctx],
    [__display](ctx) {
      const parent = workable[__display](ctx);
      if (parent === "" && typeof key === "string") {
        return (0, import_surrealdb2.escapeIdent)(key);
      }
      return `${parent}${path}`;
    },
    [__type]: type,
    [__path]: true
  };
}
function sanitizeWorkable(workable) {
  const display = workable[__display].bind(workable);
  return {
    [__ctx]: workable[__ctx],
    [__display]: display,
    [__type]: workable[__type]
  };
}
function isFieldPath(workable) {
  return workable[__path] === true;
}
function isWorkable(value) {
  return (typeof value === "object" || typeof value === "function") && value !== null && value[__ctx] !== void 0;
}
var import_surrealdb2, __display, __type, __ctx, __fields, __path;
var init_workable = __esm({
  "src/utils/workable.ts"() {
    "use strict";
    import_surrealdb2 = require("surrealdb");
    init_subject();
    init_types();
    __display = /* @__PURE__ */ Symbol("display");
    __type = /* @__PURE__ */ Symbol("type");
    __ctx = /* @__PURE__ */ Symbol("ctx");
    __fields = /* @__PURE__ */ Symbol("fields");
    __path = /* @__PURE__ */ Symbol("path");
  }
});

// src/validation.ts
function join(path, key) {
  if (typeof key === "number") return `${path}[${key}]`;
  if (!IDENT.test(key)) return `${path}[${JSON.stringify(key)}]`;
  return path === "" ? key : `${path}.${key}`;
}
function describe(value) {
  if (value === void 0) return "undefined";
  if (value === null) return "null";
  if (typeof value === "string")
    return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}\u2026` : value);
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return `array of ${value.length}`;
  if (value instanceof Set) return `set of ${value.size}`;
  const name2 = value.constructor?.name;
  return name2 && name2 !== "Object" ? name2 : "object";
}
function expectedOf(type) {
  if (type instanceof ObjectType) return "object";
  if (type instanceof ArrayType) {
    const schema = type.schema;
    return Array.isArray(schema) ? `tuple of ${schema.length}` : `array of ${expectedOf(schema)}`;
  }
  if (type instanceof SetType)
    return `set of ${expectedOf(type.schema)}`;
  if (type instanceof OptionType)
    return `${expectedOf(type.schema)} or undefined`;
  if (type instanceof UnionType)
    return type.schema.map(expectedOf).join(" or ");
  const { expected } = type;
  return Array.isArray(expected) ? expected.join(" or ") : expected;
}
function report(issues, path, expected, received) {
  const where = path === "" ? "(root)" : path;
  issues.push({
    path: where,
    expected,
    received,
    message: `${where}: expected ${expected}, received ${describe(received)}`
  });
}
function mayBeMissing(field, key, options) {
  if (options?.mode === "update") return true;
  if (options?.mode === "create" && options.implicit?.includes(key))
    return true;
  return hasDefault(field) && (options?.fills ?? true);
}
function collectObject(type, value, path, issues, options) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    report(issues, path, "object", value);
    return;
  }
  const record2 = value;
  const schema = type.schema;
  for (const key in schema) {
    const field = schema[key];
    const given = record2[key];
    if (options?.computed?.includes(key)) {
      if (given !== void 0)
        report(issues, join(path, key), READ_ONLY, given);
    } else if (given !== void 0 || !mayBeMissing(field, key, options)) {
      collect(field, given, join(path, key), issues);
    }
  }
}
function collectArray(type, value, path, issues) {
  const schema = type.schema;
  if (!Array.isArray(value)) {
    report(issues, path, expectedOf(type), value);
  } else if (!Array.isArray(schema)) {
    value.forEach((item, i) => {
      collect(schema, item, join(path, i), issues);
    });
  } else if (schema.length !== value.length) {
    report(issues, path, expectedOf(type), value);
  } else {
    schema.forEach((member, i) => {
      collect(member, value[i], join(path, i), issues);
    });
  }
}
function collectSet(type, value, path, issues) {
  if (!(value instanceof Set)) {
    report(issues, path, expectedOf(type), value);
    return;
  }
  let i = 0;
  for (const member of value) {
    collect(type.schema, member, join(path, i++), issues);
  }
  if (type.max !== void 0 && value.size > type.max) {
    report(issues, path, `at most ${type.max} members`, value);
  }
}
function collect(type, value, path, issues, options) {
  if (isDeferred(value)) return;
  if (type instanceof OptionType) {
    if (value !== void 0) collect(type.schema, value, path, issues);
  } else if (type instanceof ObjectType) {
    collectObject(type, value, path, issues, options);
  } else if (type instanceof ArrayType) {
    collectArray(type, value, path, issues);
  } else if (type instanceof SetType) {
    collectSet(type, value, path, issues);
  } else if (!type.validate(value)) {
    report(issues, path, expectedOf(type), value);
  }
}
function checkRecord(schema, data, options, prefix = "") {
  const issues = [];
  collect(schema, data, prefix, issues, options);
  return issues;
}
function checkArgs(params, args) {
  const issues = [];
  if (args.length > params.length) {
    report(
      issues,
      "",
      `at most ${params.length} argument${params.length === 1 ? "" : "s"}`,
      `${args.length} arguments`
    );
  }
  params.forEach((param, i) => {
    collect(param, args[i], `[${i}]`, issues);
  });
  return issues;
}
function checkValue(type, value) {
  const issues = [];
  collect(type, value, "", issues);
  return issues;
}
function resolve(schema, path) {
  let type = schema;
  for (const segment of path.split(".")) {
    while (type instanceof OptionType) type = type.schema;
    if (!(type instanceof ObjectType)) return void 0;
    const next = type.schema[segment];
    if (next === void 0) return void 0;
    type = next;
  }
  return type;
}
function collectOperand(type, operand, path, issues) {
  if (isDeferred(operand)) return;
  let base = type;
  while (base instanceof OptionType) base = base.schema;
  if (base instanceof ArrayType && !Array.isArray(base.schema)) {
    const member = base.schema;
    collect(Array.isArray(operand) ? base : member, operand, path, issues);
  } else if (base instanceof SetType) {
    const member = base.schema;
    collect(operand instanceof Set ? base : member, operand, path, issues);
  } else if (base.name === "number") {
    collect(base, operand, path, issues);
  }
}
function checkSet(schema, data, computed = []) {
  const issues = [];
  for (const [key, raw] of Object.entries(data)) {
    const type = resolve(schema, key);
    if (computed.includes(key.split(".")[0])) {
      if (raw !== void 0) report(issues, key, READ_ONLY, raw);
    } else if (!type || isDeferred(raw)) {
    } else if (isOperator(raw)) {
      collectOperand(type, raw["+="] ?? raw["-="], key, issues);
    } else if (raw !== void 0 || !hasDefault(type)) {
      collect(type, raw, key, issues);
    }
  }
  return issues;
}
function checkRequired(schema, written, options) {
  const issues = [];
  const fields = schema.schema;
  for (const key in fields) {
    const field = fields[key];
    if (written.has(key) || options.implicit?.includes(key) || options.computed?.includes(key) || options.fills && hasDefault(field) || field.validate(void 0))
      continue;
    issues.push({
      path: key,
      expected: expectedOf(field),
      received: void 0,
      message: `${key}: required field is not set`
    });
  }
  return issues;
}
function throwIfInvalid(issues, table, subject) {
  if (issues.length > 0) throw new ValidationError(issues, table, subject);
}
function safeParseWith(schema, data, mode, table, implicit, computed) {
  const issues = checkRecord(schema, data, {
    mode,
    implicit,
    computed: mode === "row" ? [] : computed
  });
  return issues.length === 0 ? { success: true, data } : { success: false, error: new ValidationError(issues, table) };
}
var IDENT, READ_ONLY, isDeferred, hasDefault, isOperator;
var init_validation = __esm({
  "src/validation.ts"() {
    "use strict";
    init_error();
    init_types();
    init_workable();
    IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
    READ_ONLY = "undefined (computed fields are read-only)";
    isDeferred = (value) => value instanceof SurqlExpression || isWorkable(value);
    hasDefault = (type) => type._default !== void 0;
    isOperator = (value) => typeof value === "object" && value !== null && ("+=" in value || "-=" in value);
  }
});

// src/store/create.ts
var storeCreate, storeWrites;
var init_create = __esm({
  "src/store/create.ts"() {
    "use strict";
    storeCreate = /* @__PURE__ */ Symbol("storeCreate");
    storeWrites = /* @__PURE__ */ new WeakSet();
  }
});

// src/utils/model.ts
function registerModelClass(cls) {
  modelClasses.add(cls);
}
function toPlainModel(value) {
  return toPlainValue(value, /* @__PURE__ */ new WeakMap());
}
function toPlainValue(value, seen) {
  if (typeof value !== "object" || value === null) return value;
  const existing = seen.get(value);
  if (existing !== void 0) return existing;
  if (Array.isArray(value)) {
    const result = [];
    seen.set(value, result);
    for (const item of value) result.push(toPlainValue(item, seen));
    return result;
  }
  if (value instanceof Set) {
    const result = /* @__PURE__ */ new Set();
    seen.set(value, result);
    for (const item of value) result.add(toPlainValue(item, seen));
    return result;
  }
  const isModel = modelClasses.has(value.constructor);
  const prototype = Object.getPrototypeOf(value);
  if (!isModel && prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  return toPlainObject(value, isModel, seen);
}
function toPlainObject(value, isModel, seen) {
  const result = {};
  seen.set(value, result);
  for (const [key, field] of Object.entries(value)) {
    if (isModel && (key === "$orm" || key === "select" || key === "update" || key === "delete" || typeof field === "function"))
      continue;
    result[key] = toPlainValue(field, seen);
  }
  return result;
}
var modelClasses;
var init_model = __esm({
  "src/utils/model.ts"() {
    "use strict";
    modelClasses = /* @__PURE__ */ new WeakSet();
  }
});

// src/utils/display.ts
function createVariableStore() {
  const variables = {};
  let count = 0;
  const v = (value) => {
    let name2 = `_v${count++}`;
    while (name2 in variables) name2 = `_v${count++}`;
    variables[name2] = toPlainModel(value);
    return `$${name2}`;
  };
  return [variables, v];
}
function displayContext(upstream) {
  const [variables, v] = upstream?.var && upstream.variables ? [upstream.variables, upstream.var] : createVariableStore();
  return {
    var: v,
    variables,
    contextId: upstream?.contextId ?? /* @__PURE__ */ Symbol(),
    bareRowsOf: upstream?.bareRowsOf
  };
}
var import_surrealdb3, inlineValue;
var init_display = __esm({
  "src/utils/display.ts"() {
    "use strict";
    import_surrealdb3 = require("surrealdb");
    init_model();
    inlineValue = (value) => typeof value === "string" ? JSON.stringify(value) : (0, import_surrealdb3.toSurqlString)(value);
  }
});

// src/query/request.ts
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
function retryOptions(value) {
  if (value === void 0 || value === false) return void 0;
  if (value === true) return RETRY_DEFAULTS;
  return { ...RETRY_DEFAULTS, ...value };
}
function timedOut(call, failure) {
  const limit = call.requestTimeout;
  if (!(failure instanceof import_surrealdb4.SurrealTimeoutError) || limit === void 0 || limit === "none")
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
function diagnoseSdkError(_connection, error) {
  return duplicateInstall(error) ?? error;
}
function duplicateInstall(error) {
  if (error instanceof Error && EMPTY_SUBJECT.test(error.message) && !isServerFailure(error)) {
    return new DuplicateSurrealError({ cause: error });
  }
  return void 0;
}
var import_surrealdb4, RETRY_DEFAULTS, SERVER_FAILURES, isServerFailure, EMPTY_SUBJECT;
var init_request = __esm({
  "src/query/request.ts"() {
    "use strict";
    import_surrealdb4 = require("surrealdb");
    init_error();
    RETRY_DEFAULTS = {
      attempts: 5,
      retryDelay: 100,
      retryDelayMultiplier: 2,
      retryDelayMax: 2e3,
      retryable: import_surrealdb4.isTransactionConflict
    };
    SERVER_FAILURES = [
      import_surrealdb4.SurrealValidationError,
      import_surrealdb4.SurrealConfigurationError,
      import_surrealdb4.SurrealThrownError,
      import_surrealdb4.SurrealQueryError,
      import_surrealdb4.SurrealSerializationError,
      import_surrealdb4.SurrealNotAllowedError,
      import_surrealdb4.SurrealNotFoundError,
      import_surrealdb4.SurrealAlreadyExistsError,
      import_surrealdb4.SurrealServerConnectionError,
      import_surrealdb4.SurrealServerInternalError
    ];
    isServerFailure = (error) => SERVER_FAILURES.some((failure) => error instanceof failure);
    EMPTY_SUBJECT = /Cannot execute \w+ statement using value:\s*\{\s*\}/;
  }
});

// src/query/core.ts
var import_effect3, import_surrealdb5, surrealPort, onSurreal, wrapped, wrap, unwrapped, isPlainOrmError, plainOrmError, ormFailure, build, decode2, retrySchedule, sent, compile, executeQuery, batchStatement, batchSeparator, planBatch, batchText, executeBatch, runFunction, executeStatement, executeText, invokeApi, executeTransaction;
var init_core = __esm({
  "src/query/core.ts"() {
    "use strict";
    import_effect3 = require("effect");
    import_surrealdb5 = require("surrealdb");
    init_error();
    init_create();
    init_display();
    init_workable();
    init_request();
    surrealPort = (db) => ({
      query: (text, bindings) => db.query(new import_surrealdb5.BoundQuery(text, bindings)),
      batch: (query) => db.transaction([query]),
      run: (name2, args) => db.run(name2, args),
      api: (path, request) => db.api().invoke(path, request),
      execute: (statement2, args) => (
        // The SDK's `execute` types its answer from the statement's own hooks,
        // which a port names only as `A`.
        db.execute(statement2, ...args)
      )
    });
    onSurreal = (operation) => import_surrealdb5.Surreal.use((db) => operation(surrealPort(db)));
    wrapped = /* @__PURE__ */ new WeakSet();
    wrap = (thrown) => {
      const carrier = { cause: thrown };
      wrapped.add(carrier);
      return carrier;
    };
    unwrapped = (error) => typeof error === "object" && error !== null && wrapped.has(error) ? error.cause : error;
    isPlainOrmError = (error) => error instanceof OrmError && error._tag === "OrmError";
    plainOrmError = (message, cause) => new OrmError(message, cause === void 0 ? void 0 : { cause });
    ormFailure = (error) => {
      if (error instanceof ValidationError || isPlainOrmError(error)) return error;
      const failure = plainOrmError(
        error instanceof Error ? error.message : String(error),
        error
      );
      wrapped.add(failure);
      return failure;
    };
    build = (make) => import_effect3.Effect.try({ try: make, catch: ormFailure });
    decode2 = (statement2, parse, unwrap2 = true) => import_effect3.Effect.try({
      try: parse,
      catch: (cause) => {
        const failure = new import_surrealdb5.SurrealDecodeError({ statement: statement2, cause });
        if (unwrap2) wrapped.add(failure);
        return failure;
      }
    });
    retrySchedule = (base, factor, max) => import_effect3.Schedule.exponential(import_effect3.Duration.millis(base), factor).pipe(
      import_effect3.Schedule.modifyDelay(
        ({ duration: duration2 }) => import_effect3.Effect.succeed(import_effect3.Duration.min(duration2, import_effect3.Duration.millis(max)))
      )
    );
    sent = (send, request) => {
      const limit = request.requestTimeout;
      const timed = limit === void 0 ? send : import_surrealdb5.Surreal.withRequestTimeout(limit === 0 ? "none" : limit)(send);
      const retry = retryOptions(request.retry);
      if (retry === void 0) return timed;
      return import_effect3.Effect.retry(timed, {
        schedule: retrySchedule(
          retry.retryDelay,
          retry.retryDelayMultiplier,
          retry.retryDelayMax
        ),
        times: retry.attempts,
        while: (error) => retry.retryable(error)
      });
    };
    compile = (query) => build(() => {
      query.assertInput();
      const ctx = displayContext();
      const text = query[__display](ctx);
      return { text, bindings: ctx.variables };
    });
    executeQuery = (query, port, request) => import_effect3.Effect.flatMap(
      compile(query),
      ({ text, bindings }) => import_effect3.Effect.flatMap(
        sent(port.query(text, bindings), request),
        ([value]) => decode2(
          0,
          () => query.parseResult(value),
          !storeWrites.has(query)
        )
      )
    );
    batchStatement = (query, ctx) => {
      const sql = query[__display](ctx);
      return sql.startsWith("(") && sql.endsWith(")") ? sql.slice(1, -1) : sql;
    };
    batchSeparator = "\n;\n";
    planBatch = (queries) => {
      for (const q of queries) q.assertInput();
      const ctx = displayContext();
      const statements2 = queries.map((q) => batchStatement(q, ctx));
      return {
        query: statements2.length === 0 ? void 0 : new import_surrealdb5.BoundQuery(statements2.join(batchSeparator), ctx.variables),
        parse: (index, value) => queries[index]?.parseResult(value),
        size: statements2.length
      };
    };
    batchText = (queries, ctx) => `BEGIN TRANSACTION;
${queries.map((q) => batchStatement(q, ctx)).join(batchSeparator)}${batchSeparator}COMMIT TRANSACTION;`;
    executeBatch = (queries, port, request) => import_effect3.Effect.gen(function* () {
      const plan2 = yield* build(() => planBatch(queries));
      if (plan2.query === void 0) return [];
      const results = yield* sent(port.batch(plan2.query), request);
      if (results.length !== plan2.size) {
        return yield* import_effect3.Effect.fail(
          plainOrmError(
            `Expected ${plan2.size} batch answers, received ${results.length}. Check committed state before retrying.`
          )
        );
      }
      return yield* import_effect3.Effect.forEach(
        results,
        (value, statement2) => decode2(statement2, () => plan2.parse(statement2, value))
      );
    });
    runFunction = (name2, args, returns, check, port, request) => import_effect3.Effect.flatMap(
      build(check),
      () => import_effect3.Effect.flatMap(
        sent(port.run(`fn::${name2}`, args), request),
        (result) => decode2(0, () => returns.parse(result))
      )
    );
    executeStatement = (statement2, args, port, request) => sent(port.execute(statement2, args), request);
    executeText = (text, port, request) => import_effect3.Effect.asVoid(sent(port.query(text, void 0), request));
    invokeApi = (path, method, body, check, port, request) => import_effect3.Effect.flatMap(
      build(check),
      () => sent(
        port.api(path, body === void 0 ? { method } : { method, body }),
        request
      )
    );
    executeTransaction = (body, options) => import_surrealdb5.Surreal.use((db) => db.withTransaction(body, options));
  }
});

// src/schema/model.ts
function createModelTransactionLifecycle(parent) {
  return { parent, state: "active", contexts: /* @__PURE__ */ new Set() };
}
function registerTransactionModel(lifecycle, context) {
  if (lifecycle.state === "active") {
    context.lifecycle = lifecycle;
    lifecycle.contexts.add(context);
  } else if (lifecycle.state === "committed") {
    context.orm = lifecycle.parent;
  } else {
    context.orm = void 0;
    context.invalid = true;
  }
}
function commitModelTransactionLifecycle(lifecycle) {
  if (lifecycle.state !== "active") return;
  lifecycle.state = "committed";
  for (const context of lifecycle.contexts) {
    context.orm = lifecycle.parent;
    context.lifecycle = void 0;
  }
  lifecycle.contexts.clear();
}
function invalidateModelTransactionLifecycle(lifecycle) {
  if (lifecycle.state !== "active") return;
  lifecycle.state = "invalid";
  for (const context of lifecycle.contexts) {
    context.orm = void 0;
    context.invalid = true;
    context.lifecycle = void 0;
  }
  lifecycle.contexts.clear();
}
function setModelContext(record2, context) {
  const existing = modelContexts.get(record2);
  if (existing) {
    if (existing.tb !== context.tb || modelContextFor(record2).orm !== context.orm) {
      throw new OrmError(
        "A model instance cannot be shared between different tables or ORM connections"
      );
    }
    return;
  }
  const registrar = context.orm;
  registrar?.[registerModelContext]?.(context);
  modelContexts.set(record2, context);
}
function modelContextFor(record2) {
  const context = modelContexts.get(record2);
  if (!context) {
    throw new OrmError(
      "Model record is not bound to an ORM; only hydrated records can use $orm, select(), update(), or delete()"
    );
  }
  if (context.invalid || !context.orm) {
    throw new OrmError(
      "Model record came from a completed or cancelled transaction and cannot use model helpers"
    );
  }
  return context;
}
function modelId(record2, tb) {
  const id = record2.id;
  if (!(id instanceof import_surrealdb6.RecordId) || id.table.name !== tb) {
    throw new OrmError("Model record has no valid record ID for its table");
  }
  return id;
}
function unboundModelError() {
  throw new OrmError(
    "Model class is not bound to an ORM; use db.model(tableName) for static queries"
  );
}
function createModelClass() {
  class TableModel extends ModelBase {
    static hydrate(record2) {
      return Object.assign(new this(), record2);
    }
    static get $orm() {
      return unboundModelError();
    }
    static select() {
      return unboundModelError();
    }
    static create() {
      return unboundModelError();
    }
    static insert() {
      return unboundModelError();
    }
    static update() {
      return unboundModelError();
    }
    static upsert() {
      return unboundModelError();
    }
    static delete() {
      return unboundModelError();
    }
  }
  return TableModel;
}
function usesModelBase(model) {
  return model.prototype instanceof ModelBase;
}
function hasModel(type, seen = /* @__PURE__ */ new Set()) {
  if (seen.has(type)) return false;
  seen.add(type);
  if (MODEL_SCHEMA in type) return true;
  if (type instanceof ObjectType)
    return Object.values(type.schema).some(
      (field) => hasModel(field, seen)
    );
  if (type instanceof OptionType || type instanceof SetType)
    return hasModel(type.schema, seen);
  if (type instanceof ArrayType || type instanceof UnionType) {
    const inner = type.schema;
    return Array.isArray(inner) ? inner.some((field) => hasModel(field, seen)) : hasModel(inner, seen);
  }
  return false;
}
function bindModelContexts(value, type, orm) {
  const visited = /* @__PURE__ */ new WeakMap();
  visitModelValue(value, type, orm, visited);
}
function visitModelValue(value, type, orm, visited) {
  if (value === void 0 || value === null) return;
  if (type instanceof OptionType) {
    visitModelValue(value, type.schema, orm, visited);
    return;
  }
  if (type instanceof UnionType) {
    visitUnionValue(value, type, orm, visited);
    return;
  }
  if (type instanceof ArrayType) {
    visitArrayValue(value, type, orm, visited);
    return;
  }
  if (type instanceof SetType) {
    visitSetValue(value, type, orm, visited);
    return;
  }
  if (type instanceof ObjectType && typeof value === "object") {
    visitObjectValue(value, type, orm, visited);
  }
}
function visitUnionValue(value, type, orm, visited) {
  const member = type.schema.find(
    (candidate) => candidate.validate(value)
  );
  if (member) visitModelValue(value, member, orm, visited);
}
function visitArrayValue(value, type, orm, visited) {
  if (!Array.isArray(value)) return;
  if (Array.isArray(type.schema)) {
    for (let index = 0; index < type.schema.length; index++) {
      visitModelValue(value[index], type.schema[index], orm, visited);
    }
    return;
  }
  for (const item of value) visitModelValue(item, type.schema, orm, visited);
}
function visitSetValue(value, type, orm, visited) {
  if (!(value instanceof Set)) return;
  for (const item of value) visitModelValue(item, type.schema, orm, visited);
}
function visitObjectValue(value, type, orm, visited) {
  let types = visited.get(value);
  if (types?.has(type)) return;
  if (!types) {
    types = /* @__PURE__ */ new Set();
    visited.set(value, types);
  }
  types.add(type);
  const metadata = type[MODEL_SCHEMA];
  if (metadata) setModelContext(value, { orm, tb: metadata.tb });
  for (const [key, fieldType] of Object.entries(type.schema)) {
    visitModelValue(
      value[key],
      fieldType,
      orm,
      visited
    );
  }
}
function assertNoModelHelperFields(value, tb) {
  for (const key of ["$orm", "select", "update", "delete"]) {
    if (Object.hasOwn(value, key)) {
      throw new OrmError(
        `Cannot hydrate model for table "${tb}": row field "${key}" is reserved for model helpers`
      );
    }
  }
}
function hydrateModelRow(model, tb, usesBase, value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new OrmError(
      `Cannot hydrate model for table "${tb}": expected a row object`
    );
  }
  const row = value;
  if (usesBase) assertNoModelHelperFields(row, tb);
  const hydrate = model.hydrate;
  if (typeof hydrate === "function") {
    const instance = Reflect.apply(hydrate, model, [row]);
    if (typeof instance !== "object" || instance === null || !(instance instanceof model)) {
      throw new OrmError(
        `The hydrate() method for table "${tb}" must return an instance of its attached model class`
      );
    }
    if (usesBase) {
      assertNoModelHelperFields(instance, tb);
    }
    return instance;
  }
  return Object.assign(Object.create(model.prototype), row);
}
function bindModelClass(model, orm, tb) {
  class BoundModel extends model {
    static get $orm() {
      return orm;
    }
    static hydrate(record2) {
      const hydrate = model.hydrate;
      const instance = typeof hydrate === "function" ? Reflect.apply(hydrate, BoundModel, [record2]) : Object.assign(Object.create(model.prototype), record2);
      setModelContext(instance, { orm, tb });
      return instance;
    }
    static select() {
      return orm.select(tb);
    }
    static create() {
      return orm.create(tb);
    }
    static insert(data) {
      const db = orm;
      const name2 = tb;
      return data === void 0 ? db.insert(name2) : db.insert(name2, data);
    }
    static update() {
      return orm.update(tb);
    }
    static upsert() {
      return orm.upsert(tb);
    }
    static delete() {
      return orm.delete(tb);
    }
  }
  for (const name2 of Object.getOwnPropertyNames(model)) {
    if (name2 === "length" || name2 === "name" || name2 === "prototype" || name2 === "hydrate" || name2 === "select" || name2 === "create" || name2 === "insert" || name2 === "update" || name2 === "upsert" || name2 === "delete")
      continue;
    const descriptor = Object.getOwnPropertyDescriptor(model, name2);
    if (typeof descriptor?.value !== "function") continue;
    const staticMethod = descriptor.value;
    Object.defineProperty(BoundModel, name2, {
      ...descriptor,
      value: (...args) => {
        const result = Reflect.apply(staticMethod, BoundModel, args);
        if (result instanceof model && !modelContexts.has(result)) {
          setModelContext(result, { orm, tb });
        }
        return result;
      }
    });
  }
  registerModelClass(BoundModel);
  return BoundModel;
}
var import_surrealdb6, MODEL_SCHEMA, ModelBase, registerModelContext, modelContexts;
var init_model2 = __esm({
  "src/schema/model.ts"() {
    "use strict";
    import_surrealdb6 = require("surrealdb");
    init_error();
    init_types();
    init_model();
    MODEL_SCHEMA = /* @__PURE__ */ Symbol("surqlize.model.schema");
    ModelBase = class {
      select() {
        const context = modelContextFor(this);
        const db = context.orm;
        return db.select(modelId(this, context.tb));
      }
      update() {
        const context = modelContextFor(this);
        const db = context.orm;
        return db.update(modelId(this, context.tb));
      }
      delete() {
        const context = modelContextFor(this);
        const db = context.orm;
        return db.delete(modelId(this, context.tb));
      }
    };
    Object.defineProperty(ModelBase.prototype, "$orm", {
      configurable: false,
      enumerable: false,
      get() {
        return modelContextFor(this).orm;
      }
    });
    registerModelContext = /* @__PURE__ */ Symbol("surqlize.register.model.context");
    modelContexts = /* @__PURE__ */ new WeakMap();
  }
});

// src/query/statement.ts
function classifyFailure(error) {
  return duplicateInstall(error) ?? error;
}
function queryStatement(text, bindings, parse, owner) {
  const bound2 = (0, import_surrealdb7.ok)(Object.freeze({ ...bindings }));
  return (0, import_surrealdb7.statement)({
    text,
    bind: () => owner === void 0 ? bound2 : import_effect4.Effect.gen(function* () {
      const target = yield* import_surrealdb7.statementTarget;
      const scoped = registerModelContext in owner;
      if (target === "transaction" ? !scoped || (yield* modelOwner) !== owner : scoped) {
        return yield* import_effect4.Effect.fail(
          new QueryDecodeError(
            "Model statements require preparation and execution on the owning transaction"
          )
        );
      }
      return bound2.value;
    }),
    decode: (results) => {
      if (results.length === 0) {
        return (0, import_surrealdb7.err)(
          new QueryDecodeError("Expected one statement's answer, got none")
        );
      }
      try {
        return (0, import_surrealdb7.ok)(parse(results[0]));
      } catch (cause) {
        return (0, import_surrealdb7.err)(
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
var import_effect4, import_surrealdb7, QueryDecodeError, modelOwner;
var init_statement = __esm({
  "src/query/statement.ts"() {
    "use strict";
    import_effect4 = require("effect");
    import_surrealdb7 = require("surrealdb");
    init_error();
    init_model2();
    init_request();
    QueryDecodeError = class extends OrmError {
      _tag = "QueryDecodeError";
      constructor(message, options) {
        super(message, options);
        this.name = "QueryDecodeError";
      }
    };
    modelOwner = import_effect4.Context.Reference(
      "surqlize/ModelOwner",
      { defaultValue: () => void 0 }
    );
  }
});

// src/query/scoped.ts
function queryOn(query, handle) {
  const attempt2 = views.get(handle);
  if (!attempt2) {
    if ((0, import_surrealdb8.isTransactionHandle)(handle) && hasModel(query[__type]))
      throw new OrmError(
        "A model query requires the ORM to observe the transaction outcome"
      );
    return query;
  }
  const { view, parent } = attempt2;
  if (query[__ctx].orm !== parent && query[__ctx].orm !== view)
    throw new OrmError("The query belongs to another ORM or transaction");
  const copy2 = query.clone();
  copy2[__ctx] = { ...query[__ctx], orm: view };
  return copy2;
}
function modelAttempts(parent, open) {
  return import_effect5.Effect.suspend(() => {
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
      import_effect5.Effect.onExit(
        (exit) => import_effect5.Effect.sync(() => {
          if (!current) return;
          if (import_effect5.Exit.isSuccess(exit)) commitModelTransactionLifecycle(current);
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
        run: (query) => import_effect5.Effect.flatMap(
          build(() => queryOn(query, tx).statement()),
          (stmt) => tx.execute(stmt).pipe(import_effect5.Effect.provideService(modelOwner, view))
        )
      });
    }, options)
  );
}
var import_effect5, import_surrealdb8, views;
var init_scoped = __esm({
  "src/query/scoped.ts"() {
    "use strict";
    import_effect5 = require("effect");
    import_surrealdb8 = require("surrealdb");
    init_error();
    init_model2();
    init_workable();
    init_core();
    init_statement();
    views = /* @__PURE__ */ new WeakMap();
  }
});

// src/query/facade.ts
function runTransaction(session, request, make, callback) {
  const call = callOptions(request);
  const submit = (body) => {
    if (!runsEffects(session)) {
      return Promise.resolve(session.withTransaction(body, call));
    }
    const effectBody = ((tx) => (
      // biome-ignore lint/suspicious/noExplicitAny: the context of the body, which holds its transaction
      import_effect6.Effect.flatMap(
        import_effect6.Effect.context(),
        (context) => import_effect6.Effect.tryPromise({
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
  const decision = import_effect6.Deferred.makeUnsafe();
  const opened = import_effect6.Deferred.makeUnsafe();
  const cancelled = new CancelledTransaction();
  const decide = (commit) => import_effect6.Deferred.doneUnsafe(decision, import_effect6.Effect.succeed(commit));
  const outcome = runBody((handle) => {
    import_effect6.Deferred.doneUnsafe(
      opened,
      import_effect6.Effect.succeed(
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
    return import_effect6.Effect.runPromise(import_effect6.Deferred.await(decision)).then((commit) => {
      if (!commit) throw cancelled;
    });
  });
  return Promise.race([
    import_effect6.Effect.runPromise(import_effect6.Deferred.await(opened)),
    outcome.then(() => {
      throw new OrmError("The transaction ended before it began");
    })
  ]);
}
function runFacade(handle, request, operation) {
  const call = callOptions(request);
  const fail2 = (error) => {
    throw facadeFailure(error, call);
  };
  const inTransaction = transactionRunners.get(handle);
  if (inTransaction !== void 0) {
    return inTransaction(operation, call).then(void 0, fail2);
  }
  if (runsEffects(handle)) {
    const { signal: signal2 } = call;
    return Promise.resolve(
      handle.runEffect(
        onSurreal(operation),
        signal2 === void 0 ? void 0 : { signal: signal2 }
      )
    ).then(void 0, fail2);
  }
  const { signal } = call;
  return import_effect6.Effect.runPromiseExit(
    operation(promisePort(handle, call)),
    signal === void 0 ? void 0 : { signal }
  ).then(
    (exit) => import_effect6.Exit.isSuccess(exit) ? exit.value : fail2(rejection(exit.cause, signal))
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
    (tx) => import_effect6.Effect.flatMap(
      import_effect6.Effect.context(),
      (context) => import_effect6.Effect.tryPromise({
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
var import_effect6, import_surrealdb9, runsEffects, fromPromise, promisePort, rejection, facadeFailure, runIn, withoutCall, ended, functionRefusal, transactionRunners, transactionHandle, CancelledTransaction, callbackEnds;
var init_facade = __esm({
  "src/query/facade.ts"() {
    "use strict";
    import_effect6 = require("effect");
    import_surrealdb9 = require("surrealdb");
    init_error();
    init_core();
    init_request();
    init_scoped();
    runsEffects = (handle) => "runEffect" in handle && typeof handle.runEffect === "function";
    fromPromise = (call) => import_effect6.Effect.tryPromise({ try: () => Promise.resolve(call()), catch: (e) => e });
    promisePort = (handle, call) => ({
      query: (text, bindings) => fromPromise(
        () => handle.query(text, {
          ...bindings === void 0 ? {} : { bindings },
          ...call
        })
      ),
      batch: (query) => import_effect6.Effect.flatMap(
        import_effect6.Effect.try({
          try: () => sessionOf(handle, "batch()"),
          catch: (e) => e
        }),
        (session) => fromPromise(() => session.transaction([query], call))
      ),
      run: (name2, args) => fromPromise(() => sessionOf(handle, "run()").run(name2, args, call)),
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
    rejection = (cause, signal) => {
      const failure = import_effect6.Cause.findErrorOption(cause);
      if (import_effect6.Option.isSome(failure)) return failure.value;
      if (signal?.aborted === true) return signal.reason;
      for (const reason of cause.reasons) {
        if (import_effect6.Cause.isDieReason(reason)) return reason.defect;
      }
      return new DOMException("The call was interrupted.", "AbortError");
    };
    facadeFailure = (error, call) => {
      const failure = unwrapped(error);
      return timedOut(call, duplicateInstall(failure) ?? failure);
    };
    runIn = (context, effect, call) => {
      const signal = call?.signal ?? void 0;
      const limit = call?.requestTimeout;
      const limited = limit === void 0 ? effect : import_surrealdb9.Surreal.withRequestTimeout(limit)(effect);
      const timeout = call?.timeout;
      const bounded = timeout === void 0 ? limited : import_effect6.Effect.timeoutOrElse(limited, {
        duration: timeout,
        orElse: () => import_effect6.Effect.fail(
          new DOMException("The call timed out.", "TimeoutError")
        )
      });
      return import_effect6.Effect.runPromiseExitWith(context)(
        bounded,
        signal === void 0 ? void 0 : { signal }
      ).then(
        (exit) => import_effect6.Exit.isSuccess(exit) ? exit.value : Promise.reject(rejection(exit.cause, signal))
      );
    };
    withoutCall = (options) => {
      if (options === void 0) return {};
      const {
        signal: _signal,
        timeout: _timeout,
        requestTimeout: _limit,
        ...rest
      } = options;
      return rest;
    };
    ended = /* @__PURE__ */ new WeakSet();
    functionRefusal = (handle) => new import_surrealdb9.SurrealUsageError({
      reason: ended.has(handle) ? "transaction-ended" : "function-in-transaction"
    });
    transactionRunners = /* @__PURE__ */ new WeakMap();
    transactionHandle = (tx, context) => {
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
        query: (text, bindings) => loose.query(new import_surrealdb9.BoundQuery(text, bindings)),
        batch: () => import_effect6.Effect.try({
          try: () => sessionOf(handle, "batch()"),
          catch: (e) => e
        }),
        run: () => import_effect6.Effect.fail(functionRefusal(handle)),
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
    CancelledTransaction = class extends Error {
      _tag = "CancelledTransaction";
      constructor() {
        super("The transaction was cancelled");
      }
    };
    callbackEnds = (what) => new OrmError(
      `${what}() cannot be called in the callback form of transaction(): the transaction commits when the callback resolves and is cancelled when it rejects.`
    );
  }
});

// src/query/api.ts
function isSuccess(status) {
  return status >= 200 && status < 300;
}
var import_effect7, import_surrealdb10, ApiClient;
var init_api = __esm({
  "src/query/api.ts"() {
    "use strict";
    import_effect7 = require("effect");
    import_surrealdb10 = require("surrealdb");
    init_validation();
    init_core();
    init_facade();
    ApiClient = class {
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
          (port) => import_effect7.Effect.flatMap(
            invokeApi(path, method, body, check, port, {}),
            (response) => (
              // The declared response is the success type, so a failure body is
              // left raw, in the error, instead of being parsed against it.
              !response.ok || !isSuccess(response.status) ? import_effect7.Effect.fail(
                new import_surrealdb10.SurrealUnsuccessfulApiError({
                  path,
                  method,
                  status: response.status,
                  headers: response.headers,
                  body: response.body
                })
              ) : import_effect7.Effect.map(
                // Parsed against the declared response type when there is one.
                decode2(0, () => this.parseBody(response.body, path, method)),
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
  }
});

// src/query/batch.ts
var BatchQuery;
var init_batch = __esm({
  "src/query/batch.ts"() {
    "use strict";
    init_display();
    init_workable();
    init_core();
    init_facade();
    init_request();
    BatchQuery = class _BatchQuery {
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
  }
});

// src/schema/descriptor-key.ts
function hasDescriptor(table) {
  return import_effect8.Predicate.hasProperty(table, "_fields") && import_effect8.Predicate.hasProperty(table._fields, "id") && import_effect8.Predicate.hasProperty(table._fields.id, descriptorKey);
}
function storedRow(table) {
  if (!hasDescriptor(table)) return void 0;
  if ("attachedModel" in table && table.attachedModel) return void 0;
  if ("computedFields" in table && Array.isArray(table.computedFields) && table.computedFields.length)
    return void 0;
  return table._fields.id[descriptorKey].row;
}
function descriptorOf(table) {
  return hasDescriptor(table) ? table._fields.id[descriptorKey].codecs : void 0;
}
function keyNames(table) {
  return hasDescriptor(table) ? table._fields.id[descriptorKey].names : [];
}
function normalize(tb, value, names2) {
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint" || Array.isArray(value) || value instanceof import_surrealdb11.Uuid)
    return value;
  if (!import_effect8.Predicate.isObject(value)) throw invalid(tb);
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) throw invalid(tb);
  if (names2.length === 0) return value;
  if (Reflect.ownKeys(value).length !== names2.length || names2.some((name2) => !Object.hasOwn(value, name2)))
    throw invalid(tb);
  return names2.map((name2) => value[name2]);
}
function copyPart(value, parents) {
  if (typeof value !== "object" || value === null) return value;
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== null && proto !== Object.prototype)
    return value;
  if (parents.has(value))
    throw new OrmError("A record key cannot contain a cycle");
  parents.add(value);
  const copy2 = Array.isArray(value) ? value.map((part) => copyPart(part, parents)) : Object.fromEntries(
    Object.entries(value).map(([key, part]) => [
      key,
      copyPart(part, parents)
    ])
  );
  parents.delete(value);
  return copy2;
}
function snapshotKey(tb, value) {
  if (typeof value !== "object" || value instanceof import_surrealdb11.Uuid) return value;
  return normalize(tb, copyPart(value, /* @__PURE__ */ new Set()), []);
}
function snapshotId(record2) {
  const stored = snapshotKey(record2.table.name, record2.id);
  return stored === record2.id ? record2 : new import_surrealdb11.RecordId(record2.table, stored);
}
function recordFor(table, input) {
  if (!table) throw new OrmError("The record refers to an unregistered table");
  if (input instanceof import_surrealdb11.RecordId && input.table.name !== table.tb)
    throw invalid(table.tb);
  const spec = hasDescriptor(table) ? table._fields.id[descriptorKey] : void 0;
  let id;
  if (input instanceof import_surrealdb11.RecordId) {
    id = spec ? snapshotId(input) : input;
  } else {
    const raw = normalize(table.tb, input, spec?.names ?? []);
    id = new import_surrealdb11.RecordId(table.tb, spec ? snapshotKey(table.tb, raw) : raw);
  }
  if (spec && !spec.accepts(id)) throw invalid(table.tb);
  return id;
}
function fromRawKey(table, input) {
  if (input instanceof import_surrealdb11.RecordId)
    throw new OrmError(
      "Pass a RecordId alone, or pass the table and its raw key"
    );
  return recordFor(table, input);
}
function keyFor(table, input) {
  return fromRawKey(table, input).id;
}
function validateEndpoint(edge, side, record2) {
  if (hasDescriptor(edge) && !edge._fields[side]?.validate(record2)) {
    throw new OrmError(`Invalid ${side} endpoint for relation "${edge.tb}"`);
  }
}
var import_effect8, import_surrealdb11, descriptorKey, invalid;
var init_descriptor_key = __esm({
  "src/schema/descriptor-key.ts"() {
    "use strict";
    import_effect8 = require("effect");
    import_surrealdb11 = require("surrealdb");
    init_error();
    descriptorKey = /* @__PURE__ */ Symbol.for("surqlize/descriptor-key");
    invalid = (tb) => new OrmError(`Invalid record key for table "${tb}"`);
  }
});

// src/schema/arguments.ts
function targetOf(name2, table, keys) {
  if (keys.length === 0 || keys[0] === void 0 && !hasDescriptor(table))
    return name2;
  return fromRawKey(table, keys[0]);
}
function checkedRange(table, range2) {
  const bound2 = (value) => {
    if (!value) return void 0;
    const key = keyFor(table, value.value);
    return value instanceof import_surrealdb12.BoundIncluded ? new import_surrealdb12.BoundIncluded(key) : new import_surrealdb12.BoundExcluded(key);
  };
  return new import_surrealdb12.RecordIdRange(range2.table, bound2(range2.begin), bound2(range2.end));
}
function checkDerived(table, fields) {
  const names2 = keyNames(table);
  for (const name2 of names2) {
    if (fields.some((field) => field === name2 || field.startsWith(`${name2}.`))) {
      throw new OrmError(`Cannot write derived key field "${name2}"`);
    }
  }
}
function inputFor(tables2, subject, operation, data) {
  return typeof subject === "string" ? encodeInput(tables2[subject], operation, data) : data;
}
function encodeInput(table, operation, data) {
  const descriptor = descriptorOf(table);
  if (!descriptor) return data;
  const codec = descriptor[operation];
  if (!codec) throw new OrmError(`The descriptor has no ${operation} schema`);
  let encode = encoders.get(codec);
  if (!encode) {
    const parse = import_effect9.SchemaParser.encodeUnknownExit(
      import_effect9.Schema.make(codec.ast),
      { onExcessProperty: "error" }
    );
    encode = (input, op) => {
      const result = parse(input);
      if (import_effect9.Exit.isFailure(result))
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
function checkWrite(tables2, subject, state, operation = "merge") {
  for (const name2 of typeof subject === "string" ? [subject] : subject) {
    const table = tables2[name2];
    if (!hasDescriptor(table)) continue;
    const fields = writtenNames(state);
    const presence = descriptorOf(table)?.presence;
    for (const field of fields) {
      const name3 = presence && Object.hasOwn(presence, field) ? field : field.split(".")[0];
      if (name3 && presence?.[name3]?.[operation] === "excluded")
        throw new OrmError(
          `Field "${name3}" cannot be modified by this operation`
        );
    }
    checkDerived(table, fields);
  }
}
var import_effect9, import_surrealdb12, encoders;
var init_arguments = __esm({
  "src/schema/arguments.ts"() {
    "use strict";
    import_effect9 = require("effect");
    import_surrealdb12 = require("surrealdb");
    init_error();
    init_descriptor_key();
    encoders = /* @__PURE__ */ new WeakMap();
  }
});

// src/utils/inheritable.ts
function inheritableIntoWorkable(value) {
  if (isWorkable(value)) {
    return value;
  }
  if (typeof value !== "object" || value === null) {
    throw new TypeParseError("inheritable", "object", value);
  }
  if (Array.isArray(value)) {
    const converted2 = value.map(
      (item) => inheritableIntoWorkable(item)
    );
    const first = converted2[0];
    if (!first) throw new OrmError("Cannot convert empty array to workable");
    return {
      [__ctx]: first[__ctx],
      [__type]: new ArrayType(converted2.map((v) => v[__type])),
      [__display]: (ctx) => {
        return `[${converted2.map((v) => v[__display](ctx)).join(", ")}]`;
      }
    };
  }
  const converted = Object.fromEntries(
    Object.entries(value).map(([key, val2]) => [
      key,
      inheritableIntoWorkable(val2)
    ])
  );
  const fieldTypes = Object.fromEntries(
    Object.entries(converted).map(([key, val2]) => [key, val2[__type]])
  );
  const firstKey = Object.keys(converted)[0];
  if (!firstKey) throw new OrmError("Cannot convert empty object to workable");
  return {
    [__ctx]: converted[firstKey][__ctx],
    [__type]: new ObjectType(fieldTypes),
    [__fields]: converted,
    [__display]: (ctx) => {
      const innerDisplays = Object.entries(converted).map(
        ([key, val2]) => `${objectKey(key)}: ${val2[__display](ctx)}`
      );
      return `{ ${innerDisplays.join(", ")} }`;
    }
  };
}
var import_surrealdb13, objectKey;
var init_inheritable = __esm({
  "src/utils/inheritable.ts"() {
    "use strict";
    import_surrealdb13 = require("surrealdb");
    init_error();
    init_types();
    init_workable();
    objectKey = (key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : (0, import_surrealdb13.escapeIdent)(key);
  }
});

// src/utils/traversal.ts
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
var TRAVERSAL_VERBS;
var init_traversal = __esm({
  "src/utils/traversal.ts"() {
    "use strict";
    init_inheritable();
    TRAVERSAL_VERBS = /* @__PURE__ */ new Set([
      "out",
      "in",
      "both",
      "recurse",
      "collect",
      "shortest"
    ]);
  }
});

// src/utils/index.ts
var init_utils = __esm({
  "src/utils/index.ts"() {
    "use strict";
    init_display();
    init_traversal();
    init_workable();
  }
});

// src/functions/filters.ts
function joiningFilter(ctx, kind, ...params) {
  return actionable({
    [__ctx]: ctx,
    [__type]: t_exports.bool(),
    [__display](ctx2) {
      return `(${params.map((p) => p[__display](ctx2)).join(` ${kind} `)})`;
    }
  });
}
function prefixedFilter(ctx, kind, workable) {
  return actionable({
    [__ctx]: ctx,
    [__type]: t_exports.bool(),
    [__display](ctx2) {
      return `${kind}${workable[__display](ctx2)}`;
    }
  });
}
function comparingFilter(ctx, kind, l, _r) {
  const r = intoWorkable(ctx, l[__type], _r);
  return actionable({
    [__ctx]: ctx,
    [__type]: t_exports.bool(),
    [__display](ctx2) {
      const left = l[__display](ctx2);
      const field = kind === "@@" ? left.replace(/^\$this\./, "") : left;
      return `${field} ${kind} ${r[__display](ctx2)}`;
    }
  });
}
var JoiningKind, PrefixKind, ComparisonKind;
var init_filters = __esm({
  "src/functions/filters.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_actionable();
    JoiningKind = t_exports.union([t_exports.literal("OR"), t_exports.literal("AND")]);
    PrefixKind = t_exports.union([t_exports.literal("!"), t_exports.literal("!!")]);
    ComparisonKind = t_exports.union([
      t_exports.literal("??"),
      t_exports.literal("?:"),
      t_exports.literal("="),
      t_exports.literal("!="),
      t_exports.literal("=="),
      t_exports.literal("?="),
      t_exports.literal("*="),
      t_exports.literal("?~"),
      t_exports.literal("*~"),
      t_exports.literal("@@"),
      t_exports.literal("<"),
      t_exports.literal("<="),
      t_exports.literal(">"),
      t_exports.literal(">="),
      t_exports.literal("IN"),
      t_exports.literal("NOT IN"),
      t_exports.literal("CONTAINS"),
      t_exports.literal("CONTAINSNOT"),
      t_exports.literal("CONTAINSALL"),
      t_exports.literal("CONTAINSANY"),
      t_exports.literal("CONTAINSNONE"),
      t_exports.literal("INSIDE"),
      t_exports.literal("NOTINSIDE"),
      t_exports.literal("ALLINSIDE"),
      t_exports.literal("ANYINSIDE"),
      t_exports.literal("NONEINSIDE"),
      t_exports.literal("OUTSIDE"),
      t_exports.literal("INTERSECTS")
    ]);
  }
});

// src/functions/types/any.ts
var any_exports = {};
__export(any_exports, {
  functions: () => functions
});
var functions;
var init_any = __esm({
  "src/functions/types/any.ts"() {
    "use strict";
    init_utils();
    init_filters();
    functions = {
      // Basic Comparison
      eq(v) {
        return comparingFilter(this[__ctx], "=", this, v);
      },
      ne(v) {
        return comparingFilter(this[__ctx], "!=", this, v);
      },
      ex(v) {
        return comparingFilter(this[__ctx], "==", this, v);
      },
      // Greater/Less
      gt(v) {
        return comparingFilter(this[__ctx], ">", this, v);
      },
      gte(v) {
        return comparingFilter(this[__ctx], ">=", this, v);
      },
      lt(v) {
        return comparingFilter(this[__ctx], "<", this, v);
      },
      lte(v) {
        return comparingFilter(this[__ctx], "<=", this, v);
      },
      // Inside
      inside(v) {
        return comparingFilter(this[__ctx], "IN", this, v);
      },
      notInside(v) {
        return comparingFilter(this[__ctx], "NOT IN", this, v);
      },
      // Joining
      or(...params) {
        return joiningFilter(this[__ctx], "OR", this, ...params);
      },
      and(...params) {
        return joiningFilter(this[__ctx], "AND", this, ...params);
      },
      // Prefix
      not() {
        return prefixedFilter(this[__ctx], "!", this);
      },
      falseish() {
        return prefixedFilter(this[__ctx], "!", this);
      },
      trueish() {
        return prefixedFilter(this[__ctx], "!!", this);
      }
    };
  }
});

// src/query/utils.ts
function andWhere(filter, condition) {
  return filter ? joiningFilter(condition[__ctx], "AND", filter, condition) : condition;
}
function escapeIdiomPath(path) {
  return path.split(".").map(import_surrealdb14.escapeIdent).join(".");
}
function processSetOperators(data) {
  const processedData = {};
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === "object" && ("+=" in value || "-=" in value)) {
      processedData[key] = value;
    } else {
      processedData[key] = value;
    }
  }
  return processedData;
}
function generateSetAssignments(data, ctx) {
  const assignments = [];
  for (const [key, value] of Object.entries(data)) {
    const field = escapeIdiomPath(key);
    if (value && typeof value === "object" && "+=" in value) {
      assignments.push(
        `${field} += ${ctx.var(value["+="])}`
      );
    } else if (value && typeof value === "object" && "-=" in value) {
      assignments.push(
        `${field} -= ${ctx.var(value["-="])}`
      );
    } else {
      assignments.push(`${field} = ${renderValue(value, ctx)}`);
    }
  }
  return assignments;
}
function renderValue(value, ctx) {
  return value instanceof SurqlExpression ? value.sql : ctx.var(value);
}
var import_surrealdb14;
var init_utils2 = __esm({
  "src/query/utils.ts"() {
    "use strict";
    import_surrealdb14 = require("surrealdb");
    init_filters();
    init_types();
    init_utils();
  }
});

// src/schema/traversal.ts
function createGraphSegment(target, filter) {
  return {
    [GRAPH_SEGMENT]: true,
    target,
    filter,
    where(cb) {
      if (!filter) return createGraphSegment(target, cb);
      const previous = filter;
      return createGraphSegment(
        target,
        (row) => andWhere(previous(row), cb(row))
      );
    },
    clearWhere() {
      return createGraphSegment(target);
    }
  };
}
function isGraphSegmentSpec(value) {
  return typeof value === "object" && value !== null && value[GRAPH_SEGMENT] === true;
}
var ANY, GRAPH_SEGMENT;
var init_traversal2 = __esm({
  "src/schema/traversal.ts"() {
    "use strict";
    init_utils2();
    ANY = /* @__PURE__ */ Symbol("surqlize.graph.ANY");
    GRAPH_SEGMENT = /* @__PURE__ */ Symbol("surqlize.graph.segment");
  }
});

// src/functions/utils.ts
function databaseFunction(ctx, type, fn, ...params) {
  return actionable({
    [__ctx]: ctx,
    [__type]: type,
    [__display](ctx2) {
      const vars = params.map((p) => p[__display](ctx2)).join(", ");
      return `${fn}(${vars})`;
    }
  });
}
function matchRef(ref) {
  if (!Number.isInteger(ref) || ref < 0 || ref > 255) {
    throw new RangeError(
      `full-text match reference must be an integer from 0 to 255, got ${ref}`
    );
  }
  return ref;
}
function resolveSegmentArgs(args) {
  if (args.length === 0) return [ANY];
  return args.map(
    (arg) => typeof arg === "function" ? arg(
      createGraphSegment
    ) : arg
  );
}
function graphAlternatives(args) {
  return resolveSegmentArgs(args).map((arg) => {
    if (arg === ANY) return { target: ANY };
    if (isGraphSegmentSpec(arg)) {
      return { target: arg.target, filter: arg.filter };
    }
    return { target: arg };
  });
}
function graphResultTarget(alternatives) {
  if (alternatives.length === 1 && typeof alternatives[0]?.target === "string") {
    return alternatives[0].target;
  }
  return "*";
}
function renderGraphTarget(target) {
  return target === ANY ? "?" : target;
}
function renderGraphAlternative(alternative, ctx) {
  const target = renderGraphTarget(alternative.target);
  if (!alternative.where) return target;
  return `${target} WHERE ${alternative.where(ctx)}`;
}
function traverse(parent, kind, alternatives, target) {
  const arrow = kind === "out" ? "->" : kind === "in" ? "<-" : "<->";
  return actionable({
    [__ctx]: parent[__ctx],
    [__type]: new GraphType(target),
    [__display](ctx) {
      const head = parent[__display](ctx);
      const hasFilter = alternatives.some((alternative) => alternative.where);
      const body = alternatives.map((alternative) => renderGraphAlternative(alternative, ctx)).join(", ");
      const segment = alternatives.length > 1 || hasFilter ? `(${body})` : body;
      return `${head}${arrow}${segment}`;
    }
  });
}
function edgeFieldProxy(ctx, schema) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        const [type] = schema.get(prop);
        return actionable({
          [__ctx]: ctx,
          [__type]: type,
          [__display]: () => prop
        });
      }
    }
  );
}
function edgeFilter(ctx, schema, cb) {
  if (!cb) return void 0;
  const predicate = cb(edgeFieldProxy(ctx, schema));
  return (dctx) => predicate[__display](dctx);
}
function checkBound(bound2, label) {
  if (!Number.isInteger(bound2) || bound2 < 1 || bound2 > MAX_RECURSION_DEPTH) {
    throw new OrmError(
      `Recursion ${label} must be an integer between 1 and ${MAX_RECURSION_DEPTH}, received ${bound2}`
    );
  }
  return bound2;
}
function renderRecursionDepth(depth) {
  if (typeof depth === "number") return String(checkBound(depth, "depth"));
  const min = depth.min === void 0 ? void 0 : checkBound(depth.min, "min");
  const max = depth.max === void 0 ? void 0 : checkBound(depth.max, "max");
  if (min !== void 0 && max !== void 0 && min > max) {
    throw new OrmError(
      `Recursion min (${min}) must not be greater than max (${max})`
    );
  }
  return `${min ?? ""}..${max ?? ""}`;
}
function recursion(parent, tb, spec, body) {
  const node = actionable({
    [__ctx]: parent[__ctx],
    [__type]: new RecordType(tb),
    [__display]: () => ""
  });
  const step2 = body(node);
  const graph3 = new GraphType(tb);
  return actionable({
    [__ctx]: parent[__ctx],
    [__type]: spec.optional ? new OptionType(graph3) : graph3,
    [__display](ctx) {
      const modifiers = spec.modifiers?.(ctx) ?? "";
      return `${parent[__display](ctx)}.{${spec.depth}${modifiers}}(${step2[__display](ctx)})`;
    }
  });
}
var MAX_RECURSION_DEPTH;
var init_utils3 = __esm({
  "src/functions/utils.ts"() {
    "use strict";
    init_error();
    init_traversal2();
    init_types();
    init_utils();
    init_actionable();
    MAX_RECURSION_DEPTH = 256;
  }
});

// src/functions/types/array.ts
var array_exports = {};
__export(array_exports, {
  KNN_METRICS: () => KNN_METRICS,
  functions: () => functions2,
  vectorFunctions: () => vectorFunctions
});
function elementType(arr) {
  const schema = arr.schema;
  return Array.isArray(schema) ? new UnionType(schema) : schema;
}
function positiveInteger(name2, value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new OrmError(
      `knn() ${name2} must be a positive integer, got ${String(value)}`
    );
  }
  return value;
}
function knnFilter(field, query, operator) {
  return actionable({
    [__ctx]: field[__ctx],
    [__type]: t_exports.bool(),
    [__display](ctx) {
      const column = field[__display](ctx);
      if (!column.startsWith(ROW_PREFIX)) {
        throw new OrmError(
          "knn() must be called on a field of the queried row"
        );
      }
      const idiom = column.slice(ROW_PREFIX.length);
      return `(${idiom} ${operator} ${query[__display](ctx)})`;
    }
  });
}
function map(cb) {
  const item = actionable({
    [__ctx]: this[__ctx],
    [__type]: elementType(this[__type]),
    [__display]: () => "$item"
  });
  const index = actionable({
    [__ctx]: this[__ctx],
    [__type]: t_exports.number(),
    [__display]: () => "$index"
  });
  const result = inheritableIntoWorkable(cb(item, index));
  return actionable({
    [__ctx]: this[__ctx],
    [__type]: t_exports.array(result[__type]),
    [__display]: (ctx) => `array::map(${this[__display](ctx)}, |$item, $index| ${result[__display](ctx)})`
  });
}
function at(n) {
  const v = intoWorkable(this[__ctx], t_exports.number(), n);
  const element = elementType(this[__type]);
  const type = element instanceof OptionType ? element : new OptionType(element);
  return databaseFunction(this[__ctx], type, "array::at", this, v);
}
function val() {
  return at.call(
    this,
    intoWorkable(this[__ctx], t_exports.literal(0), 0)
  );
}
var KNN_METRICS, ROW_PREFIX, vectorFunctions, functions2;
var init_array = __esm({
  "src/functions/types/array.ts"() {
    "use strict";
    init_error();
    init_types();
    init_utils();
    init_actionable();
    init_inheritable();
    init_filters();
    init_utils3();
    KNN_METRICS = [
      "EUCLIDEAN",
      "COSINE",
      "MANHATTAN",
      "CHEBYSHEV"
    ];
    ROW_PREFIX = "$this.";
    vectorFunctions = {
      knn(query, k, options) {
        if (!(this[__type].schema instanceof NumberType)) {
          throw new OrmError(
            "knn() can only be called on an array<number> field (a vector)"
          );
        }
        const limit = positiveInteger("k", k);
        let operator;
        if (options.metric !== void 0) {
          if (!KNN_METRICS.includes(options.metric)) {
            throw new OrmError(
              `knn() metric must be one of ${KNN_METRICS.join(", ")}, got ${String(options.metric)}`
            );
          }
          operator = `<|${limit},${options.metric}|>`;
        } else if (options.ef !== void 0) {
          operator = `<|${limit},${positiveInteger("ef", options.ef)}|>`;
        } else {
          throw new OrmError("knn() needs a metric or an ef");
        }
        const vector = intoWorkable(this[__ctx], t_exports.array(t_exports.number()), query);
        return knnFilter(this, vector, operator);
      }
    };
    functions2 = {
      // Contains
      contains(v) {
        return comparingFilter(this[__ctx], "CONTAINS", this, v);
      },
      containsNot(v) {
        return comparingFilter(this[__ctx], "CONTAINSNOT", this, v);
      },
      containsAll(v) {
        return comparingFilter(this[__ctx], "CONTAINSALL", this, v);
      },
      containsAny(v) {
        return comparingFilter(this[__ctx], "CONTAINSANY", this, v);
      },
      containsNone(v) {
        return comparingFilter(this[__ctx], "CONTAINSNONE", this, v);
      },
      // Inside
      allInside(v) {
        return comparingFilter(this[__ctx], "ALLINSIDE", this, v);
      },
      anyInside(v) {
        return comparingFilter(this[__ctx], "ANYINSIDE", this, v);
      },
      noneInside(v) {
        return comparingFilter(this[__ctx], "NONEINSIDE", this, v);
      },
      // Core mutation functions
      add(v) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::add",
          this,
          element
        );
      },
      append(v) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::append",
          this,
          element
        );
      },
      prepend(v) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::prepend",
          this,
          element
        );
      },
      push(v) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::push",
          this,
          element
        );
      },
      insert(v, pos) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        const p = intoWorkable(this[__ctx], t_exports.number(), pos);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::insert",
          this,
          element,
          p
        );
      },
      remove(pos) {
        const p = intoWorkable(this[__ctx], t_exports.number(), pos);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::remove",
          this,
          p
        );
      },
      pop() {
        return databaseFunction(
          this[__ctx],
          t_exports.option(this[__type].schema),
          "array::pop",
          this
        );
      },
      reverse() {
        return databaseFunction(this[__ctx], this[__type], "array::reverse", this);
      },
      shuffle() {
        return databaseFunction(this[__ctx], this[__type], "array::shuffle", this);
      },
      sort() {
        return databaseFunction(this[__ctx], this[__type], "array::sort", this);
      },
      sortAsc() {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::sort::asc",
          this
        );
      },
      sortDesc() {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::sort::desc",
          this
        );
      },
      sortLexical() {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::sort_lexical",
          this
        );
      },
      sortNatural() {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::sort_natural",
          this
        );
      },
      sortNaturalLexical() {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::sort_natural_lexical",
          this
        );
      },
      distinct() {
        return databaseFunction(this[__ctx], this[__type], "array::distinct", this);
      },
      flatten() {
        return databaseFunction(this[__ctx], this[__type], "array::flatten", this);
      },
      group() {
        return databaseFunction(this[__ctx], this[__type], "array::group", this);
      },
      fill(v) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::fill",
          this,
          element
        );
      },
      swap(a, b) {
        const va = intoWorkable(this[__ctx], t_exports.number(), a);
        const vb = intoWorkable(this[__ctx], t_exports.number(), b);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::swap",
          this,
          va,
          vb
        );
      },
      // Set operation functions
      combine(other) {
        const pair = t_exports.array([this[__type].schema, other[__type].schema]);
        return databaseFunction(
          this[__ctx],
          t_exports.array(pair),
          "array::combine",
          this,
          other
        );
      },
      complement(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::complement",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      concat(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::concat",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      difference(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::difference",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      intersect(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::intersect",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      union(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::union",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      transpose() {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::transpose",
          this
        );
      },
      // Boolean array functions. SurrealDB coerces each element to a bool, so the
      // result is always an array of booleans whatever the input's element type.
      booleanAnd(other) {
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.bool()),
          "array::boolean_and",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      booleanOr(other) {
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.bool()),
          "array::boolean_or",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      booleanXor(other) {
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.bool()),
          "array::boolean_xor",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      booleanNot() {
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.bool()),
          "array::boolean_not",
          this
        );
      },
      logicalAnd(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::logical_and",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      logicalOr(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::logical_or",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      logicalXor(other) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::logical_xor",
          this,
          intoWorkable(this[__ctx], this[__type], other)
        );
      },
      // Search/query functions
      first() {
        return databaseFunction(
          this[__ctx],
          this[__type].schema,
          "array::first",
          this
        );
      },
      last() {
        return databaseFunction(
          this[__ctx],
          this[__type].schema,
          "array::last",
          this
        );
      },
      max() {
        return databaseFunction(
          this[__ctx],
          this[__type].schema,
          "array::max",
          this
        );
      },
      min() {
        return databaseFunction(
          this[__ctx],
          this[__type].schema,
          "array::min",
          this
        );
      },
      findIndex(v) {
        const element = intoWorkable(this[__ctx], elementType(this[__type]), v);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "array::find_index",
          this,
          element
        );
      },
      filterIndex(v) {
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.number()),
          "array::filter_index",
          this,
          intoWorkable(this[__ctx], this[__type].schema, v)
        );
      },
      // Other functions
      clump(size) {
        const s = intoWorkable(this[__ctx], t_exports.number(), size);
        return databaseFunction(this[__ctx], this[__type], "array::clump", this, s);
      },
      arrayJoin(delimiter) {
        const d = intoWorkable(this[__ctx], t_exports.string(), delimiter);
        return databaseFunction(this[__ctx], t_exports.string(), "array::join", this, d);
      },
      slice(start, end) {
        const s = intoWorkable(this[__ctx], t_exports.number(), start);
        if (end === void 0) {
          return databaseFunction(
            this[__ctx],
            this[__type],
            "array::slice",
            this,
            s
          );
        }
        const e = intoWorkable(this[__ctx], t_exports.number(), end);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::slice",
          this,
          s,
          e
        );
      },
      isEmpty() {
        return databaseFunction(this[__ctx], t_exports.bool(), "array::is_empty", this);
      },
      windows(size) {
        const s = intoWorkable(this[__ctx], t_exports.number(), size);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "array::windows",
          this,
          s
        );
      },
      map,
      at,
      val,
      len() {
        return databaseFunction(this[__ctx], t_exports.number(), "array::len", this);
      }
    };
  }
});

// src/functions/types/date.ts
var date_exports = {};
__export(date_exports, {
  functions: () => functions3
});
var functions3;
var init_date = __esm({
  "src/functions/types/date.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_utils3();
    functions3 = {
      // Extraction
      day() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::day", this);
      },
      hour() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::hour", this);
      },
      minute() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::minute", this);
      },
      second() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::second", this);
      },
      month() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::month", this);
      },
      year() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::year", this);
      },
      week() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::week", this);
      },
      wday() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::wday", this);
      },
      yday() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::yday", this);
      },
      // Conversion
      unix() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::unix", this);
      },
      millis() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::millis", this);
      },
      micros() {
        return databaseFunction(this[__ctx], t_exports.number(), "time::micros", this);
      },
      nano() {
        return databaseFunction(this[__ctx], t_exports.bigint(), "time::nano", this);
      },
      // Rounding. The server takes a duration, not a string.
      timeCeil(duration2) {
        const val2 = intoWorkable(this[__ctx], t_exports.duration(), duration2);
        return databaseFunction(this[__ctx], t_exports.date(), "time::ceil", this, val2);
      },
      timeFloor(duration2) {
        const val2 = intoWorkable(this[__ctx], t_exports.duration(), duration2);
        return databaseFunction(this[__ctx], t_exports.date(), "time::floor", this, val2);
      },
      timeRound(duration2) {
        const val2 = intoWorkable(this[__ctx], t_exports.duration(), duration2);
        return databaseFunction(this[__ctx], t_exports.date(), "time::round", this, val2);
      },
      // Other
      format(fmt) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), fmt);
        return databaseFunction(this[__ctx], t_exports.string(), "time::format", this, val2);
      },
      timeGroup(interval) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), interval);
        return databaseFunction(this[__ctx], t_exports.date(), "time::group", this, val2);
      },
      isLeapYear() {
        return databaseFunction(this[__ctx], t_exports.bool(), "time::is_leap_year", this);
      }
    };
  }
});

// src/functions/types/graph.ts
var graph_exports = {};
__export(graph_exports, {
  functions: () => functions4
});
function tableSchema(workable, target) {
  return workable[__ctx].orm.tables[target]?.schema;
}
function graph(workable, direction, args) {
  const alternatives = graphAlternatives(args);
  const rendered = alternatives.map(
    (alternative) => {
      const schema = typeof alternative.target === "string" ? tableSchema(workable, alternative.target) : void 0;
      return {
        target: alternative.target,
        where: schema ? edgeFilter(workable[__ctx], schema, alternative.filter) : void 0
      };
    }
  );
  const target = graphResultTarget(alternatives);
  return traverse(
    workable,
    direction,
    rendered,
    target
  );
}
var functions4;
var init_graph = __esm({
  "src/functions/types/graph.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_filters();
    init_utils3();
    functions4 = {
      select() {
        return this[__ctx].orm.select(this);
      },
      out(...args) {
        return graph(this, "out", args);
      },
      in(...args) {
        return graph(this, "in", args);
      },
      both(...args) {
        return graph(this, "both", args);
      },
      // Array predicates over the traversal result, for use in WHERE / projections.
      len() {
        return databaseFunction(this[__ctx], t_exports.number(), "array::len", this);
      },
      isEmpty() {
        return databaseFunction(this[__ctx], t_exports.bool(), "array::is_empty", this);
      },
      contains(v) {
        return comparingFilter(this[__ctx], "CONTAINS", this, v);
      }
    };
  }
});

// src/functions/types/number.ts
var number_exports = {};
__export(number_exports, {
  functions: () => functions5
});
var functions5;
var init_number = __esm({
  "src/functions/types/number.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_utils3();
    functions5 = {
      // Core
      abs() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::abs", this);
      },
      ceil() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::ceil", this);
      },
      floor() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::floor", this);
      },
      round() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::round", this);
      },
      fixed(places) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), places);
        return databaseFunction(this[__ctx], t_exports.number(), "math::fixed", this, val2);
      },
      sign() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::sign", this);
      },
      sqrt() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::sqrt", this);
      },
      pow(exp) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), exp);
        return databaseFunction(this[__ctx], t_exports.number(), "math::pow", this, val2);
      },
      // Trigonometric
      cos() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::cos", this);
      },
      sin() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::sin", this);
      },
      tan() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::tan", this);
      },
      cot() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::cot", this);
      },
      acos() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::acos", this);
      },
      asin() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::asin", this);
      },
      atan() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::atan", this);
      },
      acot() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::acot", this);
      },
      // Logarithmic
      ln() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::ln", this);
      },
      log(base) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), base);
        return databaseFunction(this[__ctx], t_exports.number(), "math::log", this, val2);
      },
      log10() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::log10", this);
      },
      log2() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::log2", this);
      },
      // Conversion
      deg2rad() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::deg2rad", this);
      },
      rad2deg() {
        return databaseFunction(this[__ctx], t_exports.number(), "math::rad2deg", this);
      },
      // Interpolation
      lerp(to, fraction) {
        const toVal = intoWorkable(this[__ctx], t_exports.number(), to);
        const fracVal = intoWorkable(this[__ctx], t_exports.number(), fraction);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "math::lerp",
          this,
          toVal,
          fracVal
        );
      },
      lerpangle(to, fraction) {
        const toVal = intoWorkable(this[__ctx], t_exports.number(), to);
        const fracVal = intoWorkable(this[__ctx], t_exports.number(), fraction);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "math::lerpangle",
          this,
          toVal,
          fracVal
        );
      },
      // Clamping
      clamp(min, max) {
        const minVal = intoWorkable(this[__ctx], t_exports.number(), min);
        const maxVal = intoWorkable(this[__ctx], t_exports.number(), max);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "math::clamp",
          this,
          minVal,
          maxVal
        );
      }
    };
  }
});

// src/functions/types/option.ts
var option_exports = {};
__export(option_exports, {
  functions: () => functions6
});
var functions6;
var init_option = __esm({
  "src/functions/types/option.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_actionable();
    functions6 = {
      /**
       * Apply `cb` to the present value, yielding `NONE` when the value is absent.
       * Renders `(IF <value> IS NONE THEN NONE ELSE <cb> END)`, so the value's
       * expression appears twice in the query. Keep it a field or other plain
       * expression rather than something costly or side-effecting.
       */
      map(cb) {
        const inner = actionable({
          [__ctx]: this[__ctx],
          [__type]: this[__type].schema,
          [__display]: this[__display]
        });
        const res = cb(inner);
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: t_exports.option(res[__type]),
          // SurrealQL has no `?` mapping operator. Guard on NONE, so the callback
          // only runs for a present value. Its expression is rendered again
          // inside the branch, because `inner` is the option's own expression.
          [__display]: (ctx) => `(IF ${this[__display](ctx)} IS NONE THEN NONE ELSE ${res[__display](ctx)} END)`
        });
      },
      /**
       * Treat the value as its non-optional inner type, exposing the inner type's
       * fields and methods for chaining. SurrealDB dereferences a `NONE` to `NONE`
       * transparently, so this is an identity on the rendered path — it only sheds
       * the `option<…>` wrapper at the type level (the query stays NONE-safe). Use
       * it to call inner methods that the `option` itself doesn't expose, e.g.
       * `tags.unwrap().at(0)` or `link.unwrap().select()`.
       */
      unwrap() {
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: this[__type].schema,
          [__display]: this[__display]
        });
      },
      /**
       * Supply a fallback for when the value is absent: renders `(<value> ?? <fallback>)`
       * using SurrealDB's null-coalescing operator, yielding the non-optional inner
       * type. The Rust `Option::unwrap_or` equivalent (`unwrap_or_else` collapses to
       * this too — a query fallback is just an expression, with no laziness).
       */
      unwrapOr(fallback) {
        const value = intoWorkable(this[__ctx], this[__type].schema, fallback);
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: this[__type].schema,
          [__display]: (ctx) => `(${this[__display](ctx)} ?? ${value[__display](ctx)})`
        });
      },
      /** `<value> IS NONE` — true when the value is absent. */
      isNone() {
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: t_exports.bool(),
          [__display]: (ctx) => `${this[__display](ctx)} IS NONE`
        });
      },
      /** `<value> IS NOT NONE` — true when the value is present. */
      isSome() {
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: t_exports.bool(),
          [__display]: (ctx) => `${this[__display](ctx)} IS NOT NONE`
        });
      },
      /**
       * Present *and* the inner value satisfies `cb` — renders
       * `(<value> IS NOT NONE AND <cb(inner)>)`. The Rust `Option::is_some_and`
       * equivalent; the callback receives the unwrapped inner value.
       */
      isSomeAnd(cb) {
        const inner = actionable({
          [__ctx]: this[__ctx],
          [__type]: this[__type].schema,
          [__display]: this[__display]
        });
        const pred = cb(inner);
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: t_exports.bool(),
          [__display]: (ctx) => `(${this[__display](ctx)} IS NOT NONE AND ${pred[__display](ctx)})`
        });
      }
    };
  }
});

// src/functions/types/record.ts
var record_exports = {};
__export(record_exports, {
  functions: () => functions7
});
function tableSchema2(workable, target) {
  return workable[__ctx].orm.tables[target]?.schema;
}
function graph2(workable, direction, args) {
  const alternatives = graphAlternatives(args);
  const rendered = alternatives.map(
    (alternative) => {
      const schema = typeof alternative.target === "string" ? tableSchema2(workable, alternative.target) : void 0;
      return {
        target: alternative.target,
        where: schema ? edgeFilter(workable[__ctx], schema, alternative.filter) : void 0
      };
    }
  );
  const target = graphResultTarget(alternatives);
  return traverse(
    workable,
    direction,
    rendered,
    target
  );
}
var functions7;
var init_record = __esm({
  "src/functions/types/record.ts"() {
    "use strict";
    init_utils();
    init_utils3();
    functions7 = {
      select() {
        return this[__ctx].orm.select(this);
      },
      out(...args) {
        return graph2(this, "out", args);
      },
      in(...args) {
        return graph2(this, "in", args);
      },
      both(...args) {
        return graph2(this, "both", args);
      },
      recurse(depth, body) {
        return recursion(
          this,
          this[__type].tb,
          { depth: renderRecursionDepth(depth) },
          body
        );
      },
      collect(...args) {
        const [depth, body, options] = typeof args[0] === "function" ? [{}, args[0], args[1]] : args;
        const inclusive = options?.inclusive ? "+inclusive" : "";
        return recursion(
          this,
          this[__type].tb,
          {
            depth: renderRecursionDepth(depth),
            modifiers: () => `+collect${inclusive}`
          },
          body
        );
      },
      shortest(target, body, options) {
        const to = intoWorkable(this[__ctx], this[__type], target);
        const inclusive = options?.inclusive ? "+inclusive" : "";
        return recursion(
          this,
          this[__type].tb,
          {
            depth: "..",
            modifiers: (ctx) => `+shortest=${to[__display](ctx)}${inclusive}`,
            optional: true
          },
          body
        );
      }
    };
  }
});

// src/functions/types/set.ts
var set_exports = {};
__export(set_exports, {
  functions: () => functions8
});
function optional2(element) {
  return element instanceof OptionType ? element : new OptionType(element);
}
function map2(cb) {
  const item = actionable({
    [__ctx]: this[__ctx],
    [__type]: this[__type].schema,
    [__display]: () => "$item"
  });
  const index = actionable({
    [__ctx]: this[__ctx],
    [__type]: t_exports.number(),
    [__display]: () => "$index"
  });
  const result = inheritableIntoWorkable(cb(item, index));
  return actionable({
    [__ctx]: this[__ctx],
    [__type]: t_exports.set(result[__type]),
    [__display]: (ctx) => `set::map(${this[__display](ctx)}, |$item, $index| ${result[__display](ctx)})`
  });
}
function at2(n) {
  const v = intoWorkable(this[__ctx], t_exports.number(), n);
  return databaseFunction(
    this[__ctx],
    optional2(this[__type].schema),
    "set::at",
    this,
    v
  );
}
var functions8;
var init_set = __esm({
  "src/functions/types/set.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_actionable();
    init_inheritable();
    init_filters();
    init_utils3();
    functions8 = {
      // Membership operators, which SurrealDB evaluates on sets as on arrays.
      contains(v) {
        return comparingFilter(this[__ctx], "CONTAINS", this, v);
      },
      containsNot(v) {
        return comparingFilter(this[__ctx], "CONTAINSNOT", this, v);
      },
      containsAll(v) {
        return comparingFilter(this[__ctx], "CONTAINSALL", this, v);
      },
      containsAny(v) {
        return comparingFilter(this[__ctx], "CONTAINSANY", this, v);
      },
      containsNone(v) {
        return comparingFilter(this[__ctx], "CONTAINSNONE", this, v);
      },
      allInside(v) {
        return comparingFilter(this[__ctx], "ALLINSIDE", this, v);
      },
      anyInside(v) {
        return comparingFilter(this[__ctx], "ANYINSIDE", this, v);
      },
      noneInside(v) {
        return comparingFilter(this[__ctx], "NONEINSIDE", this, v);
      },
      // Producing a set
      add(v) {
        const x = intoWorkable(this[__ctx], this[__type].schema, v);
        return databaseFunction(this[__ctx], this[__type], "set::add", this, x);
      },
      remove(v) {
        const x = intoWorkable(this[__ctx], this[__type].schema, v);
        return databaseFunction(this[__ctx], this[__type], "set::remove", this, x);
      },
      complement(other) {
        const o = intoWorkable(this[__ctx], this[__type], other);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "set::complement",
          this,
          o
        );
      },
      difference(other) {
        const o = intoWorkable(this[__ctx], this[__type], other);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "set::difference",
          this,
          o
        );
      },
      intersect(other) {
        const o = intoWorkable(this[__ctx], this[__type], other);
        return databaseFunction(
          this[__ctx],
          this[__type],
          "set::intersect",
          this,
          o
        );
      },
      union(other) {
        const o = intoWorkable(this[__ctx], this[__type], other);
        return databaseFunction(this[__ctx], this[__type], "set::union", this, o);
      },
      flatten() {
        return databaseFunction(this[__ctx], this[__type], "set::flatten", this);
      },
      filter(predicate) {
        return databaseFunction(
          this[__ctx],
          this[__type],
          "set::filter",
          this,
          predicate
        );
      },
      slice(start, end) {
        const args = [this];
        if (start !== void 0)
          args.push(intoWorkable(this[__ctx], t_exports.number(), start));
        if (end !== void 0)
          args.push(intoWorkable(this[__ctx], t_exports.number(), end));
        return databaseFunction(
          this[__ctx],
          this[__type],
          "set::slice",
          ...args
        );
      },
      map: map2,
      // Reading from a set
      at: at2,
      find(predicate) {
        return databaseFunction(
          this[__ctx],
          optional2(this[__type].schema),
          "set::find",
          this,
          predicate
        );
      },
      first() {
        return databaseFunction(
          this[__ctx],
          optional2(this[__type].schema),
          "set::first",
          this
        );
      },
      last() {
        return databaseFunction(
          this[__ctx],
          optional2(this[__type].schema),
          "set::last",
          this
        );
      },
      max() {
        return databaseFunction(
          this[__ctx],
          optional2(this[__type].schema),
          "set::max",
          this
        );
      },
      min() {
        return databaseFunction(
          this[__ctx],
          optional2(this[__type].schema),
          "set::min",
          this
        );
      },
      // Properties of a set
      isEmpty() {
        return databaseFunction(this[__ctx], t_exports.bool(), "set::is_empty", this);
      },
      join(separator) {
        const s = intoWorkable(this[__ctx], t_exports.string(), separator);
        return databaseFunction(this[__ctx], t_exports.string(), "set::join", this, s);
      },
      len() {
        return databaseFunction(this[__ctx], t_exports.number(), "set::len", this);
      },
      all(p) {
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "set::all",
          ...p ? [this, p] : [this]
        );
      },
      any(p) {
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "set::any",
          ...p ? [this, p] : [this]
        );
      }
    };
  }
});

// src/functions/types/string.ts
var string_exports = {};
__export(string_exports, {
  functions: () => functions9
});
var functions9;
var init_string = __esm({
  "src/functions/types/string.ts"() {
    "use strict";
    init_types();
    init_utils();
    init_actionable();
    init_filters();
    init_utils3();
    functions9 = {
      /**
       * Full-text match: `field @@ value`, or `field @N@ value` when `ref` is given.
       *
       * `search.score()`, `search.highlight()` and `search.offsets()` read a match
       * by its reference, so pass the same N to both. A reference is only valid
       * within one statement, and must be a literal integer from 0 to 255.
       */
      search(value, ref) {
        if (ref === void 0) {
          return comparingFilter(this[__ctx], "@@", this, value);
        }
        const n = matchRef(ref);
        const operand = intoWorkable(this[__ctx], t_exports.string(), value);
        return actionable({
          [__ctx]: this[__ctx],
          [__type]: t_exports.bool(),
          // As for `@@` (see comparingFilter), the field is rendered without its
          // `$this.` prefix, which the match operator does not accept.
          [__display]: (ctx) => `${this[__display](ctx).replace(/^\$this\./, "")} @${n}@ ${operand[__display](ctx)}`
        });
      },
      startsWith(v) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), v);
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::starts_with",
          this,
          val2
        );
      },
      endsWith(v) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), v);
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::ends_with",
          this,
          val2
        );
      },
      len() {
        return databaseFunction(this[__ctx], t_exports.number(), "string::len", this);
      },
      join(separator, ...others) {
        const sep = intoWorkable(this[__ctx], t_exports.string(), separator);
        const workables = others.map(
          (p) => intoWorkable(this[__ctx], t_exports.string(), p)
        );
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::join",
          sep,
          this,
          ...workables
        );
      },
      // Core string functions
      capitalize() {
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::capitalize",
          this
        );
      },
      concat(...values) {
        const workables = values.map(
          (v) => intoWorkable(this[__ctx], t_exports.string(), v)
        );
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::concat",
          this,
          ...workables
        );
      },
      contains(v) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), v);
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::contains",
          this,
          val2
        );
      },
      lowercase() {
        return databaseFunction(this[__ctx], t_exports.string(), "string::lowercase", this);
      },
      uppercase() {
        return databaseFunction(this[__ctx], t_exports.string(), "string::uppercase", this);
      },
      trim() {
        return databaseFunction(this[__ctx], t_exports.string(), "string::trim", this);
      },
      repeat(n) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), n);
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::repeat",
          this,
          val2
        );
      },
      replace(from, to) {
        const f = intoWorkable(this[__ctx], t_exports.string(), from);
        const toVal = intoWorkable(this[__ctx], t_exports.string(), to);
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::replace",
          this,
          f,
          toVal
        );
      },
      reverse() {
        return databaseFunction(this[__ctx], t_exports.string(), "string::reverse", this);
      },
      slice(start, length) {
        const s = intoWorkable(this[__ctx], t_exports.number(), start);
        const l = intoWorkable(this[__ctx], t_exports.number(), length);
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::slice",
          this,
          s,
          l
        );
      },
      slug() {
        return databaseFunction(this[__ctx], t_exports.string(), "string::slug", this);
      },
      split(delimiter) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), delimiter);
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.string()),
          "string::split",
          this,
          val2
        );
      },
      words() {
        return databaseFunction(
          this[__ctx],
          t_exports.array(t_exports.string()),
          "string::words",
          this
        );
      },
      matches(pattern) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), pattern);
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::matches",
          this,
          val2
        );
      },
      // Distance functions
      distanceDamerauLevenshtein(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::distance::damerau_levenshtein",
          this,
          val2
        );
      },
      distanceNormalizedDamerauLevenshtein(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::distance::normalized_damerau_levenshtein",
          this,
          val2
        );
      },
      distanceHamming(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::distance::hamming",
          this,
          val2
        );
      },
      distanceLevenshtein(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::distance::levenshtein",
          this,
          val2
        );
      },
      distanceNormalizedLevenshtein(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::distance::normalized_levenshtein",
          this,
          val2
        );
      },
      distanceOsa(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::distance::osa",
          this,
          val2
        );
      },
      // HTML functions
      htmlEncode() {
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::html::encode",
          this
        );
      },
      htmlSanitize() {
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::html::sanitize",
          this
        );
      },
      // Validation functions (is_*)
      isAlphanum() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_alphanum", this);
      },
      isAlpha() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_alpha", this);
      },
      isAscii() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_ascii", this);
      },
      isDatetime(format) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), format);
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::is_datetime",
          this,
          val2
        );
      },
      isDomain() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_domain", this);
      },
      isEmail() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_email", this);
      },
      isHexadecimal() {
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::is_hexadecimal",
          this
        );
      },
      isIp() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_ip", this);
      },
      isIpv4() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_ipv4", this);
      },
      isIpv6() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_ipv6", this);
      },
      isLatitude() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_latitude", this);
      },
      isLongitude() {
        return databaseFunction(
          this[__ctx],
          t_exports.bool(),
          "string::is_longitude",
          this
        );
      },
      isNumeric() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_numeric", this);
      },
      isRecord() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_record", this);
      },
      isSemver() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_semver", this);
      },
      isUlid() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_ulid", this);
      },
      isUrl() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_url", this);
      },
      isUuid() {
        return databaseFunction(this[__ctx], t_exports.bool(), "string::is_uuid", this);
      },
      // Semver functions
      semverCompare(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::semver::compare",
          this,
          val2
        );
      },
      semverMajor() {
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::semver::major",
          this
        );
      },
      semverMinor() {
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::semver::minor",
          this
        );
      },
      semverPatch() {
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::semver::patch",
          this
        );
      },
      semverIncMajor() {
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::semver::inc::major",
          this
        );
      },
      semverIncMinor() {
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::semver::inc::minor",
          this
        );
      },
      semverIncPatch() {
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::semver::inc::patch",
          this
        );
      },
      semverSetMajor(v) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), v);
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::semver::set::major",
          this,
          val2
        );
      },
      semverSetMinor(v) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), v);
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::semver::set::minor",
          this,
          val2
        );
      },
      semverSetPatch(v) {
        const val2 = intoWorkable(this[__ctx], t_exports.number(), v);
        return databaseFunction(
          this[__ctx],
          t_exports.string(),
          "string::semver::set::patch",
          this,
          val2
        );
      },
      // Similarity functions
      similarityFuzzy(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::similarity::fuzzy",
          this,
          val2
        );
      },
      similarityJaro(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::similarity::jaro",
          this,
          val2
        );
      },
      similarityJaroWinkler(other) {
        const val2 = intoWorkable(this[__ctx], t_exports.string(), other);
        return databaseFunction(
          this[__ctx],
          t_exports.number(),
          "string::similarity::jaro_winkler",
          this,
          val2
        );
      }
    };
  }
});

// src/functions/types/index.ts
var init_types2 = __esm({
  "src/functions/types/index.ts"() {
    "use strict";
    init_any();
    init_array();
    init_date();
    init_graph();
    init_number();
    init_option();
    init_record();
    init_set();
    init_string();
  }
});

// src/functions/index.ts
function functionTable(typeName) {
  let table = tables.get(typeName);
  if (!table) {
    table = { ...functions10.any };
    if (typeName in functions10) {
      Object.assign(table, functions10[typeName]);
    }
    tables.set(typeName, table);
  }
  return table;
}
var functions10, tables;
var init_functions = __esm({
  "src/functions/index.ts"() {
    "use strict";
    init_types2();
    functions10 = {
      any: any_exports.functions,
      array: {
        ...array_exports.functions,
        ...array_exports.vectorFunctions
      },
      date: date_exports.functions,
      graph: graph_exports.functions,
      number: number_exports.functions,
      option: option_exports.functions,
      point: {},
      record: record_exports.functions,
      set: set_exports.functions,
      string: string_exports.functions
    };
    tables = /* @__PURE__ */ new Map();
  }
});

// src/utils/actionable.ts
function actionable(workable) {
  const table = functionTable(workable[__type].name);
  const bound2 = /* @__PURE__ */ new Map();
  return new Proxy(table, {
    get(target, prop) {
      if (typeof prop === "symbol") {
        return workable[prop];
      }
      if (prop in target) {
        let fn = bound2.get(prop);
        if (fn === void 0) {
          const unbound = target[prop];
          if (typeof unbound !== "function") {
            throw new OrmError(`Property ${prop} is not a function`);
          }
          fn = Object.assign(unbound.bind(workable), {
            valueOf: () => actionable(workableGet(workable, prop))
          });
          bound2.set(prop, fn);
        }
        return fn;
      }
      return actionable(workableGet(workable, prop));
    }
  });
}
var init_actionable = __esm({
  "src/utils/actionable.ts"() {
    "use strict";
    init_error();
    init_functions();
    init_workable();
  }
});

// src/schema/model-type.ts
var import_effect10, ModelType;
var init_model_type = __esm({
  "src/schema/model-type.ts"() {
    "use strict";
    import_effect10 = require("effect");
    init_types();
    init_effect_schema();
    init_model2();
    ModelType = class extends ObjectType {
      constructor(fields, model, tb, usesModelBase2) {
        super(fields);
        this.model = model;
        this.tb = tb;
        this.usesModelBase = usesModelBase2;
        this[MODEL_SCHEMA] = { tb, model, usesModelBase: usesModelBase2 };
      }
      model;
      tb;
      usesModelBase;
      [MODEL_SCHEMA];
      get effectSchema() {
        return super.effectSchema;
      }
      /** Decode a row into an instance of the linked class. */
      parse(value) {
        return super.parse(value);
      }
      /**
       * The row's Struct, decoded and then hydrated into an instance of the
       * linked class, by its static `hydrate()` when it has one. A written value is checked as a row: it need not be an
       * instance.
       */
      buildSchema() {
        const row = structOf(this.schema);
        const isRow = import_effect10.Schema.is(row);
        return row.pipe(
          import_effect10.Schema.decodeTo(
            guard(this, (value) => isRow(value)),
            {
              decode: import_effect10.SchemaGetter.transform(
                (value) => hydrateModelRow(this.model, this.tb, this.usesModelBase, value)
              ),
              encode: import_effect10.SchemaGetter.transform((value) => value)
            }
          )
        );
      }
    };
  }
});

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
var writtenRows;
var init_write_result = __esm({
  "src/query/write-result.ts"() {
    "use strict";
    init_error();
    init_model_type();
    init_types();
    writtenRows = /* @__PURE__ */ new WeakMap();
  }
});

// src/query/abstract.ts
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
var import_surrealdb15, Query, BoundQueryBase, modelOwners, PreparedQuery;
var init_abstract = __esm({
  "src/query/abstract.ts"() {
    "use strict";
    import_surrealdb15 = require("surrealdb");
    init_model2();
    init_utils();
    init_actionable();
    init_core();
    init_facade();
    init_request();
    init_statement();
    init_write_result();
    Query = class {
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
      validated(enabled2 = true) {
        return this.derive((next) => {
          next._validate = enabled2;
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
        const val2 = () => this.execute().then(
          (result) => Array.isArray(result) ? result.at(0) : result
        );
        const at3 = (index) => this.execute().then(
          (result) => Array.isArray(result) ? result.at(index) : void 0
        );
        return Object.assign(fn, { val: val2, at: at3 });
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
    BoundQueryBase = import_surrealdb15.BoundQuery;
    modelOwners = /* @__PURE__ */ new WeakMap();
    PreparedQuery = class extends BoundQueryBase {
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
  }
});

// src/query/defaults.ts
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
function resolve2(value) {
  return typeof value === "function" ? value() : value;
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function fillRecord(record2, defaults) {
  const filled = { ...record2 };
  for (const [field, value] of defaults) {
    if (filled[field] === void 0) filled[field] = resolve2(value);
  }
  return filled;
}
function fillData(data, defaults) {
  if (defaults.length === 0) return data;
  if (Array.isArray(data))
    return data.map(
      (row) => isPlainObject(row) ? fillRecord(row, defaults) : row
    );
  return isPlainObject(data) ? fillRecord(data, defaults) : data;
}
function renderData(data, ctx) {
  if (!containsExpr(data)) return ctx.var(data);
  if (Array.isArray(data))
    return `[${data.map((row) => renderData(row, ctx)).join(", ")}]`;
  const entries = Object.entries(data).filter(([, v]) => v !== void 0).map(([k, v]) => `${(0, import_surrealdb16.escapeIdent)(k)}: ${renderValue(v, ctx)}`);
  return `{ ${entries.join(", ")} }`;
}
function withDefaults(state, defaults) {
  if (defaults.length === 0) return state;
  const next = { ...state };
  const mode = state._modificationMode;
  if (mode === void 0 || mode === "set") {
    const set2 = { ...state._set };
    const covers = (key, field) => key === field || key.startsWith(`${field}.`);
    for (const [field, value] of defaults) {
      const present = Object.keys(set2).some((k) => covers(k, field)) || (state._unset ?? []).some((u) => covers(u, field));
      if (!present) set2[field] = resolve2(value);
    }
    if (Object.keys(set2).length > 0) next._set = set2;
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
        if (filled[index] === void 0) filled[index] = resolve2(value);
      }
      return [...filled, ...missing.map(([, v]) => resolve2(v))];
    })
  };
}
var import_surrealdb16, containsExpr;
var init_defaults = __esm({
  "src/query/defaults.ts"() {
    "use strict";
    import_surrealdb16 = require("surrealdb");
    init_types();
    init_utils2();
    containsExpr = (value) => Array.isArray(value) ? value.some(containsExpr) : isPlainObject(value) && Object.values(value).some((v) => v instanceof SurqlExpression);
  }
});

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
var init_modification_methods = __esm({
  "src/query/modification-methods.ts"() {
    "use strict";
    init_error();
    init_defaults();
    init_utils2();
  }
});

// src/query/validate-input.ts
function computedFieldsOf(orm, tb) {
  const schema = orm.tables[tb];
  return schema?.computedFields ?? [];
}
function implicitFieldsOf(orm, tb) {
  const schema = orm.tables[tb];
  const descriptor = descriptorOf(schema);
  if (descriptor)
    return Object.keys(descriptor.presence).filter(
      (key) => descriptor.presence[key]?.create !== "required"
    );
  return "from" in schema ? ["id", "in", "out"] : ["id"];
}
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
function validateWrite(orm, tb, schema, state, kind) {
  if (!(schema instanceof ObjectType)) return;
  if (hasDescriptor(orm.tables[tb]) && (state._content !== void 0 || state._replace !== void 0 || state._merge !== void 0))
    return;
  const computed = computedFieldsOf(orm, tb);
  const implicit = implicitFieldsOf(orm, tb);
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
var isPlainRecord;
var init_validate_input = __esm({
  "src/query/validate-input.ts"() {
    "use strict";
    init_descriptor_key();
    init_types();
    init_workable();
    init_validation();
    isPlainRecord = (value) => {
      if (typeof value !== "object" || value === null) return false;
      if (value instanceof SurqlExpression || isWorkable(value)) return false;
      const proto = Object.getPrototypeOf(value);
      return proto === Object.prototype || proto === null;
    };
  }
});

// src/query/object-filter.ts
function isPlainObject2(value) {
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
  if (!Array.isArray(value) || !value.every(isPlainObject2)) {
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
  const names2 = fieldNames(target);
  const out = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === void 0) continue;
    let condition;
    if (names2.has(key)) {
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
  if (isWorkable(value) || !isPlainObject2(value)) {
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
  if (!isPlainObject2(value)) {
    throw new OrmError(`"not" in a where object must be a filter object`);
  }
  const inner = group("AND", [value]);
  return inner ? prefixedFilter(ctx, "!", joiningFilter(ctx, "AND", inner)) : void 0;
}
function whereFromObject(row, input) {
  if (!isPlainObject2(input)) {
    throw new OrmError("where() expects a callback or a filter object");
  }
  return combine(row[__ctx], "AND", conditionsOf(row, input, false));
}
function orderFromObject(row, input, prefix = []) {
  if (!isPlainObject2(input)) {
    throw new OrmError("orderBy() expects a field, a callback or an object");
  }
  const names2 = fieldNames(row);
  const out = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === void 0) continue;
    if (!names2.has(key)) {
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
    } else if (isPlainObject2(value)) {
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
var OPERATORS;
var init_object_filter = __esm({
  "src/query/object-filter.ts"() {
    "use strict";
    init_error();
    init_filters();
    init_types();
    init_workable();
    OPERATORS = /* @__PURE__ */ new Set([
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
  }
});

// src/query/select.ts
function defaultFetchOf(orm, tables2) {
  const names2 = typeof tables2 === "string" ? [tables2] : tables2;
  const registry = orm.tables;
  const lists = names2.map((name2) => registry[name2]?.defaultFetch ?? []);
  if (lists.length === 0) return [];
  const [first, ...rest] = lists;
  return first.filter((path) => rest.every((list) => list.includes(path)));
}
function fetchedSubjectSchema(orm, tables2, paths) {
  return resolveFetchObject(resolveSubjectSchema(orm, tables2), paths, orm);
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
function resolveFetchObject(schema, paths, orm) {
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
    if (fieldType) resolved[head] = resolveFetchField(fieldType, tails, orm);
  }
  return schema instanceof ModelType ? new ModelType(resolved, schema.model, schema.tb, schema.usesModelBase) : new ObjectType(resolved);
}
function resolveFetchField(fieldType, tails, orm) {
  if (fieldType instanceof RecordType) {
    return resolveFetchRecord(fieldType, tails, orm);
  }
  if (fieldType instanceof UnionType) {
    return new UnionType(
      fieldType.schema.map(
        (member) => resolveFetchField(member, tails, orm)
      )
    );
  }
  if (fieldType instanceof OptionType) {
    return new OptionType(resolveFetchField(fieldType.schema, tails, orm));
  }
  if (fieldType instanceof ArrayType) {
    return resolveFetchArray(fieldType, tails, orm);
  }
  if (fieldType instanceof ObjectType && tails.length > 0) {
    return resolveFetchObject(fieldType, tails, orm);
  }
  return fieldType;
}
function resolveFetchRecord(fieldType, tails, orm) {
  const tb = fieldType.tb;
  if (typeof tb === "string") {
    return resolveFetchTable(tb, tails, orm);
  }
  if (!Array.isArray(tb)) return fieldType;
  return new UnionType(tb.map((table) => resolveFetchTable(table, tails, orm)));
}
function resolveFetchTable(tb, tails, orm) {
  const target = orm.tables[tb];
  if (!target) return new ObjectType({ id: new RecordType(tb) });
  return tails.length === 0 ? target.schema : resolveFetchObject(target.schema, tails, orm);
}
function resolveFetchArray(fieldType, tails, orm) {
  if (Array.isArray(fieldType.schema)) return fieldType;
  return new ArrayType(resolveFetchField(fieldType.schema, tails, orm));
}
var import_surrealdb17, SelectQuery;
var init_select = __esm({
  "src/query/select.ts"() {
    "use strict";
    import_surrealdb17 = require("surrealdb");
    init_error();
    init_descriptor_key();
    init_model_type();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_traversal();
    init_workable();
    init_abstract();
    init_object_filter();
    init_subject();
    init_utils2();
    SelectQuery = class extends Query {
      [__ctx];
      _only = false;
      tb;
      subject;
      constructor(orm, subject) {
        super();
        this[__ctx] = {
          orm,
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
        const fetch = defaultFetchOf(orm, this.tb);
        if (fetch.length > 0) {
          this._fetch = fetch;
          this._fetchResolvedType = fetchedSubjectSchema(orm, this.tb, fetch);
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
        const names2 = new Map(
          Object.keys(resolveSubjectSchema(this[__ctx].orm, this.tb).schema).map(
            (name2) => [(0, import_surrealdb17.escapeIdent)(name2), name2]
          )
        );
        const result = /* @__PURE__ */ new Map();
        for (const [alias, field] of this._entryFields) {
          if (!isFieldPath(field)) continue;
          const source = names2.get(field[__display](bare));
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
        const entry2 = sanitizeWorkable(workable);
        const fields = workable[__fields];
        const entryFields = fields ? Object.entries(fields) : void 0;
        return this.derive((next) => {
          const select = next;
          select._entry = entry2;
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
        let entry2;
        if (typeof field === "string") {
          entry2 = { field, direction, ...opts };
        } else {
          const workable = field(
            this.rowActionable(this.entry)
          );
          entry2 = {
            field: sanitizeWorkable(workable),
            direction,
            ...opts,
            hoist: !isFieldPath(workable)
          };
        }
        return this.derive((next) => {
          next._orderBy = [...next._orderBy ?? [], entry2];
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
        });
      }
      displaySubject(ctx) {
        if (typeof this.subject === "string")
          return ctx.var(new import_surrealdb17.Table(this.subject));
        if (Array.isArray(this.subject))
          return this.subject.map((name2) => ctx.var(new import_surrealdb17.Table(name2))).join(", ");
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
          fields.map(([alias], i) => `${exprs[i]} AS ${(0, import_surrealdb17.escapeIdent)(alias)}`).join(", "),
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
        const all = this.subject instanceof import_surrealdb17.RecordId ? `*, ${thing} AS id` : "*";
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
            ([key, field]) => isFieldPath(field) && field[__display](ctx) === (0, import_surrealdb17.escapeIdent)(key)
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
            for (const [alias, child2] of Object.entries(nested))
              visit(`${key}.${(0, import_surrealdb17.escapeIdent)(alias)}`, child2);
          }
        };
        for (const [alias, field] of this._entryFields)
          visit((0, import_surrealdb17.escapeIdent)(alias), field);
        return [...selected];
      }
      [__display](inp) {
        const grouped = this._groupBy !== void 0;
        const split2 = this._split !== void 0 && this._split.length > 0;
        const ctx = displayContext({
          ...inp,
          contextId: this[__ctx].id,
          bareRowsOf: grouped || split2 ? this[__ctx].id : void 0
        });
        const thing = this.displaySubject(ctx);
        const start = this._start !== void 0 ? ctx.var(this._start) : void 0;
        const limit = this._limit !== void 0 ? ctx.var(this._limit) : void 0;
        const hoisted = [];
        const orderBy = this.displayOrderBy(ctx, hoisted);
        const predicates = this.displayProjection(
          ctx,
          grouped || split2,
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
  }
});

// src/query/write-fetch.ts
function writeFetchPaths(orm, tb, ret, before) {
  if (ret !== void 0 && ret !== "after" && !(before && ret === "before")) {
    return [];
  }
  return defaultFetchOf(orm, tb);
}
function fetchedWriteRow(orm, row, paths) {
  if (paths.length === 0 || !(row instanceof ObjectType)) return row;
  return resolveFetchObject(row, paths, orm);
}
function displayFetchedWrite(query, only, paths) {
  if (paths.length === 0) return `(${query})`;
  const fetch = paths.map(escapeIdiomPath).join(", ");
  return `(SELECT * FROM ${only ? "ONLY " : ""}(${query}) FETCH ${fetch})`;
}
var init_write_fetch = __esm({
  "src/query/write-fetch.ts"() {
    "use strict";
    init_types();
    init_select();
    init_utils2();
  }
});

// src/query/create.ts
var import_surrealdb18, CreateQuery;
var init_create2 = __esm({
  "src/query/create.ts"() {
    "use strict";
    import_surrealdb18 = require("surrealdb");
    init_arguments();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_abstract();
    init_defaults();
    init_modification_methods();
    init_validate_input();
    init_write_fetch();
    CreateQuery = class extends Query {
      constructor(orm, tb, id) {
        super();
        this.tb = tb;
        this[__ctx] = {
          orm,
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
          const record2 = actionable({
            [__ctx]: this[__ctx],
            [__type]: this.schema,
            [__display]: ({ contextId }) => {
              return contextId === this[__ctx].id ? "$this" : "$parent";
            }
          });
          const inheritable = value(record2);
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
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
          const recordId = new import_surrealdb18.RecordId(this.tb, this._id);
          target = ctx.var(recordId);
        } else {
          target = ctx.var(new import_surrealdb18.Table(this.tb));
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
  }
});

// src/query/delete.ts
var import_surrealdb19, DeleteQuery;
var init_delete = __esm({
  "src/query/delete.ts"() {
    "use strict";
    import_surrealdb19 = require("surrealdb");
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_abstract();
    init_object_filter();
    init_subject();
    init_utils2();
    DeleteQuery = class extends Query {
      [__ctx];
      _only = false;
      _filter;
      _return;
      _timeout;
      tb;
      subject;
      constructor(orm, subject) {
        super();
        this[__ctx] = {
          orm,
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
        });
      }
      [__display](inp) {
        const ctx = displayContext({
          ...inp,
          contextId: this[__ctx].id
        });
        const thing = typeof this.subject === "string" ? ctx.var(new import_surrealdb19.Table(this.subject)) : isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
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
  }
});

// src/query/insert.ts
var import_surrealdb20, InsertQuery;
var init_insert = __esm({
  "src/query/insert.ts"() {
    "use strict";
    import_surrealdb20 = require("surrealdb");
    init_error();
    init_arguments();
    init_descriptor_key();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_validation();
    init_abstract();
    init_defaults();
    init_utils2();
    init_validate_input();
    init_write_fetch();
    InsertQuery = class extends Query {
      constructor(orm, tb, data) {
        super();
        this.tb = tb;
        this[__ctx] = {
          orm,
          id: /* @__PURE__ */ Symbol()
        };
        const table = orm.tables[tb];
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
        });
      }
      validateInput() {
        const schema = this.schema;
        if (!(schema instanceof ObjectType)) return;
        const orm = this[__ctx].orm;
        const options = {
          mode: "create",
          implicit: implicitFieldsOf(orm, this.tb),
          computed: computedFieldsOf(orm, this.tb)
        };
        const issues = [];
        if (hasDescriptor(orm.tables[this.tb])) {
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
        const table = ctx.var(new import_surrealdb20.Table(this.tb));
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
          ` (${filled.fields.map(import_surrealdb20.escapeIdent).join(", ")})`;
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
  }
});

// src/query/live.ts
function refuseSearchPredicate(condition, contextId) {
  const sql = condition[__display](displayContext({ contextId }));
  if (!SEARCH_OPERATOR.test(sql.replace(QUOTED, ""))) return;
  throw new OrmError(
    "A live query cannot filter by a full-text match or a KNN predicate, anywhere in the filter. SurrealDB accepts one, but at the top of the filter, alone or inside and(), or() and not(), it never causes a notification. Inside a subquery it did deliver on 3.2.3, but that is untested on other versions, so it is refused there too. Filter by a plain condition, or use select() and refetch when the table changes."
  );
}
function endOf(cause) {
  if (import_effect11.Cause.hasInterruptsOnly(cause)) return "quiet";
  const error = import_effect11.Cause.squash(cause);
  if (error instanceof import_surrealdb21.SurrealLiveClosedError) {
    if (error.reason === "killed") return "killed";
    if (error.reason === "disconnected") return "quiet";
    if ((error.cause instanceof import_surrealdb21.SurrealConnectionUnavailableError || error.cause instanceof import_surrealdb21.SurrealCallTerminatedError) && error.cause.reason === "closed")
      return "quiet";
  }
  if (error instanceof DOMException && error.name === "AbortError")
    return "quiet";
  return "failed";
}
function registerLive(plan2, decode3) {
  return import_effect11.Effect.gen(function* () {
    const db = yield* import_surrealdb21.Surreal;
    const decoder = decode3 === void 0 ? void 0 : decoderOf(decode3);
    if (plan2.managed !== void 0) {
      const { resource, fields } = plan2.managed;
      return decoder === void 0 ? yield* db.live(resource, fields) : yield* db.live(resource, { ...fields, decoder });
    }
    const [uuid2] = yield* db.query(plan2.query);
    if (!(uuid2 instanceof import_surrealdb21.Uuid)) {
      return yield* import_effect11.Effect.fail(
        new OrmError(
          `LIVE SELECT answered ${typeof uuid2}, not the id of a live query`
        )
      );
    }
    const id = (0, import_surrealdb21.LiveQueryId)(uuid2.toString());
    return decoder === void 0 ? yield* db.liveOf(id) : yield* db.liveOf(id, { decoder });
  });
}
var import_effect11, import_surrealdb21, SEARCH_OPERATOR, QUOTED, registerScoped, LiveSubscription, LiveQuery;
var init_live = __esm({
  "src/query/live.ts"() {
    "use strict";
    import_effect11 = require("effect");
    import_surrealdb21 = require("surrealdb");
    init_error();
    init_model2();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_abstract();
    init_object_filter();
    init_request();
    init_select();
    init_subject();
    init_utils2();
    SEARCH_OPERATOR = /@\d*(?:,?(?:AND|OR))?@|<\|/;
    QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|⟨[^⟩]*⟩/g;
    registerScoped = (plan2) => import_effect11.Effect.gen(function* () {
      const scope = yield* import_effect11.Scope.make();
      const handle = yield* registerLive(plan2).pipe(
        import_effect11.Scope.provide(scope),
        import_effect11.Effect.onError((cause) => import_effect11.Scope.close(scope, import_effect11.Exit.failCause(cause)))
      );
      const id = yield* handle.id.current;
      return { handle, scope, id };
    }).pipe(
      import_effect11.Effect.mapError(
        (error) => error instanceof import_surrealdb21.SurrealLiveClosedError && error.cause !== void 0 ? error.cause : error
      )
    );
    LiveSubscription = class {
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
        this.#followIds = managed ? import_effect11.Effect.runFork(
          import_effect11.Stream.runForEach(
            registration.handle.id.changes,
            (next) => import_effect11.Effect.sync(() => {
              this.#id = next;
            })
          ).pipe(import_effect11.Effect.ignore)
        ) : void 0;
      }
      managed;
      #id;
      #alive = true;
      #killed;
      #unlisten;
      #registration;
      /** Completed by {@link kill}, which ends every stream over the subscription. */
      #ended = import_effect11.Deferred.makeUnsafe();
      #followIds;
      #mapValue;
      /** The messages of `handle`'s events: no gap, and the end as the last message. */
      #messagesOf(observe) {
        const events = this.#registration.handle.events;
        const source = observe ? import_effect11.Stream.tap(
          events,
          (event) => import_effect11.Effect.sync(() => {
            if (event.action === "GAP") observe({ reason: "gap" });
          })
        ) : events;
        const changes2 = source.pipe(
          // A gap is a restart after a reconnect, not a change of a record.
          import_effect11.Stream.filter(
            (event) => event.action !== "GAP"
          ),
          import_effect11.Stream.mapEffect(
            (event) => import_effect11.Effect.try({
              try: () => ({
                action: event.action,
                recordId: event.id,
                value: this.#mapValue(event.value)
              }),
              catch: (error) => error
            })
          )
        );
        const ended2 = import_effect11.Stream.unwrap(
          import_effect11.Effect.sync(() => {
            this.#end();
            return import_effect11.Stream.empty;
          })
        );
        return import_effect11.Stream.concat(changes2, ended2).pipe(
          import_effect11.Stream.catchCause(
            (cause) => import_effect11.Stream.unwrap(
              import_effect11.Effect.sync(() => {
                if (!this.#alive) return import_effect11.Stream.empty;
                this.#end();
                const end = endOf(cause);
                if (end === "killed") return import_effect11.Stream.succeed({ action: "KILLED" });
                if (end === "quiet") return import_effect11.Stream.empty;
                return import_effect11.Stream.fail(import_effect11.Cause.squash(cause));
              })
            )
          ),
          import_effect11.Stream.interruptWhen(import_effect11.Deferred.await(this.#ended))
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
        return this.#alive ? this.#messagesOf() : import_effect11.Stream.empty;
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
        const fiber = import_effect11.Effect.runFork(
          import_effect11.Stream.runForEach(
            this.#messagesOf(observe),
            (message) => import_effect11.Effect.sync(() => {
              if (!stopped) handler(message);
            })
          )
        );
        fiber.addObserver((exit) => {
          if (stopped) return;
          if (import_effect11.Exit.isSuccess(exit)) {
            observe?.({ reason: "ended" });
            return;
          }
          if (import_effect11.Cause.hasInterruptsOnly(exit.cause)) return;
          const error = import_effect11.Cause.squash(exit.cause);
          if (observe) {
            observe({
              reason: error instanceof import_surrealdb21.SurrealLiveClosedError && error.reason === "overflow" ? "overflow" : "source",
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
          import_effect11.Effect.runFork(import_effect11.Fiber.interrupt(fiber));
        };
      }
      /** Async-iterate notifications: `for await (const msg of sub) { … }`. */
      [Symbol.asyncIterator]() {
        return import_effect11.Stream.toAsyncIterable(this.messages)[Symbol.asyncIterator]();
      }
      /** The subscription is over: it delivers nothing more. */
      #end() {
        if (!this.#alive) return;
        this.#alive = false;
        if (this.#followIds) import_effect11.Effect.runFork(import_effect11.Fiber.interrupt(this.#followIds));
        this.#unlisten?.();
        this.#unlisten = void 0;
      }
      /**
       * Kill the live subscription and stop receiving updates. It never rejects:
       * a query whose connection is gone has ended with it.
       */
      kill() {
        this.#end();
        import_effect11.Deferred.doneUnsafe(this.#ended, import_effect11.Exit.void);
        this.#killed ??= import_effect11.Effect.runPromise(
          import_effect11.Scope.close(this.#registration.scope, import_effect11.Exit.void).pipe(
            import_effect11.Effect.catchCause(() => import_effect11.Effect.void)
          )
        );
        return this.#killed;
      }
    };
    LiveQuery = class {
      [__ctx];
      _filter;
      _entry;
      _fetch;
      _fetchResolvedType;
      _diff = false;
      tb;
      subject;
      constructor(orm, subject) {
        this[__ctx] = {
          orm,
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
        const fetch = defaultFetchOf(orm, this.tb);
        if (fetch.length > 0) {
          this._fetch = fetch;
          this._fetchResolvedType = resolveFetchObject(
            resolveSubjectSchema(orm, this.tb),
            fetch,
            orm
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
        const entry2 = sanitizeWorkable(workable);
        return this.derive((next) => {
          next._entry = entry2;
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
          return ctx.var(new import_surrealdb21.Table(this.subject));
        if (this.isRecordSubject && typeof this.tb === "string")
          return ctx.var(new import_surrealdb21.Table(this.tb));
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
        return new import_surrealdb21.Table(this.subject);
      }
      /** The filter as a query of its own, with the variables it defines. */
      get managedFilter() {
        const filter = this._filter;
        if (!filter) return void 0;
        const ctx = displayContext({ contextId: this[__ctx].id });
        const text = filter[__display](ctx);
        return new import_surrealdb21.BoundQuery(text, ctx.variables);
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
          return { managed: void 0, query: new import_surrealdb21.BoundQuery(text, ctx.variables) };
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
        const entry2 = this.entry;
        const value = entry2.parse(raw);
        bindModelContexts(value, entry2, this[__ctx].orm);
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
        const register = import_effect11.Effect.suspend(() => registerScoped(this.plan()));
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
  }
});

// src/schema/ddl/table-ddl.ts
function patchTableDdl(schema, patch) {
  const next = Object.assign(
    Object.create(Object.getPrototypeOf(schema)),
    schema
  );
  const draft = { ...schema.ddl };
  patch(draft);
  next.ddl = draft;
  return next;
}
var init_table_ddl = __esm({
  "src/schema/ddl/table-ddl.ts"() {
    "use strict";
  }
});

// src/schema/edge.ts
var EdgeSchema;
var init_edge = __esm({
  "src/schema/edge.ts"() {
    "use strict";
    init_types();
    init_validation();
    init_table_ddl();
    init_descriptor_key();
    EdgeSchema = class {
      constructor(from, tb, to, _fields) {
        this.from = from;
        this.tb = tb;
        this.to = to;
        this._fields = _fields;
      }
      from;
      tb;
      to;
      _fields;
      /** Schema metadata used to generate `DEFINE TABLE … TYPE RELATION`. */
      ddl = {};
      /** The relation paths a select or write on this edge fetches by default; see {@link withFetch}. */
      defaultFetch = [];
      /**
       * Fetch these relations with every select on this edge and in what a RELATE
       * returns, as `TableSchema.withFetch` does for a table: `"in"`, `"out"`, or
       * a field of the edge that links a record.
       *
       * @example
       * ```ts
       * const wrote = edge("user", "wrote", "post", {}).withFetch("in");
       * ```
       */
      withFetch(...paths) {
        const next = Object.assign(
          Object.create(Object.getPrototypeOf(this)),
          this
        );
        next.defaultFetch = [
          .../* @__PURE__ */ new Set([...this.defaultFetch, ...paths])
        ];
        return next;
      }
      // An edge is immutable, so what it derives from its fields is built once.
      _fieldsCache;
      _schemaCache;
      get fields() {
        if (!this._fieldsCache) {
          this._fieldsCache = hasDescriptor(this) ? this._fields : {
            ...this._fields,
            ..."id" in this._fields ? {} : { id: t_exports.record(this.tb) },
            in: t_exports.record(this.from),
            out: t_exports.record(this.to)
          };
        }
        return this._fieldsCache;
      }
      type = void 0;
      get schema() {
        if (!this._schemaCache) this._schemaCache = t_exports.object(this.fields);
        return this._schemaCache;
      }
      /**
       * This edge as an Effect Schema: a Struct of its fields' Schemas, `id`,
       * `in` and `out` among them. Decoding a row gives what a select returns;
       * its type side is what {@link validate} checks.
       */
      get effectSchema() {
        return this.schema.effectSchema;
      }
      /** Type-guard that checks whether a value matches this edge's schema. */
      validate(value) {
        return this.schema.validate(value);
      }
      // -------------------------------------------------------------------------
      // Schema modifiers — see the note on TableSchema; each returns a clone.
      // -------------------------------------------------------------------------
      /** Enforce the declared fields, rejecting anything else. This is the default. */
      schemafull() {
        return patchTableDdl(this, (d) => {
          d.schemafull = true;
        });
      }
      /** Allow fields beyond those declared. */
      schemaless() {
        return patchTableDdl(this, (d) => {
          d.schemafull = false;
        });
      }
      /**
       * Reject edges whose `in` or `out` record does not exist (`ENFORCED`).
       *
       * Without this SurrealDB will happily create an edge pointing at nothing.
       */
      enforced() {
        return patchTableDdl(this, (d) => {
          d.enforced = true;
        });
      }
      /**
       * Set the edge table's `PERMISSIONS`: a SurrealQL clause as a string, or a
       * rule per operation, each `"full"`, `"none"`, SurrealQL, or a typed
       * condition built with `where()` over the edge's fields (`in` and `out`
       * included).
       */
      permissions(rules) {
        return patchTableDdl(this, (d) => {
          d.permissions = rules;
        });
      }
      /** Retain a change feed for `duration` (e.g. `"3d"`). */
      changefeed(duration2, includeOriginal = false) {
        return patchTableDdl(this, (d) => {
          d.changefeed = { duration: duration2, includeOriginal };
        });
      }
      /** Attach a `COMMENT` to the edge table. */
      comment(text) {
        return patchTableDdl(this, (d) => {
          d.comment = text;
        });
      }
      /**
       * Add an index.
       *
       * @param name - The index name
       * @param options - What to index and how
       */
      index(name2, options) {
        return patchTableDdl(this, (d) => {
          d.indexes = { ...d.indexes, [name2]: options };
        });
      }
      /**
       * Add an event.
       *
       * @param name - The event name
       * @param options - What fires it and what it does
       */
      event(name2, options) {
        return patchTableDdl(this, (d) => {
          d.events = { ...d.events, [name2]: options };
        });
      }
      safeParse(data, options = {}) {
        return safeParseWith(
          this.schema,
          data,
          options.mode ?? "create",
          this.tb,
          ["id", "in", "out"],
          []
        );
      }
      parse(data, options = {}) {
        const result = this.safeParse(data, options);
        if (!result.success) throwIfInvalid(result.error.issues, this.tb);
        return data;
      }
    };
  }
});

// src/query/relate.ts
function targetNames(type) {
  const row = type instanceof ArrayType ? type.schema : type;
  const record2 = row instanceof ObjectType ? row.schema.id : row;
  if (!(record2 instanceof RecordType) || !record2.tb) return [];
  return typeof record2.tb === "string" ? [record2.tb] : record2.tb;
}
function checkedEnd(edge, side, end) {
  if (!hasDescriptor(edge)) return end;
  if (isWorkable(end)) {
    const allowed = side === "in" ? edge.from : edge.to;
    const tables2 = typeof allowed === "string" ? [allowed] : allowed;
    const actual = targetNames(end[__type]);
    if (!actual.length || tables2.length && actual.some((tb) => !tables2.includes(tb))) {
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
var import_surrealdb22, RelateQuery;
var init_relate = __esm({
  "src/query/relate.ts"() {
    "use strict";
    import_surrealdb22 = require("surrealdb");
    init_error();
    init_arguments();
    init_descriptor_key();
    init_edge();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_abstract();
    init_defaults();
    init_modification_methods();
    init_validate_input();
    init_write_fetch();
    RelateQuery = class extends Query {
      constructor(orm, edge, from, to) {
        super();
        this.edge = edge;
        this.from = from;
        this.to = to;
        const schema = orm.tables[edge];
        if (!(schema instanceof EdgeSchema))
          throw new OrmError(`"${edge}" is not an edge table`);
        this.from = checkedEnd(schema, "in", from);
        this.to = checkedEnd(schema, "out", to);
        this[__ctx] = {
          orm,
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
          const record2 = actionable({
            [__ctx]: this[__ctx],
            [__type]: this.schema,
            [__display]: ({ contextId }) => {
              return contextId === this[__ctx].id ? "$this" : "$parent";
            }
          });
          const inheritable = value(record2);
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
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
        const edgeTable = ctx.var(new import_surrealdb22.Table(this.edge));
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
  }
});

// src/query/update.ts
var import_surrealdb23, UpdateQuery;
var init_update = __esm({
  "src/query/update.ts"() {
    "use strict";
    import_surrealdb23 = require("surrealdb");
    init_arguments();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_abstract();
    init_modification_methods();
    init_object_filter();
    init_subject();
    init_utils2();
    init_validate_input();
    init_write_fetch();
    UpdateQuery = class extends Query {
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
      constructor(orm, subject) {
        super();
        this[__ctx] = {
          orm,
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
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
        const thing = typeof this.subject === "string" ? ctx.var(new import_surrealdb23.Table(this.subject)) : isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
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
  }
});

// src/query/upsert.ts
var import_surrealdb24, UpsertQuery;
var init_upsert = __esm({
  "src/query/upsert.ts"() {
    "use strict";
    import_surrealdb24 = require("surrealdb");
    init_arguments();
    init_create();
    init_types();
    init_actionable();
    init_display();
    init_inheritable();
    init_workable();
    init_abstract();
    init_modification_methods();
    init_subject();
    init_utils2();
    init_validate_input();
    init_write_fetch();
    UpsertQuery = class extends Query {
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
      constructor(orm, subject) {
        super();
        this[__ctx] = {
          orm,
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
      timeout(duration2) {
        return this.derive((next) => {
          next._timeout = duration2;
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
        const thing = typeof this.subject === "string" ? ctx.var(new import_surrealdb24.Table(this.subject)) : isWorkable(this.subject) ? this.subject[__display](ctx) : ctx.var(this.subject);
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
  }
});

// src/schema/ddl/ownership.ts
function requireLocal(schema) {
  if (hasDescriptor(schema) || "owner" in schema.ddl)
    throw new OrmError(
      `Table "${schema.tb}" is owned by SurrealKit. Apply its schema with SurrealKit or convert the complete document before using ORM migrations.`
    );
}
function requireLocalDefinitions(definitions2) {
  for (const definition of definitions2)
    if ("tb" in definition) requireLocal(definition);
}
var init_ownership = __esm({
  "src/schema/ddl/ownership.ts"() {
    "use strict";
    init_error();
    init_descriptor_key();
  }
});

// src/schema/lookup.ts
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
var asArray;
var init_lookup = __esm({
  "src/schema/lookup.ts"() {
    "use strict";
    init_edge();
    asArray = (x) => typeof x === "string" ? [x] : x;
  }
});

// src/schema/table.ts
var import_surrealdb25, MODEL_HELPER_FIELDS, TableSchema;
var init_table = __esm({
  "src/schema/table.ts"() {
    "use strict";
    import_surrealdb25 = require("surrealdb");
    init_error();
    init_types();
    init_classes();
    init_utils();
    init_actionable();
    init_model();
    init_validation();
    init_ownership();
    init_table_ddl();
    init_model2();
    init_model_type();
    MODEL_HELPER_FIELDS = ["$orm", "select", "update", "delete"];
    TableSchema = class _TableSchema {
      constructor(tb, _fields, _modelClass, _computed = {}) {
        this.tb = tb;
        this._fields = _fields;
        this._modelClass = _modelClass;
        this._computed = _computed;
        if (_modelClass) registerModelClass(_modelClass);
      }
      tb;
      _fields;
      _modelClass;
      _computed;
      /**
       * The class bound to the table, by `table(tb, fields, Class)` or
       * {@link attach}, if any. Rows read from the table are its instances.
       */
      get attachedModel() {
        return this._modelClass;
      }
      /** Schema metadata used to generate `DEFINE TABLE`. */
      ddl = {};
      /** The relation paths a select on this table fetches by default; see {@link withFetch}. */
      defaultFetch = [];
      /**
       * Fetch these relations with every select on this table: a select returns the
       * records they reach in place of their ids, and its result type says so, as
       * if `.fetch(...paths)` were called on it. A nested path (`"author.org"`)
       * fetches each record along it. Writes keep taking record ids.
       *
       * A live query on the table fetches them too, and so does what a `create`,
       * `update`, `upsert`, `insert` or `relate` returns: SurrealDB 3 has no
       * `FETCH` on a write, so the write is selected from with one.
       *
       * A query adds to them with `.fetch()` and drops them with `.withoutFetch()`.
       * A `.where()` sees the stored record, with its links as ids, because
       * SurrealDB filters before it fetches.
       *
       * @example
       * ```ts
       * const comment = table("comment", {
       *   content: t.string(),
       *   author: t.record("user"),
       * }).withFetch("author");
       *
       * const comments = await db.select("comment"); // each `author` is a user
       * ```
       */
      withFetch(...paths) {
        const next = Object.assign(
          Object.create(Object.getPrototypeOf(this)),
          this
        );
        next.defaultFetch = [
          .../* @__PURE__ */ new Set([...this.defaultFetch, ...paths])
        ];
        return next;
      }
      /**
       * Add a computed field: a read-only field whose value SurrealDB derives from
       * an expression each time the record is read (`DEFINE FIELD … COMPUTED`,
       * SurrealDB 3.0+). It is part of the row type returned by selects, but cannot
       * be written: it is left out of the input types of `create`, `update`,
       * `upsert`, `insert` and `relate`.
       *
       * The field must exist in the database before it can be read. The migrator
       * and `generateSchema` define it with the table's other fields, after them;
       * {@link Orm.defineComputed} defines it on its own.
       *
       * @param name - The field name.
       * @param type - The type of the computed value.
       * @param expression - Builds the expression from the row and the ORM, or is
       * raw SurrealQL from `expr()`, for an expression the builder cannot write.
       *
       * @example
       * ```ts
       * const user = table("user", { name: t.string() }).computed(
       *   "postCount",
       *   t.number(),
       *   (user, db) =>
       *     db
       *       .select("post")
       *       .where((p) => p.author.eq(user.id))
       *       .return((p) => p.id)
       *       .wrap()
       *       .len(),
       * );
       *
       * const member = table("member", { grants: t.array(t.string()) }).computed(
       *   "permissions",
       *   t.array(t.string()),
       *   expr("array::distinct($this.grants)"),
       * );
       * ```
       */
      computed(name2, type, expression) {
        if (this._modelClass && usesModelBase(this._modelClass) && MODEL_HELPER_FIELDS.includes(name2)) {
          throw new OrmError(
            `Field "${name2}" is reserved for model helpers on table "${this.tb}"`
          );
        }
        if (name2 === "id" || name2 in this._fields || name2 in this._computed) {
          throw new OrmError(
            `Field "${name2}" is already defined on table "${this.tb}"`
          );
        }
        const next = new _TableSchema(
          this.tb,
          { ...this._fields, [name2]: type },
          this._modelClass,
          {
            ...this._computed,
            [name2]: { type, expression }
          }
        );
        next.ddl = this.ddl;
        next.defaultFetch = this.defaultFetch;
        return next;
      }
      /** The names of this table's computed fields. */
      get computedFields() {
        return Object.keys(this._computed);
      }
      /**
       * The SurrealQL each computed field derives its value from, by name. An
       * `expr()` is its own text; an expression of the query builder is rendered
       * against `orm`, parenthesised, with its values inlined, because a `DEFINE`
       * statement cannot take parameters.
       *
       * @param orm - The ORM a builder expression is built against.
       */
      // biome-ignore lint/suspicious/noExplicitAny: accepts an ORM over any tables
      computedExpressions(orm) {
        return Object.entries(this._computed).map(([name2, def]) => {
          if (def.expression instanceof SurqlExpression) {
            return [name2, def.expression.sql.trim()];
          }
          const id = /* @__PURE__ */ Symbol();
          const row = actionable({
            [__ctx]: { orm, id },
            [__type]: this.schema,
            [__display]: ({ contextId }) => contextId === id ? "$this" : "$parent"
          });
          try {
            const expression = def.expression(row, orm);
            const sql = expression[__display](
              displayContext({ var: inlineValue, variables: {}, contextId: id })
            );
            return [name2, `(${sql})`];
          } catch (cause) {
            if (cause instanceof OrmError) throw cause;
            throw new OrmError(
              `The computed field "${this.tb}.${name2}" could not be rendered against the tables ${Object.keys(orm.tables).join(", ")}: does it query one they leave out? (${cause instanceof Error ? cause.message : String(cause)})`
            );
          }
        });
      }
      /**
       * Render a `DEFINE FIELD OVERWRITE … COMPUTED …` statement for each computed
       * field, from {@link TableSchema.computedExpressions}.
       *
       * @param orm - The ORM the expressions are built against.
       */
      // biome-ignore lint/suspicious/noExplicitAny: accepts an ORM over any tables
      computedStatements(orm) {
        requireLocal(this);
        return this.computedExpressions(orm).map(
          ([name2, sql]) => `DEFINE FIELD OVERWRITE ${(0, import_surrealdb25.escapeIdent)(name2)} ON TABLE ${(0, import_surrealdb25.escapeIdent)(this.tb)} COMPUTED ${sql}`
        );
      }
      // A table is immutable (`computed()` returns a new one), so what it derives
      // from its fields is built once. Rebuilding it on every access made each
      // query rebuild a whole object type per property lookup.
      _fieldsCache;
      _schemaCache;
      get fields() {
        if (!this._fieldsCache) {
          this._fieldsCache = {
            ...this._fields,
            ..."id" in this._fields ? {} : { id: t_exports.record(this.tb) }
          };
        }
        return this._fieldsCache;
      }
      type = void 0;
      get schema() {
        if (!this._schemaCache) {
          this._schemaCache = this._modelClass ? new ModelType(
            this.fields,
            this._modelClass,
            this.tb,
            usesModelBase(this._modelClass)
          ) : t_exports.object(this.fields);
        }
        return this._schemaCache;
      }
      /**
       * A base class for a model of this table. Extend it with the model's own
       * methods and statics and bind the subclass with {@link attach}. Its
       * instances read through an ORM can `select()`, `update()` and `delete()`
       * themselves and reach the ORM as `$orm`; `db.model(tb)` gives the class with
       * its static queries bound to that ORM.
       *
       * @example
       * ```ts
       * const user = table("user", { name: t.string() });
       * class User extends user.model() {
       *   rename(name: string) {
       *     return this.update().set({ name });
       *   }
       * }
       * const db = orm(surreal, user.attach(User));
       * const Users = db.model("user");
       * const [ada] = await Users.select().where({ name: "Ada" });
       * await ada?.rename("Ada Lovelace");
       * ```
       */
      model() {
        return createModelClass();
      }
      /**
       * This table with `model` bound to it: a subclass of {@link model}'s base.
       * Rows read from it are instances of `model`, built by its static
       * `hydrate()` when it has one. The table's fields, computed fields,
       * definition and default fetch are kept.
       */
      attach(model) {
        for (const field of MODEL_HELPER_FIELDS) {
          if (field in this._fields || field in this._computed) {
            throw new OrmError(
              `Cannot attach a model to table "${this.tb}": field "${field}" is reserved for model helpers`
            );
          }
        }
        if (!usesModelBase(model)) {
          throw new OrmError(
            "attach() requires a class extending the base returned by table.model()"
          );
        }
        const attached = new _TableSchema(
          this.tb,
          this._fields,
          model,
          this._computed
        );
        attached.ddl = this.ddl;
        attached.defaultFetch = this.defaultFetch;
        return attached;
      }
      /**
       * This table as an Effect Schema: a Struct of its fields' Schemas, each
       * given by its value type. Decoding a row gives what a select returns (an
       * instance of the linked class, for a table linked to one); its type side
       * is what {@link validate} checks.
       */
      get effectSchema() {
        return this.schema.effectSchema;
      }
      /** Type-guard that checks whether a value matches this table's schema. */
      validate(value) {
        return this.schema.validate(value);
      }
      safeParse(data, options = {}) {
        const mode = options.mode ?? "create";
        const result = safeParseWith(
          this.schema,
          data,
          mode,
          this.tb,
          ["id"],
          this.computedFields
        );
        if (result.success && mode === "row" && this._modelClass) {
          return {
            success: true,
            data: hydrateModelRow(
              this._modelClass,
              this.tb,
              usesModelBase(this._modelClass),
              result.data
            )
          };
        }
        return result;
      }
      parse(data, options = {}) {
        const result = this.safeParse(data, options);
        if (!result.success) throw result.error;
        return result.data;
      }
      // -------------------------------------------------------------------------
      // Schema modifiers
      //
      // As with the field modifiers, each returns a clone rather than mutating —
      // a table definition is routinely shared between several `orm()` instances.
      // -------------------------------------------------------------------------
      /** Enforce the declared fields, rejecting anything else. This is the default. */
      schemafull() {
        return patchTableDdl(this, (d) => {
          d.schemafull = true;
        });
      }
      /** Allow fields beyond those declared. */
      schemaless() {
        return patchTableDdl(this, (d) => {
          d.schemafull = false;
        });
      }
      /** Discard every record written to this table (`DROP`). */
      drop() {
        return patchTableDdl(this, (d) => {
          d.drop = true;
        });
      }
      /**
       * Set the table's `PERMISSIONS`: a SurrealQL clause as a string, or a rule per
       * operation. A rule is `"full"`, `"none"`, SurrealQL, or a typed condition
       * built with `where()`, checked against this table's fields.
       *
       * An operation left out takes SurrealDB's default for a table, which is
       * `NONE`.
       *
       * @example
       * ```ts
       * table("post", { owner: t.record("user") }).permissions({
       *   select: "full",
       *   update: where((row, { auth }) => row.owner.eq(auth.id)),
       * });
       * ```
       */
      permissions(rules) {
        return patchTableDdl(this, (d) => {
          d.permissions = rules;
        });
      }
      /** Retain a change feed for `duration` (e.g. `"3d"`). */
      changefeed(duration2, includeOriginal = false) {
        return patchTableDdl(this, (d) => {
          d.changefeed = { duration: duration2, includeOriginal };
        });
      }
      /** Make this a computed view over another table (`AS SELECT …`). */
      view(selectStatement) {
        return patchTableDdl(this, (d) => {
          d.view = selectStatement;
        });
      }
      /** Attach a `COMMENT` to the table. */
      comment(text) {
        return patchTableDdl(this, (d) => {
          d.comment = text;
        });
      }
      /**
       * Add an index.
       *
       * @param name - The index name
       * @param options - What to index and how
       */
      index(name2, options) {
        return patchTableDdl(this, (d) => {
          d.indexes = { ...d.indexes, [name2]: options };
        });
      }
      /**
       * Add an event.
       *
       * @param name - The event name
       * @param options - What fires it and what it does
       */
      event(name2, options) {
        return patchTableDdl(this, (d) => {
          d.events = { ...d.events, [name2]: options };
        });
      }
    };
  }
});

// src/query/transaction.ts
var transaction_exports = {};
__export(transaction_exports, {
  Transaction: () => Transaction
});
var Transaction;
var init_transaction = __esm({
  "src/query/transaction.ts"() {
    "use strict";
    init_error();
    init_model2();
    init_orm();
    Transaction = class _Transaction extends Orm {
      constructor(handle, control, tables2, lookup, options = {}, _models) {
        super(handle, tables2, lookup, options);
        this._models = _models;
        this._handle = handle;
        this._control = control;
      }
      _models;
      _handle;
      _control;
      /** A record read through this transaction: it moves to the parent ORM on commit. */
      [registerModelContext](context) {
        if (this._models) registerTransactionModel(this._models, context);
      }
      /**
       * A handle on this same transaction in which every query is also bound to
       * `signal`. It commits and cancels the transaction just as this one does.
       *
       * Only queries are bound to the signal: `commit()` and `cancel()` are not, so
       * a request that is being abandoned cannot leave the outcome of a commit in
       * doubt.
       */
      withSignal(signal) {
        const bound2 = super.withSignal(signal);
        return new _Transaction(
          this._handle,
          this._control,
          this.tables,
          this.lookup,
          { validate: this.validation, request: bound2.request },
          this._models
        );
      }
      /** A handle on this same transaction with input validation switched on or off. */
      validated(enabled2 = true) {
        return new _Transaction(
          this._handle,
          this._control,
          this.tables,
          this.lookup,
          { validate: enabled2, request: this.request },
          this._models
        );
      }
      /**
       * Not available inside a transaction: a batch is itself an atomic
       * transaction, and transactions cannot be nested. Run the queries on the
       * transaction directly instead.
       */
      // biome-ignore lint/suspicious/noExplicitAny: mirrors the signature of Orm.batch
      batch(..._queries) {
        throw new OrmError(
          "batch() cannot be used inside a transaction: a batch is already atomic, and transactions cannot be nested. Run the queries on the transaction instead."
        );
      }
      /** Not available inside a transaction: transactions cannot be nested. */
      transaction() {
        throw new OrmError(
          "transaction() cannot be used inside a transaction: transactions cannot be nested."
        );
      }
      /**
       * Commit this transaction to the datastore, applying all changes.
       */
      commit() {
        return this._control.commit().then(
          () => {
            if (this._models) commitModelTransactionLifecycle(this._models);
          },
          (error) => {
            if (this._models) invalidateModelTransactionLifecycle(this._models);
            throw error;
          }
        );
      }
      /**
       * Cancel this transaction, discarding all changes.
       */
      cancel() {
        if (this._models) invalidateModelTransactionLifecycle(this._models);
        return this._control.cancel().then(() => void 0);
      }
    };
  }
});

// src/schema/orm.ts
function typeFromValue(value) {
  if (isWorkable(value)) return value[__type];
  if (value instanceof import_surrealdb26.RecordId) return t_exports.record(value.table.name);
  if (value instanceof Date) return t_exports.date();
  if (value instanceof import_surrealdb26.Duration) return t_exports.duration();
  if (value instanceof import_surrealdb26.Uuid) return t_exports.uuid();
  if (value instanceof import_surrealdb26.GeometryPoint) return t_exports.point();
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
function isSchemaMap(value) {
  return typeof value === "object" && value !== null && !(value instanceof TableSchema) && !(value instanceof EdgeSchema);
}
function ormOver(surreal, args) {
  const tables2 = args.length === 1 && isSchemaMap(args[0]) ? Object.values(args[0]) : args;
  const mapped = tables2.reduce((acc, table) => {
    acc[table.tb] = table;
    return acc;
  }, {});
  const lookup = createLookupFromSchemas(tables2);
  return new Orm(surreal, mapped, lookup);
}
var import_effect12, import_surrealdb26, modelCaches, Orm;
var init_orm = __esm({
  "src/schema/orm.ts"() {
    "use strict";
    import_effect12 = require("effect");
    import_surrealdb26 = require("surrealdb");
    init_error();
    init_api();
    init_batch();
    init_core();
    init_create2();
    init_delete();
    init_facade();
    init_insert();
    init_live();
    init_relate();
    init_request();
    init_select();
    init_statement();
    init_update();
    init_upsert();
    init_types();
    init_utils();
    init_actionable();
    init_validation();
    init_arguments();
    init_ownership();
    init_descriptor_key();
    init_edge();
    init_lookup();
    init_model2();
    init_table();
    modelCaches = /* @__PURE__ */ new WeakMap();
    Orm = class _Orm {
      constructor(surreal, tables2, lookup, options = {}) {
        this.surreal = surreal;
        this.tables = tables2;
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
        let cache2 = modelCaches.get(this);
        if (!cache2) {
          cache2 = /* @__PURE__ */ new Map();
          modelCaches.set(this, cache2);
        }
        const cached = cache2.get(tb);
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
        cache2.set(tb, model);
        return model;
      }
      validated(enabled2 = true) {
        return new _Orm(this.surreal, this.tables, this.lookup, {
          validate: enabled2,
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
        if (value instanceof import_surrealdb26.RecordId) {
          const table = source[value.table.name];
          if (table) checked = recordFor(table, value);
        } else if (value && typeof value === "object" && !isWorkable(value) && "id" in value && value.id instanceof import_surrealdb26.RecordId) {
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
      defineComputed(...tables2) {
        const names2 = tables2.length > 0 ? tables2 : Object.keys(this.tables);
        const statements2 = names2.flatMap((name2) => {
          const schema = this.tables[name2];
          if (schema) requireLocal(schema);
          return schema instanceof TableSchema ? schema.computedStatements(this) : [];
        });
        if (statements2.length === 0) return Promise.resolve();
        const text = `${statements2.join(";\n")};`;
        return runFacade(
          this.surreal,
          this.request,
          (port) => executeText(text, port, {})
        );
      }
      // Method
      select(tb, ...keys) {
        if (tb instanceof import_surrealdb26.RecordId) {
          return new SelectQuery(this, recordFor(this.tables[tb.table.name], tb));
        }
        if (tb instanceof import_surrealdb26.RecordIdRange)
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
        if (tb instanceof import_surrealdb26.RecordId) {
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
        if (tb instanceof import_surrealdb26.RecordId) {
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
        if (tb instanceof import_surrealdb26.RecordId) {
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
        if (tb instanceof import_surrealdb26.RecordId) {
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
          ).pipe(import_effect12.Effect.provideService(modelOwner, this))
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
        return Promise.resolve().then(() => (init_transaction(), transaction_exports)).then(({ Transaction: Tx }) => {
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
  }
});

// src/cli.ts
var import_effect22 = require("effect");

// src/cli/index.ts
var import_node_fs2 = require("fs");
var import_promises = require("fs/promises");
var import_node_util = require("util");
var import_effect21 = require("effect");
var import_surrealdb34 = require("surrealdb");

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
function canonicalise(statement2) {
  let result = statement2.trim().replace(/;$/, "");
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
function unwrapThen(statement2) {
  const start = statement2.search(/\bTHEN\s+\(/);
  if (start === -1) return statement2;
  const open = statement2.indexOf("(", start);
  const close = matchParen(statement2, open);
  if (close === -1) return statement2;
  return statement2.slice(0, open) + statement2.slice(open + 1, close) + statement2.slice(close + 1);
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
function extractTrailingClauses(statement2) {
  const comment = statement2.match(/\sCOMMENT\s+('[^']*'|"[^"]*")/i);
  const permissions = statement2.match(
    /\sPERMISSIONS\s+(?=(?:FULL|NONE|FOR|WHERE)\b)(.+?)(?=\sCOMMENT\s|$)/i
  );
  let body = statement2;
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
function normaliseTypeClause(statement2) {
  const start = statement2.search(/\bTYPE\s+/i);
  if (start === -1) return statement2;
  const typeStart = start + statement2.slice(start).match(/\bTYPE\s+/i)[0].length;
  const rest = statement2.slice(typeStart);
  const end = rest.search(AFTER_TYPE);
  const expression = end === -1 ? rest : rest.slice(0, end);
  const trailing = end === -1 ? "" : rest.slice(end);
  return statement2.slice(0, typeStart) + normaliseTypeExpression(expression) + trailing;
}

// src/migrator/diff.ts
init_error();

// src/schema/ddl/computed.ts
init_error();
init_orm();

// src/schema/ddl/syntax.ts
var import_surrealdb27 = require("surrealdb");
var PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;
function ident(name2) {
  return PLAIN.test(name2) ? name2 : (0, import_surrealdb27.escapeIdent)(name2);
}
function fieldPath(path) {
  return path.split(".").map((segment) => {
    let name2 = segment;
    let wildcards = "";
    while (name2.endsWith("[*]")) {
      name2 = name2.slice(0, -3);
      wildcards += "[*]";
    }
    return ident(name2) + wildcards;
  }).join(".");
}
function quote(value, mark = "'") {
  const text = value.replaceAll("\\", "\\\\");
  if (mark === "'" && value.includes("'") && !value.includes('"')) {
    return `"${text}"`;
  }
  return `${mark}${text.split(mark).join(`\\${mark}`)}${mark}`;
}

// src/schema/ddl/computed.ts
var unsent = new Proxy(
  {},
  {
    get: (_, key) => (
      // Not a thenable, so nothing mistakes it for a promise.
      key === "then" ? void 0 : () => {
        throw new OrmError(
          `A computed field's expression is rendered into its DEFINE FIELD statement and cannot run a query (it called ${String(key)}).`
        );
      }
    )
  }
);
function computedFields(schema, options = {}) {
  if (!("computedExpressions" in schema) || schema.computedFields.length === 0) {
    return [];
  }
  const orm = options.orm ?? renderingOrm(schema, options);
  return schema.computedExpressions(orm).map(([name2, expression]) => ({
    name: name2,
    sql: defineComputedField(schema.tb, name2, expression, options.overwrite)
  }));
}
function defineComputedField(tb, name2, expression, overwrite = false) {
  return `DEFINE FIELD ${overwrite ? "OVERWRITE " : ""}${ident(name2)} ON TABLE ${ident(tb)} COMPUTED ${expression};`;
}
function renderingOrm(schema, options) {
  return renderingOrmOver(
    Object.values({ ...options.tables ?? {}, [schema.tb]: schema }).filter(
      (table) => "fields" in table
    )
  );
}
function renderingOrmOver(tables2) {
  return ormOver(unsent, tables2);
}

// src/schema/ddl/define.ts
init_edge();

// src/schema/ddl/event-ddl.ts
function defineEvent(tableName, event, options = {}) {
  const parts = ["DEFINE EVENT"];
  if (options.overwrite) parts.push("OVERWRITE");
  parts.push(ident(event.name), "ON TABLE", ident(tableName));
  parts.push("WHEN", buildWhen(event));
  parts.push("THEN", wrapThen(event.body));
  if (event.comment) {
    parts.push("COMMENT", quote(event.comment));
  }
  return `${parts.join(" ")};`;
}
function buildWhen(event) {
  const triggers = event.on ? Array.isArray(event.on) ? event.on : [event.on] : [];
  const guard3 = triggers.length ? triggers.map((op) => `$event = "${op}"`).join(" OR ") : null;
  if (guard3 && event.when) {
    const left = triggers.length > 1 ? `(${guard3})` : guard3;
    const right = hasTopLevelOr(event.when) ? `(${event.when})` : event.when;
    return `${left} AND ${right}`;
  }
  return guard3 ?? event.when ?? "true";
}
function hasTopLevelOr(condition) {
  let masked = condition;
  let previous;
  do {
    previous = masked;
    masked = masked.replace(
      /\([^()]*\)|'[^']*'|"[^"]*"/g,
      (m) => " ".repeat(m.length)
    );
  } while (masked !== previous);
  return masked.search(/\bOR\b/i) !== -1;
}
function wrapThen(body) {
  const trimmed = body.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) return trimmed;
  if (trimmed.includes(";") || /\b(FOR|IF|LET)\b/.test(trimmed)) {
    return `{ ${trimmed} }`;
  }
  return trimmed;
}

// src/schema/ddl/flatten.ts
init_classes();
function flattenFields(fields) {
  const flat = [];
  for (const [name2, type] of Object.entries(fields)) {
    collect2(name2, type, flat);
  }
  return flat;
}
function collect2(path, type, into) {
  into.push({ name: path, type, ddl: type.ddl });
  const nested = nestedObject(type);
  if (!nested) return;
  const prefix = path + "[*]".repeat(collectionDepth(type));
  for (const [key, child2] of Object.entries(
    nested.schema
  )) {
    collect2(`${prefix}.${key}`, child2, into);
  }
}
function nestedObject(type) {
  const inner = unwrap(type);
  return inner instanceof ObjectType ? inner : null;
}
function unwrap(type) {
  if (type instanceof OptionType) return unwrap(type.schema);
  if (type instanceof SetType) return unwrap(type.schema);
  if (type instanceof ArrayType) {
    const schema = type.schema;
    if (Array.isArray(schema)) return type;
    return unwrap(schema);
  }
  return type;
}
function collectionDepth(type) {
  if (type instanceof OptionType) return collectionDepth(type.schema);
  if (type instanceof SetType)
    return 1 + collectionDepth(type.schema);
  if (type instanceof ArrayType && !Array.isArray(type.schema)) {
    return 1 + collectionDepth(type.schema);
  }
  return 0;
}

// src/schema/ddl/index-ddl.ts
var HNSW_DEFAULTS = {
  dist: "EUCLIDEAN",
  type: "F32",
  efc: 150,
  m: 12
};
var HNSW_FLOORS = { m: 2, efc: 1 };
function defineIndex(tableName, index, options = {}) {
  requireSingleColumn(index);
  requireHnswFloors(index);
  const parts = ["DEFINE INDEX"];
  if (options.overwrite) parts.push("OVERWRITE");
  parts.push(ident(index.name), "ON TABLE", ident(tableName));
  if (!index.count && index.fields?.length) {
    parts.push("FIELDS", index.fields.join(", "));
  }
  if (index.count) parts.push("COUNT");
  else if (index.hnsw) parts.push(...hnswClause(index.hnsw));
  else if (index.fulltext) {
    parts.push(...fulltextClause(index.name, index.fulltext));
  } else if (index.unique) parts.push("UNIQUE");
  if (index.concurrently) parts.push("CONCURRENTLY");
  if (index.comment) parts.push("COMMENT", quote(index.comment));
  return `${parts.join(" ")};`;
}
function requireSingleColumn(index) {
  const kind = index.fulltext ? "full-text" : index.hnsw ? "HNSW" : null;
  if (!kind) return;
  const count = index.fields?.length ?? 0;
  if (count <= 1) return;
  throw new Error(
    `Index '${index.name}' is ${kind} over ${count} columns. SurrealDB accepts exactly one column for these; define one index per column.`
  );
}
function requireHnswFloors(index) {
  const { hnsw } = index;
  if (!hnsw) return;
  const problems = [];
  const reasons = [];
  if (hnsw.m !== void 0 && !(hnsw.m >= HNSW_FLOORS.m)) {
    problems.push(`M must be at least ${HNSW_FLOORS.m}, got ${hnsw.m}`);
    reasons.push(
      "SurrealDB accepts M 1 and then grows its memory without limit."
    );
  }
  if (hnsw.efc !== void 0 && !(hnsw.efc >= HNSW_FLOORS.efc)) {
    problems.push(`EFC must be at least ${HNSW_FLOORS.efc}, got ${hnsw.efc}`);
    reasons.push(
      "EFC 0 was not seen to do that with a normal M, but it is refused as a precaution."
    );
  }
  if (problems.length === 0) return;
  throw new Error(
    `Index '${index.name}' is HNSW, but ${problems.join(" and ")}. ${reasons.join(" ")}`
  );
}
function fulltextClause(name2, fulltext) {
  const options = fulltext === true ? {} : fulltext;
  if (!options.analyzer) {
    throw new Error(
      `Index '${name2}' is full-text but names no analyzer. SurrealDB would fall back to one called 'like', which does not exist, so every write to the table would fail. Name one with \`fulltext: { analyzer: "\u2026" }\` and define it with analyzer().`
    );
  }
  const parts = ["FULLTEXT", "ANALYZER", options.analyzer];
  const bm25 = typeof options.bm25 === "object" ? options.bm25 : { k1: 1.2, b: 0.75 };
  parts.push(`BM25(${bm25.k1},${bm25.b})`);
  if (options.highlights) parts.push("HIGHLIGHTS");
  return parts;
}
function hnswClause(hnsw) {
  const m = hnsw.m ?? HNSW_DEFAULTS.m;
  return [
    "HNSW",
    "DIMENSION",
    String(hnsw.dimension),
    "DIST",
    hnsw.dist ?? HNSW_DEFAULTS.dist,
    "TYPE",
    hnsw.type ?? HNSW_DEFAULTS.type,
    "EFC",
    String(hnsw.efc ?? HNSW_DEFAULTS.efc),
    "M",
    String(m),
    "M0",
    String(hnsw.m0 ?? m * 2)
  ];
}

// src/schema/ddl/define.ts
init_ownership();

// src/schema/ddl/permissions.ts
var import_surrealdb28 = require("surrealdb");
init_error();
init_types();
init_utils();
init_actionable();

// src/schema/ddl/condition.ts
var JOIN = /^ (AND|OR) /;
function simplifyCondition(condition) {
  return simplify(condition.trim()).text;
}
function simplify(text) {
  const { operands, joins } = split(text);
  if (operands.length === 1) {
    const only = operands[0];
    return isWrapped(only) ? simplify(only.slice(1, -1).trim()) : { text: collapse(only) };
  }
  const parts = operands.map((operand) => {
    if (!isWrapped(operand)) return collapse(operand);
    const inner = simplify(operand.slice(1, -1).trim());
    if (!inner.join) return inner.text;
    const redundant = inner.join === "AND" || joins.every((j) => j === "OR");
    return redundant ? inner.text : `(${inner.text})`;
  });
  const mixed = joins.includes("AND") && joins.includes("OR");
  const joined = parts.map(
    (part, i) => i ? ` ${joins[i - 1]} ${part}` : part
  );
  return { text: joined.join(""), join: mixed ? "OR" : joins[0] };
}
function split(text) {
  const operands = [];
  const joins = [];
  let start = 0;
  for (const { i, char, depth } of unquoted(text)) {
    if (i < start || depth !== 0 || char !== " ") continue;
    const join2 = JOIN.exec(text.slice(i, i + 5));
    if (!join2) continue;
    operands.push(text.slice(start, i).trim());
    joins.push(join2[1]);
    start = i + join2[0].length;
  }
  operands.push(text.slice(start).trim());
  return { operands, joins };
}
function isWrapped(text) {
  return text.startsWith("(") && closing(text, 0) === text.length - 1;
}
function closing(text, open) {
  for (const { i, char, depth } of unquoted(text.slice(open))) {
    if (char === ")" && depth === 0) return open + i;
  }
  return -1;
}
function* unquoted(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (QUOTES.includes(char)) {
      i = endOfQuote(text, i);
      continue;
    }
    if (char === ")") depth--;
    yield { i, char, depth };
    if (char === "(") depth++;
  }
}
var QUOTES = ["'", '"', "`"];
function endOfQuote(text, open) {
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === text[open]) return i;
  }
  return text.length;
}
function collapse(text) {
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] !== "(" || text[i + 1] !== "(") continue;
    const outer = closing(text, i);
    if (outer !== -1 && closing(text, i + 1) === outer - 1) {
      return collapse(
        text.slice(0, i) + text.slice(i + 1, outer) + text.slice(outer + 1)
      );
    }
  }
  return text;
}

// src/schema/ddl/permissions.ts
var TABLE_OPERATIONS = [
  "select",
  "create",
  "update",
  "delete"
];
var FIELD_OPERATIONS = ["select", "create", "update"];
var SESSION = t_exports.object({
  ac: t_exports.option(t_exports.string()),
  db: t_exports.option(t_exports.string()),
  ns: t_exports.option(t_exports.string()),
  id: t_exports.uuid(),
  ip: t_exports.option(t_exports.string()),
  or: t_exports.option(t_exports.string()),
  rd: t_exports.option(t_exports.record()),
  tk: t_exports.option(t_exports.object({})),
  exp: t_exports.option(t_exports.int())
});
var WhereRule = class {
  constructor(build2, auth, related = []) {
    this.build = build2;
    this.auth = auth;
    this.related = related;
  }
  build;
  auth;
  related;
};
function isWhereRule(value) {
  return value instanceof WhereRule;
}
function variable(ctx, name2, type) {
  return actionable({
    [__ctx]: ctx,
    [__type]: type,
    [__display]: () => `$${name2}`
  });
}
function unavailable(scope, name2) {
  throw new OrmError(
    `$${name2} is not available in the permissions of a ${scope}: use it in a field's permissions`
  );
}
function literal2(value) {
  if (value instanceof import_surrealdb28.RecordId) return `(${value.toString()})`;
  return typeof value === "string" ? stringLiteral(value) : inlineValue(value);
}
function stringLiteral(value) {
  const quoted = JSON.stringify(value);
  if (value.includes("'")) return quoted;
  const body = quoted.slice(1, -1).replace(/\\\\|\\"/g, (pair) => pair === '\\"' ? '"' : pair);
  return `'${body}'`;
}
function renderWhere(rule, scope, env) {
  const tables2 = { ...env.tables };
  for (const table of [rule.auth, ...rule.related]) {
    if (table) tables2[table.tb] = table;
  }
  const id = /* @__PURE__ */ Symbol();
  const ctx = { orm: { tables: tables2 }, id };
  const row = actionable({
    [__ctx]: ctx,
    [__type]: tables2[env.tb]?.schema ?? t_exports.object({}),
    [__display]: () => "$this"
  });
  const field = (name2) => {
    const value = variable(ctx, name2, t_exports.any());
    return scope === "field" ? value : unavailable(scope, name2);
  };
  const variables = {
    auth: variable(
      ctx,
      "auth",
      rule.auth ? new RecordType(rule.auth.tb) : t_exports.object({})
    ),
    session: variable(ctx, "session", SESSION),
    token: variable(ctx, "token", t_exports.object({})),
    access: variable(ctx, "access", t_exports.option(t_exports.string())),
    // Lazily, so a table's rule is only refused when it reads one.
    get value() {
      return field("value");
    },
    get before() {
      return field("before");
    },
    get after() {
      return field("after");
    }
  };
  const condition = rule.build(
    row,
    variables
  );
  return simplifyCondition(
    condition[__display](
      displayContext({ var: literal2, variables: {}, contextId: id })
    )
  );
}
function guard2(rule) {
  const trimmed = rule.trim();
  if (/^(FULL|NONE)$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^WHERE\b/i.test(trimmed)) return trimmed;
  return `WHERE ${trimmed}`;
}
function renderPermissions(rules, scope, env) {
  if (typeof rules === "string") return `PERMISSIONS ${rules}`;
  const allowed = scope === "field" ? FIELD_OPERATIONS : TABLE_OPERATIONS;
  const clauses = [];
  for (const [operation, rule] of Object.entries(rules)) {
    if (rule === void 0) continue;
    if (!allowed.includes(operation)) {
      throw new OrmError(
        `A ${scope} has no ${operation} permission: use ${allowed.join(", ")}`
      );
    }
    const sql = isWhereRule(rule) ? `WHERE ${renderWhere(rule, scope, env)}` : guard2(rule);
    clauses.push(`FOR ${operation} ${sql}`);
  }
  return clauses.length ? `PERMISSIONS ${clauses.join(", ")}` : "";
}

// src/schema/ddl/print-type.ts
init_classes();
function printSurqlType(type, inline = false) {
  return printComposite(type, inline) ?? (type instanceof ObjectType && inline ? printObject(type) : null) ?? LEAF_TYPES.find(([cls]) => type instanceof cls)?.[1] ?? // GraphType and anything else added later: `any` is the only safe
  // fallback, and it is never wrong — just less precise than it could be.
  "any";
}
function printComposite(type, inline) {
  if (type instanceof OptionType) {
    return `option<${printSurqlType(type.schema, inline)}>`;
  }
  if (type instanceof SetType) {
    return `set<${printSurqlType(type.schema)}${bound(type.max)}>`;
  }
  if (type instanceof ArrayType) return printArray(type);
  if (type instanceof RecordType) {
    const tb = type.tb;
    if (tb === void 0) return "record";
    return `record<${(Array.isArray(tb) ? tb : [tb]).map(ident).join(" | ")}>`;
  }
  if (type instanceof GeometryType) {
    return type.kind ? `geometry<${type.kind}>` : "geometry";
  }
  if (type instanceof UnionType) return printMembers(type.schema, " | ");
  if (type instanceof LiteralType) {
    const value = type.value;
    return typeof value === "string" ? quote(value) : String(value);
  }
  return null;
}
function printArray(type) {
  const schema = type.schema;
  if (Array.isArray(schema)) return `[${printMembers(schema, ", ")}]`;
  return `array<${printSurqlType(schema)}${bound(type.max)}>`;
}
function printMembers(members, separator) {
  const printed = members.map((member) => printSurqlType(member, true));
  return (separator === " | " ? [...new Set(printed)] : printed).join(
    separator
  );
}
function printObject(type) {
  const fields = Object.entries(
    type.schema
  ).map(([key, field]) => `${ident(key)}: ${printSurqlType(field, true)}`);
  return `{ ${fields.join(", ")} }`;
}
function bound(max) {
  return max === void 0 ? "" : `, ${max}`;
}
var LEAF_TYPES = [
  [IntType, "int"],
  [FloatType, "float"],
  [DecimalType, "decimal"],
  [NumberType, "number"],
  [StringType, "string"],
  [BoolType, "bool"],
  [DateType, "datetime"],
  [UuidType, "uuid"],
  [DurationType, "duration"],
  [BytesType, "bytes"],
  [PointType, "geometry<point>"],
  [ObjectType, "object"],
  // SurrealDB has no `range<T>` — only a bare `range`.
  [RangeType, "range"],
  [NullType, "null"],
  [NoneType, "none"],
  [AnyType, "any"]
];

// src/schema/ddl/define.ts
function environment(tb, options, schema) {
  return {
    tb,
    tables: { ...options.tables, ...schema ? { [tb]: schema } : {} }
  };
}
function permissionsClause(rules, scope, tb, options, schema) {
  const clause = renderPermissions(
    rules,
    scope,
    environment(tb, options, schema)
  );
  return clause ? [clause] : [];
}
function defineField(tableName, field, options = {}) {
  const parts = ["DEFINE FIELD"];
  if (options.overwrite) parts.push("OVERWRITE");
  parts.push(fieldPath(field.name), "ON TABLE", ident(tableName));
  const ddl = field.ddl;
  parts.push("TYPE", printSurqlType(field.type));
  if (ddl.flexible) parts.push("FLEXIBLE");
  if (ddl.default !== void 0) {
    parts.push(
      ddl.default.always ? "DEFAULT ALWAYS" : "DEFAULT",
      literal3(ddl.default.value, ddl.default.expression)
    );
  }
  if (ddl.value !== void 0) parts.push("VALUE", ddl.value);
  if (ddl.computed !== void 0) parts.push("VALUE", `{ ${ddl.computed} }`);
  if (ddl.readonly) parts.push("READONLY");
  if (ddl.reference) {
    parts.push("REFERENCE");
    if (ddl.reference.onDelete) {
      parts.push("ON DELETE", ddl.reference.onDelete);
    }
  }
  if (ddl.assert?.length) {
    parts.push("ASSERT", joinAsserts(ddl.assert));
  }
  if (ddl.permissions) {
    parts.push(
      ...permissionsClause(ddl.permissions, "field", tableName, options)
    );
  }
  if (ddl.comment) parts.push("COMMENT", quote(ddl.comment, "'"));
  return `${parts.join(" ")};`;
}
function defineTable(schema, options = {}) {
  requireLocal(schema);
  const ddl = schema.ddl;
  const parts = ["DEFINE TABLE"];
  if (options.overwrite) parts.push("OVERWRITE");
  parts.push(ident(schema.tb));
  if (schema instanceof EdgeSchema) {
    parts.push(
      "TYPE RELATION IN",
      tableList(schema.from),
      "OUT",
      tableList(schema.to)
    );
    if (ddl.enforced) parts.push("ENFORCED");
  } else {
    parts.push("TYPE NORMAL");
  }
  if (ddl.drop) parts.push("DROP");
  parts.push(ddl.schemafull === false ? "SCHEMALESS" : "SCHEMAFULL");
  if (ddl.view) parts.push("AS", ddl.view);
  if (ddl.changefeed) {
    parts.push("CHANGEFEED", ddl.changefeed.duration);
    if (ddl.changefeed.includeOriginal) parts.push("INCLUDE ORIGINAL");
  }
  if (ddl.permissions) {
    parts.push(
      ...permissionsClause(
        ddl.permissions,
        "table",
        schema.tb,
        options,
        schema
      )
    );
  }
  if (ddl.comment) parts.push("COMMENT", quote(ddl.comment, "'"));
  return `${parts.join(" ")};`;
}
function joinAsserts(conditions) {
  if (conditions.length === 1) return conditions[0];
  return conditions.map((c) => hasTopLevelOr2(c) ? `(${c})` : c).join(" AND ");
}
function hasTopLevelOr2(condition) {
  return maskNested(condition).search(/\bOR\b/i) !== -1;
}
function maskNested(input) {
  const unquoted2 = input.replace(
    /'[^']*'|"[^"]*"/g,
    (match) => " ".repeat(match.length)
  );
  const out = [];
  let depth = 0;
  for (const char of unquoted2) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else {
      out.push(depth > 0 ? " " : char);
      continue;
    }
    out.push(" ");
  }
  return out.join("");
}
function tableList(tables2) {
  return (Array.isArray(tables2) ? tables2 : [String(tables2)]).map(ident).join(" | ");
}
function literal3(value, expression = false) {
  if (typeof value === "string") {
    return expression ? value : quote(value, "'");
  }
  if (value === null) return "NULL";
  if (value === void 0) return "NONE";
  if (value instanceof Date) return `d'${value.toISOString()}'`;
  if (value instanceof Set) {
    return `<set>[${[...value].map((member) => literal3(member)).join(", ")}]`;
  }
  if (Array.isArray(value) || typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

// src/migrator/diff.ts
init_ownership();
init_edge();

// src/migrator/existing-rows.ts
init_error();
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
  const guard3 = (state, indexed) => {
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
      [guard3("before", from), ...add(from, to)],
      [guard3("both", from), ...drop(to)]
    );
  }
  requireStep(hasTarget, "copy the values first");
  if (phase === "repoint") {
    if (!index || index.moved) return empty();
    return step(
      op,
      [guard3("both", from), equal, index.move(to)],
      [guard3("both", to), equal, index.move(from)]
    );
  }
  requireStep(
    phase === "retire" && (!index || index.moved),
    "repoint the index before retiring the source"
  );
  return step(
    op,
    [guard3("both", to), ...drop(from)],
    [guard3("after", to), ...add(to, from)]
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
function keyLiterals(statement2) {
  const found = [];
  let i = 0;
  while (i < statement2.length) {
    const char = statement2[i];
    if (char === "'" || char === '"') {
      i = endOfString(statement2, i);
      continue;
    }
    if (isKeyword(statement2, i)) {
      let next = i + 3;
      while (/\s/.test(statement2[next] ?? "")) next += 1;
      const quote2 = statement2[next];
      if (quote2 === "'" || quote2 === '"') {
        const end = endOfString(statement2, next);
        found.push({
          start: next,
          end,
          value: statement2.slice(next + 1, end - 1)
        });
        i = end;
        continue;
      }
    }
    i += 1;
  }
  return found;
}
function endOfString(statement2, start) {
  const quote2 = statement2[start];
  let i = start + 1;
  while (i < statement2.length) {
    if (statement2[i] === "\\") i += 2;
    else if (statement2[i] === quote2) return i + 1;
    else i += 1;
  }
  return statement2.length;
}
function isKeyword(statement2, index) {
  if (statement2.slice(index, index + 3).toUpperCase() !== "KEY") return false;
  return !/[A-Za-z0-9_]/.test(statement2[index - 1] ?? "") && !/[A-Za-z0-9_]/.test(statement2[index + 3] ?? "");
}
function redactSecrets(statement2) {
  if (!DEFINE_ACCESS.test(statement2)) return statement2;
  let out = "";
  let from = 0;
  for (const { start, end } of keyLiterals(statement2)) {
    out += statement2.slice(from, start) + PLACEHOLDER;
    from = end;
  }
  return out + statement2.slice(from);
}
function hidesKey(statement2) {
  return DEFINE_ACCESS.test(statement2) && keyLiterals(statement2).some(({ value }) => value === REPORTED);
}
function restoreStatement(reported) {
  if (!hidesKey(reported)) return `${reported};`;
  const name2 = DEFINE_ACCESS.exec(reported)?.[1] ?? "";
  return `${MARKER}${name2}${MARKER_REASON}`;
}
function unrestorableAccess(down) {
  for (const statement2 of down) {
    if (statement2.startsWith(MARKER)) {
      const named = statement2.slice(MARKER.length);
      return named.endsWith(MARKER_REASON) ? named.slice(0, -MARKER_REASON.length) : named;
    }
    if (hidesKey(statement2)) return DEFINE_ACCESS.exec(statement2)?.[1];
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

// src/migrator/effect.ts
var effect_exports = {};
__export(effect_exports, {
  applied: () => applied,
  introspect: () => introspect,
  migrate: () => migrate,
  plan: () => plan,
  rollback: () => rollback,
  rollbackable: () => rollbackable
});
var import_surrealdb33 = require("surrealdb");

// src/migrator/errors.ts
var import_effect13 = require("effect");
init_error();
var migratorOrmError = (message) => new OrmError(message);
var MigrationModifiedError = class extends import_effect13.Data.TaggedError(
  "MigrationModifiedError"
) {
};
var IrreversibleMigrationError = class extends import_effect13.Data.TaggedError(
  "IrreversibleMigrationError"
) {
};
var sendOn = (db) => (text, bindings) => bindings === void 0 ? db.query(text) : db.query(text, { bindings });
var attempt = (work) => import_effect13.Effect.suspend(() => {
  try {
    return import_effect13.Effect.succeed(work());
  } catch (error) {
    return error instanceof OrmError && error._tag === "OrmError" ? import_effect13.Effect.fail(error) : import_effect13.Effect.die(error);
  }
});

// src/migrator/introspect.ts
var import_effect14 = require("effect");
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
var introspectWith = (send) => import_effect14.Effect.gen(function* () {
  const [dbAnswer] = yield* send("INFO FOR DB;");
  const dbInfo = yield* definitions(dbAnswer, "INFO FOR DB", DB_KEYS);
  const tableNames = Object.keys(dbInfo?.tables ?? {}).filter(
    (name2) => name2 !== MIGRATIONS_TABLE
  );
  const tables2 = {};
  for (const name2 of tableNames) {
    const [tableAnswer] = yield* send(`INFO FOR TABLE ${name2};`);
    const info2 = yield* definitions(
      tableAnswer,
      `INFO FOR TABLE ${name2}`,
      TABLE_KEYS
    );
    tables2[name2] = {
      ...generationOf(tableAnswer),
      name: name2,
      definition: dbInfo?.tables?.[name2] ?? "",
      fields: info2?.fields ?? {},
      indexes: info2?.indexes ?? {},
      events: info2?.events ?? {}
    };
  }
  const entities = {};
  for (const [kind, key] of Object.entries(ENTITY_KEYS)) {
    entities[kind] = dbInfo?.[key] ?? {};
  }
  return { tables: tables2, entities };
});
var definitions = (answer, statement2, keys) => import_effect14.Effect.gen(function* () {
  if (answer === void 0 || answer === null) return {};
  if (typeof answer !== "object" || Array.isArray(answer)) {
    return yield* import_effect14.Effect.fail(
      migratorOrmError(`${statement2} did not answer an object`)
    );
  }
  const read = {};
  for (const key of keys) {
    const value = answer[key];
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      continue;
    }
    read[key] = yield* statements(value, statement2, key);
  }
  return read;
});
var statements = (value, statement2, key) => {
  const entries = {};
  for (const [name2, definition] of Object.entries(value)) {
    if (typeof definition !== "string") {
      return import_effect14.Effect.fail(
        migratorOrmError(
          `${statement2} answered a definition of ${key}.${name2} that is not a statement`
        )
      );
    }
    entries[name2] = definition;
  }
  return import_effect14.Effect.succeed(entries);
};
function generationOf(answer) {
  if (!import_effect14.Predicate.isObject(answer) || !import_effect14.Predicate.isObject(answer.migrations))
    return {};
  const generation = answer.migrations.generation;
  return typeof generation === "number" && Number.isSafeInteger(generation) && generation >= 0 ? { generation } : {};
}

// src/migrator/migrate.ts
var import_effect17 = require("effect");
var import_surrealdb32 = require("surrealdb");
init_ownership();

// src/utils/server-version.ts
var import_surrealdb29 = require("surrealdb");
function verifiedServer(version, floor) {
  return typeof version === "string" && /^(?:surrealdb-)?\d+\.\d+\.\d+(?:\+[a-z0-9.-]+)?$/i.test(version) && (0, import_surrealdb29.isVersionSupported)(version, floor);
}

// src/migrator/history-write.ts
var import_effect15 = require("effect");
var import_surrealdb30 = require("surrealdb");
var HISTORY_MARKER = "__surqlize_head";
var marker = new import_surrealdb30.RecordId(MIGRATIONS_TABLE, HISTORY_MARKER);
var begin = `BEGIN TRANSACTION;
LET $entries = (SELECT * FROM ${MIGRATIONS_TABLE} WHERE id != $marker ORDER BY ordinal DESC, appliedAt DESC);
LET $actual = (SELECT * FROM ONLY $marker);
IF array::len($entries) != $count OR $entries[0] != $head OR $actual != $metadata OR ($actual = NONE AND $entries[0].ordinal != NONE) {
 THROW "Migration history changed. Inspect the database and plan again."
};
UPSERT $marker CONTENT { revision: <string>rand::uuid(), count: $nextCount } RETURN NONE;`;
function sameStatements(value, expected) {
  return Array.isArray(value) && value.length === expected.length && value.every((statement2, i) => statement2 === expected[i]);
}
function acknowledged(value, expected) {
  return import_effect15.Predicate.isObject(value) && value.id instanceof import_surrealdb30.RecordId && value.id.table.name === MIGRATIONS_TABLE && value.id.id !== HISTORY_MARKER && value.appliedAt === expected.appliedAt && value.checksum === expected.checksum && value.ordinal === expected.ordinal && value.historyChecksum === expected.historyChecksum && sameStatements(value.up, expected.up) && sameStatements(value.down, expected.down);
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
  return import_effect15.Effect.gen(function* () {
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
      return yield* import_effect15.Effect.fail(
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
var import_effect16 = require("effect");
var import_surrealdb31 = require("surrealdb");
var stage = () => migratorOrmError(
  "Stage the analyzer and full-text index separately. Create a new analyzer, switch the index, verify search and only then retire the old analyzer."
);
function words(statement2) {
  const tokens = statement2.match(/`(?:[^`\\]|\\.)*`|⟨(?:[^⟩\\]|\\.)*⟩|[^\s;]+/gu) ?? [];
  const end = tokens.indexOf("COMMENT");
  return end < 0 ? tokens : tokens.slice(0, end);
}
function name(token) {
  if (!token) return void 0;
  if (token.startsWith("`") || token.startsWith("\u27E8"))
    return token.slice(1, -1).replace(/\\(.)/gu, "$1");
  return token;
}
function analyzer(statement2) {
  if (!statement2.startsWith("DEFINE ANALYZER ")) return void 0;
  const tokens = words(statement2);
  return name(tokens[tokens[2] === "OVERWRITE" ? 3 : 2]);
}
function dependency(statement2) {
  if (!statement2.startsWith("DEFINE INDEX ")) return void 0;
  const tokens = words(statement2);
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
  const names2 = new Set(
    statements2.map(analyzer).filter((value) => value !== void 0)
  );
  const tables2 = /* @__PURE__ */ new Set();
  const overwrites = /* @__PURE__ */ new Set();
  for (const statement2 of statements2) {
    const index = dependency(statement2);
    if (index?.overwrite) overwrites.add(index.table);
    if (index && names2.has(index.using)) tables2.add(index.table);
  }
  return { names: names2, tables: tables2, overwrites };
}
function inUse(schema, names2) {
  const tables2 = /* @__PURE__ */ new Set();
  for (const table of Object.values(schema.tables)) {
    for (const statement2 of Object.values(table.indexes)) {
      const index = dependency(statement2);
      if (index && names2.has(index.using)) tables2.add(table.name);
    }
  }
  return tables2;
}
function targets(schema, up, down, release) {
  const tables2 = inUse(schema, up.names);
  const supports = (floor) => verifiedServer(release, floor);
  if (!supports("4.0.0")) {
    for (const table of [...up.tables, ...down.tables]) tables2.add(table);
  }
  if (!supports("3.1.6")) {
    for (const table of [...up.overwrites, ...down.overwrites])
      tables2.add(table);
  }
  return [...tables2].filter((table) => Object.hasOwn(schema.tables, table));
}
var checkSearch = (send, forward, inverse, version, current) => import_effect16.Effect.gen(function* () {
  const up = changes(forward);
  const down = changes(inverse);
  if (!up.names.size && !down.names.size && !up.overwrites.size && !down.overwrites.size)
    return [];
  const schema = current ?? (yield* introspectWith(send));
  const release = version && (yield* version);
  const empty2 = targets(schema, up, down, release).map(
    (name2) => new import_surrealdb31.Table(name2)
  );
  for (const target of empty2) {
    const [rows] = yield* send("SELECT VALUE id FROM $target LIMIT 1;", {
      target
    });
    if (!Array.isArray(rows) || rows.length)
      return yield* import_effect16.Effect.fail(stage());
  }
  return empty2;
});

// src/migrator/migrate.ts
var planWith = (send, schemas, options = {}) => import_effect17.Effect.gen(function* () {
  yield* attempt(() => requireLocalDefinitions(schemas));
  const { snapshot } = yield* historyWith(send);
  const current = yield* introspectWith(send);
  return yield* planAgainst(current, schemas, options, snapshot);
});
var planAgainst = (current, schemas, options, snapshot) => import_effect17.Effect.map(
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
  const fields = (entry2) => [
    String(entry2.id),
    entry2.appliedAt,
    entry2.up,
    entry2.down,
    entry2.checksum,
    entry2.ordinal,
    entry2.historyChecksum
  ];
  return JSON.stringify(fields(actual)) === JSON.stringify(fields(expected));
}
var reviewedExistingRows = (expected, version) => import_effect17.Effect.gen(function* () {
  const release = version ? yield* version : void 0;
  if (!expected || !verifiedServer(release, "4.0.0") || !/^(?:surrealdb-)?4\./.test(release ?? ""))
    return yield* import_effect17.Effect.fail(
      migratorOrmError(
        "Existing rows require a reviewed preview and a 4.x server"
      )
    );
});
var migrateWith = (send, schemas, options = {}, expected, version) => import_effect17.Effect.gen(function* () {
  yield* attempt(() => requireLocalDefinitions(schemas));
  const { snapshot, entries } = yield* historyWith(send);
  if (!entries.every(validForwardChecksum))
    return yield* import_effect17.Effect.fail(
      migratorOrmError(
        "Migration history has been modified since it was applied. Reconcile it before continuing."
      )
    );
  const current = yield* introspectWith(send);
  const pending = yield* planAgainst(current, schemas, options, snapshot);
  if (expected && !matchesPlan(pending, expected))
    return yield* import_effect17.Effect.fail(changed());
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
    return yield* import_effect17.Effect.fail(invalidOrder());
  const now = yield* import_effect17.Clock.currentTimeMillis;
  const entry2 = {
    ordinal,
    appliedAt: new Date(now).toISOString(),
    up: pending.display,
    down: pending.down,
    checksum: checksum(pending.display)
  };
  return yield* applyHistory(
    send,
    snapshot,
    { ...entry2, historyChecksum: historyChecksum(entry2) },
    pending.up,
    empty2
  );
});
var checkOrder = (history) => history.length > 1 && history.at(-1)?.ordinal === void 0 ? import_effect17.Effect.fail(invalidOrder()) : import_effect17.Effect.void;
var rollbackWith = (send, expected, version) => import_effect17.Effect.gen(function* () {
  const { entries, snapshot } = yield* historyWith(send);
  const last = snapshot.head;
  if (expected && (!last || !matchesEntry(last, expected)))
    return yield* import_effect17.Effect.fail(changed());
  if (!last) return null;
  yield* checkOrder(entries);
  yield* rollbackable(last);
  const empty2 = yield* checkSearch(send, last.down, [], version);
  return yield* undoHistory(send, { ...snapshot, head: last }, empty2);
});
var appliedWith = (send) => import_effect17.Effect.map(historyWith(send), ({ entries }) => entries);
var historyWith = (send) => import_effect17.Effect.gen(function* () {
  const [rows] = yield* send(
    `SELECT * FROM ${MIGRATIONS_TABLE} ORDER BY ordinal ASC, appliedAt ASC;`
  ).pipe(
    import_effect17.Effect.catchTag(
      "SurrealNotFoundError",
      (error) => error.details?.kind === "Table" && error.details.details.name === MIGRATIONS_TABLE ? import_effect17.Effect.succeed([[]]) : import_effect17.Effect.fail(error)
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
function historyChecksum(entry2) {
  return checksum([
    JSON.stringify([entry2.ordinal, entry2.appliedAt, entry2.up, entry2.down])
  ]);
}
var rollbackable = (migration) => import_effect17.Effect.suspend(() => {
  const refused = refusal(migration);
  return refused === void 0 ? import_effect17.Effect.void : import_effect17.Effect.fail(refused);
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
  return id instanceof import_surrealdb32.RecordId ? id.table.name === MIGRATIONS_TABLE && id.id === HISTORY_MARKER : id === `${MIGRATIONS_TABLE}:${HISTORY_MARKER}`;
}
function historyRevision(row, count, revision) {
  if (revision !== null || Object.keys(row).length !== 3 || typeof row.revision !== "string" || row.revision.length === 0 || row.count !== count)
    return import_effect17.Effect.fail(invalidOrder());
  return import_effect17.Effect.succeed(row.revision);
}
function follows(previous, entry2) {
  if (entry2.ordinal !== void 0)
    return entry2.ordinal === (previous?.ordinal ?? 0) + 1;
  return previous === void 0 || previous.ordinal === void 0 && previous.appliedAt < entry2.appliedAt;
}
var appliedMigrations = (rows) => import_effect17.Effect.gen(function* () {
  if (!Array.isArray(rows))
    return yield* import_effect17.Effect.fail(
      migratorOrmError(
        `Expected the rows of ${MIGRATIONS_TABLE}, got ${typeof rows}`
      )
    );
  const entries = [];
  let revision = null;
  for (const [index, row] of rows.entries()) {
    if (import_effect17.Predicate.isObject(row) && markerId(row.id)) {
      revision = yield* historyRevision(row, rows.length - 1, revision);
      continue;
    }
    const item = yield* migrationRow(row, index);
    if (!follows(entries.at(-1), item))
      return yield* import_effect17.Effect.fail(invalidOrder());
    entries.push(item);
  }
  const head = entries.at(-1) ?? null;
  if (revision === null && head?.ordinal !== void 0)
    return yield* import_effect17.Effect.fail(invalidOrder());
  return { entries, snapshot: { head, count: entries.length, revision } };
});
function validForwardChecksum(entry2) {
  return checksum(entry2.up) === entry2.checksum;
}
function migrationRow(value, index) {
  const invalid2 = () => import_effect17.Effect.fail(
    migratorOrmError(
      `Row ${index} of ${MIGRATIONS_TABLE} is not a recorded migration`
    )
  );
  if (!import_effect17.Predicate.isObject(value)) return invalid2();
  const {
    id,
    appliedAt,
    up,
    down,
    checksum: checksum2,
    ordinal,
    historyChecksum: digest
  } = value;
  if (!(id instanceof import_surrealdb32.RecordId || typeof id === "string") || typeof appliedAt !== "string" || !isStrings(up) || !isStrings(down) || typeof checksum2 !== "string")
    return invalid2();
  const entry2 = { id, appliedAt, up, down, checksum: checksum2 };
  if (ordinal === void 0 && digest === void 0)
    return import_effect17.Effect.succeed(entry2);
  if (typeof ordinal !== "number" || !Number.isSafeInteger(ordinal) || ordinal < 1 || typeof digest !== "string")
    return import_effect17.Effect.fail(invalidOrder());
  const numbered = { ...entry2, ordinal, historyChecksum: digest };
  if (historyChecksum(numbered) !== digest || !validForwardChecksum(numbered))
    return import_effect17.Effect.fail(
      migratorOrmError(
        `Migration ${id} has been modified since it was applied. Verify the history before continuing.`
      )
    );
  return import_effect17.Effect.succeed(numbered);
}

// src/migrator/effect.ts
var plan = (schemas, options = {}) => import_surrealdb33.Surreal.use((db) => planWith(sendOn(db), schemas, options));
var migrate = (schemas, options, ...[expected]) => import_surrealdb33.Surreal.use(
  (db) => migrateWith(sendOn(db), schemas, options, expected, db.version)
);
var rollback = (expected) => import_surrealdb33.Surreal.use((db) => rollbackWith(sendOn(db), expected, db.version));
var applied = () => import_surrealdb33.Surreal.use((db) => appliedWith(sendOn(db)));
var introspect = () => import_surrealdb33.Surreal.use((db) => introspectWith(sendOn(db)));

// src/cli/config.ts
var import_node_fs = require("fs");
var import_node_path = require("path");
var import_node_url = require("url");
var import_effect18 = require("effect");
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
var ModuleImportError = class extends import_effect18.Data.TaggedError("ModuleImportError") {
};
var resolveConfig = (overrides = {}, cwd = process.cwd(), environment2) => import_effect18.Effect.gen(function* () {
  const file = yield* readConfigFile(cwd);
  const { environments, ...base } = file;
  if (environment2 && !environments?.[environment2]) {
    return yield* import_effect18.Effect.fail(
      new UnknownEnvironmentError(
        environment2,
        Object.keys(environments ?? {})
      )
    );
  }
  return {
    ...DEFAULTS,
    ...definedOnly(base),
    ...definedOnly(environment2 ? environments?.[environment2] ?? {} : {}),
    ...fromEnvironment(),
    ...definedOnly(overrides)
  };
});
var listEnvironments = (cwd = process.cwd()) => readConfigFile(cwd).pipe(
  import_effect18.Effect.map((file) => Object.keys(file.environments ?? {}))
);
var readConfigFile = (cwd) => import_effect18.Effect.suspend(() => {
  const path = CONFIG_FILES.map((filename) => (0, import_node_path.resolve)(cwd, filename)).find(
    (candidate) => (0, import_node_fs.existsSync)(candidate)
  );
  if (path === void 0) return import_effect18.Effect.succeed({});
  return importFile(path).pipe(
    import_effect18.Effect.map((module2) => module2.default ?? module2)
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
var importFile = (path) => import_effect18.Effect.suspend(() => {
  const url = `${(0, import_node_url.pathToFileURL)(path).href}?t=${Date.now()}`;
  if (!(0, import_node_fs.existsSync)(path)) {
    return import_effect18.Effect.fail(
      new ModuleImportError({ message: `No such file: ${path}`, path })
    );
  }
  return import_effect18.Effect.tryPromise({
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
var import_effect19 = require("effect");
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
function printStatements(statements2) {
  for (const statement2 of statements2) {
    console.log(
      statement2.startsWith("--") ? style.dim(statement2) : style.cyan(statement2)
    );
  }
}
var say = {
  info: (message) => import_effect19.Effect.sync(() => info(message)),
  success: (message) => import_effect19.Effect.sync(() => success(message)),
  warn: (message) => import_effect19.Effect.sync(() => warn(message)),
  fail: (message) => import_effect19.Effect.sync(() => fail(message)),
  statements: (statements2) => import_effect19.Effect.sync(() => printStatements(statements2))
};

// src/cli/schema.ts
var import_node_path2 = require("path");
var import_effect20 = require("effect");
var EmptySchemaError = class extends import_effect20.Data.TaggedError("EmptySchemaError") {
};
var readDefinitions = (path) => import_effect20.Effect.gen(function* () {
  const module2 = yield* importFile((0, import_node_path2.resolve)(process.cwd(), path));
  const found = [];
  for (const value of Object.values(module2)) {
    collect3(value, found);
  }
  if (!found.length) {
    return yield* import_effect20.Effect.fail(
      new EmptySchemaError({
        message: `${path} exports no table, edge or database definitions.
Export them individually, or as a default-exported object.`,
        path
      })
    );
  }
  return found;
});
function collect3(value, into) {
  if (isDefinition(value)) {
    if (!into.includes(value)) into.push(value);
    return;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const nested of Object.values(value)) collect3(nested, into);
    return;
  }
  if (Array.isArray(value)) {
    for (const nested of value) collect3(nested, into);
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
var OPTIONS2 = {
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
var main = (argv) => import_effect21.Effect.suspend(() => {
  let parsed;
  try {
    parsed = (0, import_node_util.parseArgs)({
      args: argv,
      options: OPTIONS2,
      allowPositionals: true
    });
  } catch (error) {
    return say.fail(error instanceof Error ? error.message : String(error)).pipe(import_effect21.Effect.as(1));
  }
  const command = parsed.positionals[0];
  const flags = parsed.values;
  if (flags.help || !command) {
    return say.info(USAGE).pipe(import_effect21.Effect.as(flags.help ? 0 : 1));
  }
  return dispatch(command, flags);
}).pipe(
  import_effect21.Effect.catchCause(
    (cause) => import_effect21.Effect.sync(() => {
      const error = import_effect21.Cause.squash(cause);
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
  const environment2 = flags.env;
  const config = resolveConfig(overrides, process.cwd(), environment2);
  const options = {
    removeMissing: flags["remove-missing"] === true,
    assumeYes: flags.yes === true
  };
  switch (command) {
    case "init":
      return initCommand();
    case "config":
      return import_effect21.Effect.flatMap(config, (c) => configCommand(c, environment2));
    case "validate":
      return import_effect21.Effect.flatMap(config, validateCommand);
    case "plan":
    case "diff":
      return import_effect21.Effect.flatMap(config, (c) => planCommand(c, options));
    case "migrate":
      return import_effect21.Effect.flatMap(config, (c) => migrateCommand(c, options));
    case "status":
      return import_effect21.Effect.flatMap(config, statusCommand);
    case "rollback":
      return import_effect21.Effect.flatMap(config, (c) => rollbackCommand(c, options));
    default:
      return import_effect21.Effect.gen(function* () {
        yield* say.fail(`Unknown command: ${command}`);
        yield* say.info(USAGE);
        return 1;
      });
  }
}
var CONNECT_TIMEOUT = import_effect21.Duration.seconds(10);
var ConnectError = class extends import_effect21.Data.TaggedError("ConnectError") {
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
  const auth = import_surrealdb34.Auth.provider(
    import_effect21.Effect.succeed({
      username: config.username,
      password: import_effect21.Redacted.make(config.password)
    })
  );
  const { url } = config;
  if ((0, import_surrealdb34.isWebSocketUrl)(url))
    return import_surrealdb34.Surreal.layerWebSocket(url, {
      auth,
      reconnect: import_effect21.Schedule.recurs(0)
    });
  if ((0, import_surrealdb34.isHttpUrl)(url)) return import_surrealdb34.Surreal.layerHttp(url, { auth });
  return import_effect21.Layer.effect(
    import_surrealdb34.Surreal,
    import_effect21.Effect.fail(
      new Error(
        "the address must start with ws://, wss://, http:// or https://"
      )
    )
  );
}
function connection(config) {
  return import_effect21.Layer.effect(
    import_surrealdb34.Surreal,
    import_effect21.Effect.gen(function* () {
      const services = yield* import_effect21.Layer.build(transport(config)).pipe(
        import_effect21.Effect.timeoutOrElse({
          duration: CONNECT_TIMEOUT,
          orElse: () => import_effect21.Effect.fail(
            new ConnectError({
              message: `Could not reach ${config.url} within ${import_effect21.Duration.toSeconds(CONNECT_TIMEOUT)}s.`,
              cause: void 0
            })
          )
        }),
        import_effect21.Effect.mapError(
          (error) => (
            // A refused sign-in is the server's answer, not a failure to
            // connect, and a timeout already says where it was trying.
            error instanceof import_surrealdb34.SurrealAuthenticationError || error instanceof ConnectError ? error : (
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
      const surreal = import_effect21.Context.get(services, import_surrealdb34.Surreal);
      yield* surreal.use({
        namespace: (0, import_surrealdb34.Namespace)(config.namespace),
        database: (0, import_surrealdb34.Database)(config.database)
      });
      return surreal;
    })
  );
}
function names(definitions2) {
  return definitions2.map(
    (definition) => "tb" in definition ? definition.tb : definition.name
  );
}
function withSchema(config, body) {
  return readDefinitions(config.schema).pipe(
    import_effect21.Effect.flatMap(
      (definitions2) => body(definitions2).pipe(import_effect21.Effect.provide(connection(config)))
    )
  );
}
function initCommand() {
  const files = [
    ["schema.ts", SCHEMA_TEMPLATE],
    ["surqlize.config.ts", CONFIG_TEMPLATE]
  ];
  return import_effect21.Effect.gen(function* () {
    for (const [name2, contents] of files) {
      if ((0, import_node_fs2.existsSync)(name2)) {
        yield* say.warn(`${name2} already exists \u2014 leaving it alone`);
        continue;
      }
      yield* import_effect21.Effect.tryPromise({
        try: () => (0, import_promises.writeFile)(name2, contents, "utf-8"),
        catch: (error) => error
      });
      yield* say.success(`Created ${name2}`);
    }
    yield* say.info("");
    yield* say.info(
      `Next: edit ${style.bold("schema.ts")}, then run ${style.bold("surqlize plan")}`
    );
    return 0;
  });
}
function validateCommand(config) {
  return import_effect21.Effect.gen(function* () {
    const definitions2 = yield* readDefinitions(config.schema);
    const tables2 = definitions2.filter((d) => "tb" in d);
    const entities = definitions2.filter((d) => "kind" in d);
    yield* say.success(`${config.schema} is valid`);
    yield* say.info(
      `  Tables and edges: ${names(tables2).join(", ") || "none"}`
    );
    if (entities.length)
      yield* say.info(`  Other definitions: ${names(entities).join(", ")}`);
    return 0;
  });
}
function configCommand(config, environment2) {
  return import_effect21.Effect.gen(function* () {
    if (environment2) yield* say.success(`Environment: ${environment2}`);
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
    (definitions2) => import_effect21.Effect.gen(function* () {
      const pending = yield* effect_exports.plan(definitions2, options);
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
    (definitions2) => import_effect21.Effect.gen(function* () {
      const pending = yield* effect_exports.plan(definitions2, options);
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
      const result = yield* effect_exports.migrate(definitions2, options, pending);
      yield* say.success(`Applied ${result?.up.length ?? 0} statement(s)`);
      return 0;
    })
  );
}
function statusCommand(config) {
  return import_effect21.Effect.gen(function* () {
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
  }).pipe(import_effect21.Effect.provide(connection(config)));
}
function rollbackCommand(config, options) {
  return import_effect21.Effect.gen(function* () {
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
  }).pipe(import_effect21.Effect.provide(connection(config)));
}
function confirm(count) {
  return import_effect21.Effect.gen(function* () {
    if (!process.stdin.isTTY) {
      yield* say.fail(
        "Refusing to continue without a terminal to confirm on. Pass --yes."
      );
      return false;
    }
    yield* import_effect21.Effect.sync(
      () => process.stdout.write(
        `${style.yellow("!")} ${count} statement(s) will remove things. Continue? [y/N] `
      )
    );
    const answer = yield* import_effect21.Effect.callback((resume) => {
      const input = process.stdin;
      const flowing = input.readableFlowing;
      const finish = (text) => {
        release();
        resume(import_effect21.Effect.succeed(text));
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
      return import_effect21.Effect.sync(release);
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
import_effect22.Effect.runFork(
  main(process.argv.slice(2)).pipe(
    import_effect22.Effect.flatMap(
      (code) => import_effect22.Effect.sync(() => {
        process.exitCode = code;
      })
    ),
    // main() reports its own failures, so reaching here means a bug rather
    // than a bad command. Say so plainly instead of failing silently.
    import_effect22.Effect.catchCause(
      (cause) => import_effect22.Effect.sync(() => {
        const error = import_effect22.Cause.squash(cause);
        console.error(error instanceof Error ? error.stack : String(error));
        process.exitCode = 1;
      })
    )
  )
);
