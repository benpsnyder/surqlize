import {
  Transaction
} from "./chunk-5V7UE24C.js";
import {
  QueryStore,
  Store,
  TableWriter,
  applyOverlay,
  createStore,
  indexedDbStorage,
  memoryStorage
} from "./chunk-KEWTG46Q.js";
import {
  WhereRule,
  authenticatedAs,
  defineEvent,
  defineField,
  defineIndex,
  defineSchema,
  defineTable,
  flattenFields,
  printSurqlType,
  quote,
  schemaStatements,
  where
} from "./chunk-APRPWN4F.js";
import {
  ApiClient,
  BatchQuery,
  CreateQuery,
  DeleteQuery,
  InsertQuery,
  LiveQuery,
  LiveSubscription,
  Orm,
  QueryDecodeError,
  RelateQuery,
  SelectQuery,
  UpdateQuery,
  UpsertQuery,
  classifyFailure,
  defaultFetchOf,
  orm,
  ormOver,
  registerLive,
  registerScoped,
  resolveFetchObject
} from "./chunk-INCGMM6X.js";
import {
  ANY,
  AbstractType,
  AnyType,
  ArrayType,
  BigIntType,
  BoolType,
  BytesType,
  DateType,
  DecimalType,
  DuplicateSurrealError,
  DurationType,
  EdgeSchema,
  FloatType,
  GeometryType,
  GraphType,
  IntType,
  LiteralType,
  NeverType,
  NoneType,
  NullType,
  NumberType,
  ObjectType,
  OptionType,
  OrmError,
  PointType,
  RangeType,
  RecordType,
  SetType,
  StringType,
  SurqlExpression,
  TableSchema,
  TypeParseError,
  UnionType,
  UuidType,
  ValidationError,
  __ctx,
  __display,
  __type,
  actionable,
  displayContext,
  edge,
  expr,
  intoWorkable,
  isWorkable,
  joiningFilter,
  literalWorkable,
  matchRef,
  structOf,
  t_exports,
  table
} from "./chunk-6LJS2HJV.js";
import "./chunk-MLKGABMK.js";

// src/functions/standalone/and.ts
function and(...conditions) {
  return joiningFilter(conditions[0][__ctx], "AND", ...conditions);
}

// src/functions/standalone/internal.ts
function extractContext(source) {
  if (isWorkable(source)) {
    return source[__ctx];
  }
  return source;
}
function standaloneFn(source, type, fn2, ...params) {
  const ctx = extractContext(source);
  return actionable({
    [__ctx]: ctx,
    [__type]: type,
    [__display](ctx2) {
      const vars = params.map((p) => p[__display](ctx2)).join(", ");
      return vars ? `${fn2}(${vars})` : `${fn2}()`;
    }
  });
}
function standaloneConst(source, type, name) {
  const ctx = extractContext(source);
  return actionable({
    [__ctx]: ctx,
    [__type]: type,
    [__display]() {
      return name;
    }
  });
}

// src/functions/standalone/bytes.ts
var bytes = {
  len(value2) {
    return standaloneFn(value2, t_exports.number(), "bytes::len", value2);
  }
};

// src/functions/standalone/count.ts
function count(source, value2) {
  const ctx = extractContext(source);
  const counted = value2 ?? {
    [__ctx]: ctx,
    [__type]: t_exports.bool(),
    [__display]: () => "true"
  };
  return standaloneFn(source, t_exports.number(), "count", counted);
}

// src/functions/standalone/crypto.ts
var crypto = {
  // Hashing functions
  blake3(value2) {
    return standaloneFn(value2, t_exports.string(), "crypto::blake3", value2);
  },
  joaat(value2) {
    return standaloneFn(value2, t_exports.number(), "crypto::joaat", value2);
  },
  md5(value2) {
    return standaloneFn(value2, t_exports.string(), "crypto::md5", value2);
  },
  sha1(value2) {
    return standaloneFn(value2, t_exports.string(), "crypto::sha1", value2);
  },
  sha256(value2) {
    return standaloneFn(value2, t_exports.string(), "crypto::sha256", value2);
  },
  sha512(value2) {
    return standaloneFn(value2, t_exports.string(), "crypto::sha512", value2);
  },
  // Password functions
  argon2Compare(hash, pass) {
    return standaloneFn(hash, t_exports.bool(), "crypto::argon2::compare", hash, pass);
  },
  argon2Generate(pass) {
    return standaloneFn(pass, t_exports.string(), "crypto::argon2::generate", pass);
  },
  bcryptCompare(hash, pass) {
    return standaloneFn(hash, t_exports.bool(), "crypto::bcrypt::compare", hash, pass);
  },
  bcryptGenerate(pass) {
    return standaloneFn(pass, t_exports.string(), "crypto::bcrypt::generate", pass);
  },
  pbkdf2Compare(hash, pass) {
    return standaloneFn(hash, t_exports.bool(), "crypto::pbkdf2::compare", hash, pass);
  },
  pbkdf2Generate(pass) {
    return standaloneFn(pass, t_exports.string(), "crypto::pbkdf2::generate", pass);
  },
  scryptCompare(hash, pass) {
    return standaloneFn(hash, t_exports.bool(), "crypto::scrypt::compare", hash, pass);
  },
  scryptGenerate(pass) {
    return standaloneFn(pass, t_exports.string(), "crypto::scrypt::generate", pass);
  }
};

// src/functions/standalone/duration.ts
var duration = {
  // Extraction functions
  days(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::days", value2);
  },
  hours(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::hours", value2);
  },
  micros(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::micros", value2);
  },
  millis(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::millis", value2);
  },
  mins(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::mins", value2);
  },
  nanos(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::nanos", value2);
  },
  secs(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::secs", value2);
  },
  weeks(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::weeks", value2);
  },
  years(value2) {
    return standaloneFn(value2, t_exports.number(), "duration::years", value2);
  },
  // Factory functions
  fromDays(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_days", value2);
  },
  fromHours(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_hours", value2);
  },
  fromMicros(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_micros", value2);
  },
  fromMillis(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_millis", value2);
  },
  fromMins(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_mins", value2);
  },
  fromNanos(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_nanos", value2);
  },
  fromSecs(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_secs", value2);
  },
  fromWeeks(value2) {
    return standaloneFn(value2, t_exports.duration(), "duration::from_weeks", value2);
  },
  // Constant
  max(source) {
    return standaloneConst(source, t_exports.duration(), "duration::max");
  }
};

// src/functions/standalone/encoding.ts
var encoding = {
  base64Decode(value2) {
    return standaloneFn(value2, t_exports.string(), "encoding::base64::decode", value2);
  },
  base64Encode(value2) {
    return standaloneFn(value2, t_exports.string(), "encoding::base64::encode", value2);
  }
};

// src/functions/standalone/geo.ts
import { GeometryPoint } from "surrealdb";
function isCoordinateType(type) {
  return type instanceof ArrayType && Array.isArray(type.schema) && type.schema.length === 2 && type.schema.every((item) => item instanceof NumberType);
}
function normalizePoint(source, value2) {
  if (isWorkable(value2)) {
    if (value2[__type] instanceof PointType)
      return value2;
    if (isCoordinateType(value2[__type]))
      return standaloneFn(value2, t_exports.point(), "type::point", value2);
  }
  if (value2 instanceof GeometryPoint)
    return intoWorkable(source[__ctx], t_exports.point(), value2);
  const coordinates = intoWorkable(
    source[__ctx],
    t_exports.array([t_exports.number(), t_exports.number()]),
    value2
  );
  return standaloneFn(source, t_exports.point(), "type::point", coordinates);
}
var geo = {
  area(value2) {
    return standaloneFn(value2, t_exports.number(), "geo::area", value2);
  },
  bearing(p1, p2) {
    return standaloneFn(p1, t_exports.number(), "geo::bearing", p1, p2);
  },
  centroid(value2) {
    return standaloneFn(value2, t_exports.string(), "geo::centroid", value2);
  },
  // Point normalization is intentionally limited to distance; the other geo
  // functions retain their existing generic signatures until their point types
  // are specified.
  distance(...args) {
    const [p1, p2] = args;
    const source = isWorkable(p1) ? p1 : p2;
    const point1 = normalizePoint(source, p1);
    const point2 = normalizePoint(source, p2);
    return standaloneFn(point1, t_exports.number(), "geo::distance", point1, point2);
  },
  hashDecode(value2) {
    return standaloneFn(value2, t_exports.string(), "geo::hash::decode", value2);
  },
  hashEncode(value2) {
    return standaloneFn(value2, t_exports.string(), "geo::hash::encode", value2);
  },
  hashEncodeAccuracy(value2, accuracy) {
    return standaloneFn(
      value2,
      t_exports.string(),
      "geo::hash::encode",
      value2,
      accuracy
    );
  }
};

// src/functions/standalone/http.ts
var http = {
  head(url) {
    return standaloneFn(url, t_exports.string(), "http::head", url);
  },
  get(url) {
    return standaloneFn(url, t_exports.string(), "http::get", url);
  },
  put(url, body) {
    return standaloneFn(url, t_exports.string(), "http::put", url, body);
  },
  post(url, body) {
    return standaloneFn(url, t_exports.string(), "http::post", url, body);
  },
  patch(url, body) {
    return standaloneFn(url, t_exports.string(), "http::patch", url, body);
  },
  del(url) {
    return standaloneFn(url, t_exports.string(), "http::delete", url);
  }
};

// src/functions/standalone/math.ts
var math = {
  // Aggregation functions (single array param)
  max(arr) {
    return standaloneFn(arr, t_exports.number(), "math::max", arr);
  },
  min(arr) {
    return standaloneFn(arr, t_exports.number(), "math::min", arr);
  },
  mean(arr) {
    return standaloneFn(arr, t_exports.number(), "math::mean", arr);
  },
  median(arr) {
    return standaloneFn(arr, t_exports.number(), "math::median", arr);
  },
  sum(arr) {
    return standaloneFn(arr, t_exports.number(), "math::sum", arr);
  },
  product(arr) {
    return standaloneFn(arr, t_exports.number(), "math::product", arr);
  },
  stddev(arr) {
    return standaloneFn(arr, t_exports.number(), "math::stddev", arr);
  },
  variance(arr) {
    return standaloneFn(arr, t_exports.number(), "math::variance", arr);
  },
  mode(arr) {
    return standaloneFn(arr, t_exports.number(), "math::mode", arr);
  },
  spread(arr) {
    return standaloneFn(arr, t_exports.number(), "math::spread", arr);
  },
  interquartile(arr) {
    return standaloneFn(arr, t_exports.number(), "math::interquartile", arr);
  },
  midhinge(arr) {
    return standaloneFn(arr, t_exports.number(), "math::midhinge", arr);
  },
  trimean(arr) {
    return standaloneFn(arr, t_exports.number(), "math::trimean", arr);
  },
  // Aggregation functions with extra param
  bottom(arr, count2) {
    return standaloneFn(arr, t_exports.number(), "math::bottom", arr, count2);
  },
  top(arr, count2) {
    return standaloneFn(arr, t_exports.number(), "math::top", arr, count2);
  },
  nearestrank(arr, percentile) {
    return standaloneFn(arr, t_exports.number(), "math::nearestrank", arr, percentile);
  },
  percentile(arr, percentile) {
    return standaloneFn(arr, t_exports.number(), "math::percentile", arr, percentile);
  },
  // Constants
  e(source) {
    return standaloneConst(source, t_exports.number(), "math::e");
  },
  pi(source) {
    return standaloneConst(source, t_exports.number(), "math::pi");
  },
  tau(source) {
    return standaloneConst(source, t_exports.number(), "math::tau");
  },
  inf(source) {
    return standaloneConst(source, t_exports.number(), "math::inf");
  },
  negInf(source) {
    return standaloneConst(source, t_exports.number(), "math::neg_inf");
  },
  frac1Pi(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_1_pi");
  },
  frac1Sqrt2(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_1_sqrt_2");
  },
  frac2Pi(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_2_pi");
  },
  frac2SqrtPi(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_2_sqrt_pi");
  },
  fracPi2(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_pi_2");
  },
  fracPi3(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_pi_3");
  },
  fracPi4(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_pi_4");
  },
  fracPi6(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_pi_6");
  },
  fracPi8(source) {
    return standaloneConst(source, t_exports.number(), "math::frac_pi_8");
  },
  ln10(source) {
    return standaloneConst(source, t_exports.number(), "math::ln_10");
  },
  ln2(source) {
    return standaloneConst(source, t_exports.number(), "math::ln_2");
  },
  log102(source) {
    return standaloneConst(source, t_exports.number(), "math::log10_2");
  },
  log10E(source) {
    return standaloneConst(source, t_exports.number(), "math::log10_e");
  },
  log210(source) {
    return standaloneConst(source, t_exports.number(), "math::log2_10");
  },
  log2E(source) {
    return standaloneConst(source, t_exports.number(), "math::log2_e");
  },
  sqrt2(source) {
    return standaloneConst(source, t_exports.number(), "math::sqrt_2");
  }
};

// src/functions/standalone/meta.ts
var meta = {
  id(value2) {
    return standaloneFn(value2, t_exports.string(), "meta::id", value2);
  },
  table(value2) {
    return standaloneFn(value2, t_exports.string(), "meta::table", value2);
  },
  tb(value2) {
    return standaloneFn(value2, t_exports.string(), "meta::tb", value2);
  }
};

// src/functions/standalone/not.ts
function not(value2) {
  return standaloneFn(value2, t_exports.bool(), "not", value2);
}

// src/functions/standalone/object.ts
var object = {
  entries(value2) {
    return standaloneFn(value2, t_exports.array(t_exports.string()), "object::entries", value2);
  },
  fromEntries(value2) {
    return standaloneFn(value2, t_exports.string(), "object::from_entries", value2);
  },
  keys(value2) {
    return standaloneFn(value2, t_exports.array(t_exports.string()), "object::keys", value2);
  },
  len(value2) {
    return standaloneFn(value2, t_exports.number(), "object::len", value2);
  },
  values(value2) {
    return standaloneFn(value2, t_exports.array(t_exports.string()), "object::values", value2);
  }
};

// src/functions/standalone/or.ts
function or(...conditions) {
  return joiningFilter(conditions[0][__ctx], "OR", ...conditions);
}

// src/functions/standalone/parse.ts
var parse = {
  emailHost(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::email::host", value2);
  },
  emailUser(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::email::user", value2);
  },
  urlDomain(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::url::domain", value2);
  },
  urlFragment(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::url::fragment", value2);
  },
  urlHost(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::url::host", value2);
  },
  urlPath(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::url::path", value2);
  },
  urlPort(value2) {
    return standaloneFn(value2, t_exports.number(), "parse::url::port", value2);
  },
  urlQuery(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::url::query", value2);
  },
  urlScheme(value2) {
    return standaloneFn(value2, t_exports.string(), "parse::url::scheme", value2);
  }
};

// src/functions/standalone/rand.ts
var rand = {
  rand(source) {
    return standaloneFn(source, t_exports.number(), "rand");
  },
  bool(source) {
    return standaloneFn(source, t_exports.bool(), "rand::bool");
  },
  randEnum(...values) {
    return standaloneFn(values[0], t_exports.string(), "rand::enum", ...values);
  },
  float(source) {
    return standaloneFn(source, t_exports.number(), "rand::float");
  },
  floatRange(min, max) {
    return standaloneFn(min, t_exports.number(), "rand::float", min, max);
  },
  guid(source) {
    return standaloneFn(source, t_exports.string(), "rand::guid");
  },
  int(source) {
    return standaloneFn(source, t_exports.number(), "rand::int");
  },
  intRange(min, max) {
    return standaloneFn(min, t_exports.number(), "rand::int", min, max);
  },
  string(source) {
    return standaloneFn(source, t_exports.string(), "rand::string");
  },
  time(source) {
    return standaloneFn(source, t_exports.date(), "rand::time");
  },
  uuid(source) {
    return standaloneFn(source, t_exports.uuid(), "rand::uuid");
  },
  ulid(source) {
    return standaloneFn(source, t_exports.string(), "rand::ulid");
  }
};

// src/functions/standalone/search.ts
var span = t_exports.object({ s: t_exports.number(), e: t_exports.number() });
var search = {
  /** `search::analyze(analyzer, value)`: the tokens `value` is analysed into. */
  analyze(analyzer2, value2) {
    return standaloneFn(
      analyzer2,
      t_exports.array(t_exports.string()),
      "search::analyze",
      analyzer2,
      value2
    );
  },
  /**
   * `search::highlight(prefix, suffix, ref)`: the text of the field matched by
   * the `@ref@` clause, with each matched term wrapped in `prefix`/`suffix`.
   *
   * `fieldRef` supplies the query context. The match is identified by `ref`,
   * which must equal the N of a `.search(value, N)` clause in the same
   * statement.
   */
  highlight(fieldRef, prefix, suffix, ref) {
    const ctx = fieldRef[__ctx];
    return standaloneFn(
      fieldRef,
      t_exports.string(),
      "search::highlight",
      intoWorkable(ctx, t_exports.string(), prefix),
      intoWorkable(ctx, t_exports.string(), suffix),
      literalWorkable(ctx, t_exports.number(), String(matchRef(ref)))
    );
  },
  /**
   * `search::offsets(ref)`: the matched spans of the `@ref@` clause, keyed by
   * field. `fieldRef` supplies the query context; see {@link search.highlight}.
   */
  offsets(fieldRef, ref) {
    const ctx = fieldRef[__ctx];
    return standaloneFn(
      fieldRef,
      t_exports.object({}),
      "search::offsets",
      literalWorkable(ctx, t_exports.number(), String(matchRef(ref)))
    );
  },
  /**
   * `search::score(ref)`: the BM25 relevance of the `@ref@` clause. `fieldRef`
   * supplies the query context; see {@link search.highlight}.
   */
  score(fieldRef, ref) {
    const ctx = fieldRef[__ctx];
    return standaloneFn(
      fieldRef,
      t_exports.number(),
      "search::score",
      literalWorkable(ctx, t_exports.number(), String(matchRef(ref)))
    );
  }
};

// src/functions/standalone/session.ts
var session = {
  ac(source) {
    return standaloneFn(source, t_exports.option(t_exports.string()), "session::ac");
  },
  db(source) {
    return standaloneFn(source, t_exports.option(t_exports.string()), "session::db");
  },
  id(source) {
    return standaloneFn(source, t_exports.uuid(), "session::id");
  },
  ip(source) {
    return standaloneFn(source, t_exports.string(), "session::ip");
  },
  ns(source) {
    return standaloneFn(source, t_exports.option(t_exports.string()), "session::ns");
  },
  origin(source) {
    return standaloneFn(source, t_exports.option(t_exports.string()), "session::origin");
  },
  rd(source) {
    return standaloneFn(source, t_exports.option(t_exports.record()), "session::rd");
  },
  token(source) {
    return standaloneFn(source, t_exports.option(t_exports.object({})), "session::token");
  }
};

// src/functions/standalone/set.ts
var set_ = {
  difference(a, b) {
    return standaloneFn(a, a[__type], "set::difference", a, b);
  },
  intersect(a, b) {
    return standaloneFn(a, a[__type], "set::intersect", a, b);
  },
  len(value2) {
    return standaloneFn(value2, t_exports.number(), "set::len", value2);
  },
  union(a, b) {
    return standaloneFn(a, a[__type], "set::union", a, b);
  }
};

// src/functions/standalone/sleep.ts
function sleep(duration2) {
  return standaloneFn(duration2, t_exports.string(), "sleep", duration2);
}

// src/functions/standalone/time.ts
var time = {
  // Functions
  now(source) {
    return standaloneFn(source, t_exports.date(), "time::now");
  },
  timezone(source) {
    return standaloneFn(source, t_exports.string(), "time::timezone");
  },
  // Constants
  epoch(source) {
    return standaloneConst(source, t_exports.date(), "time::epoch");
  },
  minimum(source) {
    return standaloneConst(source, t_exports.date(), "time::minimum");
  },
  maximum(source) {
    return standaloneConst(source, t_exports.date(), "time::maximum");
  },
  // Conversion functions
  fromMillis(ms) {
    return standaloneFn(ms, t_exports.date(), "time::from_millis", ms);
  },
  fromMicros(us) {
    return standaloneFn(us, t_exports.date(), "time::from_micros", us);
  },
  fromNanos(ns) {
    return standaloneFn(ns, t_exports.date(), "time::from_nanos", ns);
  },
  fromSecs(s) {
    return standaloneFn(s, t_exports.date(), "time::from_secs", s);
  },
  fromUnix(s) {
    return standaloneFn(s, t_exports.date(), "time::from_unix", s);
  },
  fromUlid(ulid) {
    return standaloneFn(ulid, t_exports.date(), "time::from_ulid", ulid);
  },
  fromUuid(uuid) {
    return standaloneFn(uuid, t_exports.date(), "time::from_uuid", uuid);
  },
  // Aggregation functions
  timeMin(arr) {
    return standaloneFn(arr, t_exports.date(), "time::min", arr);
  },
  timeMax(arr) {
    return standaloneFn(arr, t_exports.date(), "time::max", arr);
  }
};

// src/functions/standalone/type.ts
var type_ = {
  // Casting functions
  array(value2) {
    return standaloneFn(value2, t_exports.array(t_exports.string()), "type::array", value2);
  },
  bool(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::bool", value2);
  },
  datetime(value2) {
    return standaloneFn(value2, t_exports.date(), "type::datetime", value2);
  },
  float(value2) {
    return standaloneFn(value2, t_exports.number(), "type::float", value2);
  },
  int(value2) {
    return standaloneFn(value2, t_exports.number(), "type::int", value2);
  },
  point(value2) {
    return standaloneFn(value2, t_exports.point(), "type::point", value2);
  },
  number(value2) {
    return standaloneFn(value2, t_exports.number(), "type::number", value2);
  },
  string(value2) {
    return standaloneFn(value2, t_exports.string(), "type::string", value2);
  },
  of(value2) {
    return standaloneFn(value2, t_exports.string(), "type::of", value2);
  },
  table(value2) {
    return standaloneFn(value2, t_exports.string(), "type::table", value2);
  },
  uuid(value2) {
    return standaloneFn(value2, t_exports.string(), "type::uuid", value2);
  },
  // Type check functions
  isArray(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_array", value2);
  },
  isBool(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_bool", value2);
  },
  isBytes(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_bytes", value2);
  },
  isCollection(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_collection", value2);
  },
  isDatetime(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_datetime", value2);
  },
  isDecimal(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_decimal", value2);
  },
  isDuration(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_duration", value2);
  },
  isFloat(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_float", value2);
  },
  isGeometry(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_geometry", value2);
  },
  isInt(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_int", value2);
  },
  isLine(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_line", value2);
  },
  isNone(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_none", value2);
  },
  isNull(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_null", value2);
  },
  isMultiline(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_multiline", value2);
  },
  isMultipoint(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_multipoint", value2);
  },
  isMultipolygon(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_multipolygon", value2);
  },
  isNumber(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_number", value2);
  },
  isObject(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_object", value2);
  },
  isPoint(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_point", value2);
  },
  isPolygon(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_polygon", value2);
  },
  isRange(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_range", value2);
  },
  isRecord(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_record", value2);
  },
  isString(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_string", value2);
  },
  isUuid(value2) {
    return standaloneFn(value2, t_exports.bool(), "type::is_uuid", value2);
  }
};

// src/functions/standalone/value.ts
var value = {
  diff(a, b) {
    return standaloneFn(a, t_exports.string(), "value::diff", a, b);
  },
  patch(value2, diff) {
    return standaloneFn(value2, t_exports.string(), "value::patch", value2, diff);
  }
};

// src/functions/standalone/vector.ts
function vectorFn(type, fn2, ...args) {
  const source = args.find((arg) => isWorkable(arg));
  if (!source) {
    throw new TypeError(
      `${fn2}() needs at least one workable argument to bind the query context; wrap literal arrays with db.value() when every argument is a literal`
    );
  }
  const ctx = source[__ctx];
  const params = args.map(
    (arg) => isWorkable(arg) ? arg : intoWorkable(ctx, t_exports.array(t_exports.number()), arg)
  );
  return standaloneFn(source, type, fn2, ...params);
}
var vectorType = t_exports.array(t_exports.number());
var vector = {
  add(...args) {
    return vectorFn(vectorType, "vector::add", ...args);
  },
  angle(...args) {
    return vectorFn(t_exports.number(), "vector::angle", ...args);
  },
  cross(...args) {
    return vectorFn(vectorType, "vector::cross", ...args);
  },
  divide(...args) {
    return vectorFn(vectorType, "vector::divide", ...args);
  },
  dot(...args) {
    return vectorFn(t_exports.number(), "vector::dot", ...args);
  },
  magnitude(a) {
    return standaloneFn(a, t_exports.number(), "vector::magnitude", a);
  },
  multiply(...args) {
    return vectorFn(vectorType, "vector::multiply", ...args);
  },
  normalize(a) {
    return standaloneFn(a, vectorType, "vector::normalize", a);
  },
  project(...args) {
    return vectorFn(vectorType, "vector::project", ...args);
  },
  subtract(...args) {
    return vectorFn(vectorType, "vector::subtract", ...args);
  },
  // Distance functions
  /**
   * The distance the KNN operator computed for the row in the same query
   * (`vector::distance::knn()`). Valid only in a query with a `knn()` predicate.
   */
  distanceKnn(source) {
    return standaloneFn(source, t_exports.number(), "vector::distance::knn");
  },
  distanceChebyshev(...args) {
    return vectorFn(t_exports.number(), "vector::distance::chebyshev", ...args);
  },
  distanceEuclidean(...args) {
    return vectorFn(t_exports.number(), "vector::distance::euclidean", ...args);
  },
  distanceHamming(...args) {
    return vectorFn(t_exports.number(), "vector::distance::hamming", ...args);
  },
  distanceMahalanobis(...args) {
    return vectorFn(t_exports.number(), "vector::distance::mahalanobis", ...args);
  },
  distanceManhattan(...args) {
    return vectorFn(t_exports.number(), "vector::distance::manhattan", ...args);
  },
  distanceMinkowski(a, b, p) {
    return vectorFn(t_exports.number(), "vector::distance::minkowski", a, b, p);
  },
  // Similarity functions
  similarityCosine(...args) {
    return vectorFn(t_exports.number(), "vector::similarity::cosine", ...args);
  },
  similarityJaccard(...args) {
    return vectorFn(t_exports.number(), "vector::similarity::jaccard", ...args);
  },
  similarityPearson(...args) {
    return vectorFn(t_exports.number(), "vector::similarity::pearson", ...args);
  },
  similaritySpearman(...args) {
    return vectorFn(t_exports.number(), "vector::similarity::spearman", ...args);
  }
};

// src/schema/api.ts
var ApiEndpointSchema = class {
  constructor(path, methods) {
    this.path = path;
    this.methods = methods;
  }
  path;
  methods;
};
function api(path, methods) {
  return new ApiEndpointSchema(path, methods);
}

// src/schema/ddl/entities.ts
function analyzer(name, options) {
  return {
    kind: "analyzer",
    name,
    key: name,
    previousNames: options.previousNames,
    define: ({ overwrite } = {}) => {
      const parts = ["DEFINE ANALYZER"];
      if (overwrite) parts.push("OVERWRITE");
      parts.push(name, "TOKENIZERS", upper(options.tokenizers));
      if (options.filters?.length) {
        parts.push("FILTERS", upper(options.filters));
      }
      if (options.comment) parts.push("COMMENT", quote(options.comment));
      return `${parts.join(" ")};`;
    },
    remove: (key = name) => `REMOVE ANALYZER ${key};`
  };
}
function upper(values) {
  return values.map((value2) => value2.toUpperCase()).join(", ");
}
function param(name, options) {
  const bare = name.replace(/^\$/, "");
  return {
    kind: "param",
    name: bare,
    key: bare,
    previousNames: options.previousNames,
    define: ({ overwrite } = {}) => {
      const parts = ["DEFINE PARAM"];
      if (overwrite) parts.push("OVERWRITE");
      parts.push(`$${bare}`, "VALUE", options.value);
      if (options.comment) parts.push("COMMENT", quote(options.comment));
      return `${parts.join(" ")};`;
    },
    remove: (key = bare) => `REMOVE PARAM $${key.replace(/^\$/, "")};`
  };
}
function storedFunction(name, options) {
  const full = name.startsWith("fn::") ? name : `fn::${name}`;
  return {
    kind: "function",
    name: full,
    // INFO FOR DB keys functions by their bare name
    key: full.replace(/^fn::/, ""),
    previousNames: options.previousNames,
    define: ({ overwrite } = {}) => {
      const args = (options.args ?? []).map(([argName, type]) => `$${argName.replace(/^\$/, "")}: ${type}`).join(", ");
      const parts = ["DEFINE FUNCTION"];
      if (overwrite) parts.push("OVERWRITE");
      parts.push(`${full}(${args})`);
      if (options.returns) parts.push("->", options.returns);
      parts.push(`{ ${options.body.trim()} }`);
      if (options.permissions) parts.push("PERMISSIONS", options.permissions);
      if (options.comment) parts.push("COMMENT", quote(options.comment));
      return `${parts.join(" ")};`;
    },
    remove: (key = full) => `REMOVE FUNCTION ${key.startsWith("fn::") ? key : `fn::${key}`};`
  };
}
function sequence(name, options = {}) {
  return {
    kind: "sequence",
    name,
    key: name,
    previousNames: options.previousNames,
    define: ({ overwrite } = {}) => {
      const parts = ["DEFINE SEQUENCE"];
      if (overwrite) parts.push("OVERWRITE");
      parts.push(
        name,
        "BATCH",
        String(options.batch ?? 1e3),
        "START",
        String(options.start ?? 0)
      );
      return `${parts.join(" ")};`;
    },
    remove: (key = name) => `REMOVE SEQUENCE ${key};`
  };
}
var BEARER_DURATION = {
  grant: "4w2d",
  token: "1h",
  session: "NONE"
};
function access(name, options) {
  const type = options.type ?? "RECORD";
  if (type !== "BEARER" && options.duration?.grant !== void 0) {
    throw new OrmError(
      `Access ${name} is a ${type} access, and a grant duration only applies to a BEARER one. Remove it from the duration.`
    );
  }
  const recordJwt = type === "RECORD" ? options.jwt : void 0;
  const opaque = type === "RECORD" && !(recordJwt?.url && !recordJwt.key) || type === "JWT" && options.url === void 0;
  return {
    kind: "access",
    name,
    key: name,
    previousNames: options.previousNames,
    opaque,
    define: ({ overwrite } = {}) => {
      const parts = ["DEFINE ACCESS"];
      if (overwrite) parts.push("OVERWRITE");
      parts.push(name, "ON DATABASE TYPE", type);
      if (type === "RECORD") parts.push(...recordClauses(options));
      if (type === "JWT")
        parts.push(...jwtClauses(options));
      if (type === "BEARER") {
        parts.push("FOR", options.for);
      }
      const durations = durationClauses(options, type);
      if (durations) parts.push("DURATION", durations);
      if (options.comment) parts.push("COMMENT", quote(options.comment));
      return `${parts.join(" ")};`;
    },
    remove: (key = name) => `REMOVE ACCESS ${key} ON DATABASE;`
  };
}
function recordClauses(options) {
  const record = options;
  const parts = [];
  if (record.jwt) {
    parts.push("WITH JWT", ...jwtClauses({ type: "JWT", ...record.jwt }));
  }
  for (const [clause, query] of [
    ["SIGNUP", record.signup],
    ["SIGNIN", record.signin],
    ["AUTHENTICATE", record.authenticate]
  ]) {
    if (query) parts.push(clause, wrapClause(query));
  }
  return parts;
}
function wrapClause(query) {
  const body = query.trim().replace(/;\s*$/, "");
  const block = /;/.test(body) || /^(LET|IF|RETURN|THROW|FOR|BEGIN)\b/i.test(body);
  return block ? `{ ${body}; }` : `(${body})`;
}
function jwtClauses(options) {
  if (options.url) return ["URL", quote(options.url)];
  const parts = ["ALGORITHM", options.algorithm ?? "HS512"];
  if (options.key) parts.push("KEY", quote(options.key));
  if (options.issuerKey)
    parts.push("WITH ISSUER KEY", quote(options.issuerKey));
  return parts;
}
function durationClauses(options, type) {
  const { duration: duration2 } = options;
  const parts = [];
  if (type === "JWT" && options.url) {
    return `FOR SESSION ${duration2?.session ?? "NONE"}`;
  }
  if (type === "RECORD" && options.jwt) {
    return `FOR TOKEN ${duration2?.token ?? "1h"}, FOR SESSION ${duration2?.session ?? "NONE"}`;
  }
  if (type === "BEARER") {
    parts.push(`FOR GRANT ${duration2?.grant ?? BEARER_DURATION.grant}`);
    parts.push(`FOR TOKEN ${duration2?.token ?? BEARER_DURATION.token}`);
    parts.push(`FOR SESSION ${duration2?.session ?? BEARER_DURATION.session}`);
    return parts.join(", ");
  }
  if (duration2?.token) parts.push(`FOR TOKEN ${duration2.token}`);
  if (duration2?.session) parts.push(`FOR SESSION ${duration2.session}`);
  return parts.join(", ");
}
var CONFIG_KEYS = { GRAPHQL: "GraphQL", API: "API" };
function config(kind, options = {}) {
  return {
    kind: "config",
    name: kind,
    key: CONFIG_KEYS[kind],
    define: ({ overwrite } = {}) => {
      const parts = ["DEFINE CONFIG"];
      if (overwrite) parts.push("OVERWRITE");
      parts.push(kind);
      if (kind === "GRAPHQL") {
        parts.push("TABLES", exposure(options.tables));
        parts.push("FUNCTIONS", exposure(options.functions));
      } else if (options.permissions) {
        parts.push("PERMISSIONS", options.permissions);
      }
      return `${parts.join(" ")};`;
    },
    remove: (key = kind) => `REMOVE CONFIG ${key === "GraphQL" ? "GRAPHQL" : key};`
  };
}
function exposure(value2) {
  if (value2 === void 0 || value2 === "AUTO") return "AUTO";
  if (value2 === "NONE") return "NONE";
  return `INCLUDE ${value2.join(", ")}`;
}

// src/schema/ddl/generate.ts
function generateSchema(orm2, options = {}) {
  const overwrite = options.mode !== "if-not-exists";
  const statements = [];
  const skipped = [];
  for (const schema of Object.values(orm2.tables)) {
    statements.push(
      ...schemaStatements(schema, {
        overwrite: true,
        tables: orm2.tables,
        orm: orm2
      }).map((s) => retarget(s, overwrite))
    );
    skip(schema, skipped);
  }
  return { statements, skipped };
}
function retarget(statement, overwrite) {
  return overwrite ? statement : {
    ...statement,
    sql: statement.sql.replace(" OVERWRITE ", " IF NOT EXISTS ")
  };
}
function skip(schema, into) {
  const computed = new Set(
    "computedFields" in schema ? schema.computedFields : []
  );
  for (const [name, type] of Object.entries(
    schema._fields
  )) {
    if (computed.has(name)) continue;
    const fn2 = type._default;
    if (typeof fn2 === "function") {
      into.push({
        path: `${schema.tb}.${name}`,
        reason: "its default is a function, which only the client can run; use a value or expr()"
      });
    }
  }
}
function toSurql(schema) {
  return `${schema.statements.map((s) => s.sql).join("\n")}
`;
}

// src/schema/function.ts
var FunctionSchema = class {
  constructor(name, params, returns) {
    this.name = name;
    this.params = params;
    this.returns = returns;
  }
  name;
  params;
  returns;
};
function fn(name, params, returns) {
  const schema = new FunctionSchema(name, params, returns);
  const callable = (source, ...args) => {
    return standaloneFn(
      source,
      returns,
      `fn::${name}`,
      ...args
    );
  };
  callable.schema = schema;
  return callable;
}
export {
  ANY,
  AbstractType,
  AnyType,
  ApiClient,
  ApiEndpointSchema,
  ArrayType,
  BatchQuery,
  BigIntType,
  BoolType,
  BytesType,
  CreateQuery,
  DateType,
  DecimalType,
  DeleteQuery,
  DuplicateSurrealError,
  DurationType,
  EdgeSchema,
  FloatType,
  FunctionSchema,
  GeometryType,
  GraphType,
  InsertQuery,
  IntType,
  LiteralType,
  LiveQuery,
  LiveSubscription,
  NeverType,
  NoneType,
  NullType,
  NumberType,
  ObjectType,
  OptionType,
  Orm,
  OrmError,
  PointType,
  QueryDecodeError,
  QueryStore,
  RangeType,
  RecordType,
  RelateQuery,
  SelectQuery,
  SetType,
  Store,
  StringType,
  SurqlExpression,
  TableSchema,
  TableWriter,
  Transaction,
  TypeParseError,
  UnionType,
  UpdateQuery,
  UpsertQuery,
  UuidType,
  ValidationError,
  WhereRule,
  __ctx,
  __display,
  __type,
  access,
  analyzer,
  and,
  api,
  applyOverlay,
  authenticatedAs,
  bytes,
  classifyFailure,
  config,
  count,
  createStore,
  crypto,
  defaultFetchOf,
  defineEvent,
  defineField,
  defineIndex,
  defineSchema,
  defineTable,
  displayContext,
  duration,
  edge,
  encoding,
  expr,
  flattenFields,
  fn,
  generateSchema,
  geo,
  http,
  indexedDbStorage,
  math,
  memoryStorage,
  meta,
  not,
  object,
  or,
  orm,
  ormOver,
  param,
  parse,
  printSurqlType,
  rand,
  registerLive,
  registerScoped,
  resolveFetchObject,
  schemaStatements,
  search,
  sequence,
  session,
  set_,
  sleep,
  storedFunction,
  structOf,
  t_exports as t,
  table,
  time,
  toSurql,
  type_,
  value,
  vector,
  where
};
