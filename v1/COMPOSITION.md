# Composing surqlize with surrealkit

`surqlize/surrealkit` puts surqlize's query builder on a schema that SurrealKit owns, and runs effect-surrealkit's statements and surqlize's queries in one transaction. This note records which of the two holds the schema, and why.

## The decision: SurrealKit's schema, read by surqlize

Write the schema once in SurrealKit's `.surql` files. `surrealkit compile` applies them to a temporary in-memory engine and reads back a v2 schema document. effect-surrealkit emits a module of table descriptors from that document. surqlize builds its tables with `fromTable(descriptor)` or `fromStore(store)`. [The example](../examples/checked-store/README.md) checks the target database separately after applying the schema.

The reasons, as the code of both shows them:

- **Compilation and deployment are separate.** The generated descriptors describe the compiled schema. Compare the deployed catalog with that schema to detect drift.
- **The descriptor says more than a surqlize table can.** It carries a schema per operation (`select`, `create`, `merge`, `content`) from the field-presence matrix, field permissions and the row a restricted session reads, every index with its columns, a relation's endpoints, views and functions. Going the other way, SurrealKit reading surqlize's tables, would lose what surqlize does not model and would still need the database to confirm the rest.
- **The descriptors are Effect Schemas, and so are surqlize's types since alpha.2.** Each surqlize field built from a descriptor decodes and checks by the generated schema itself: a string keeps its length check, an integer its range, a literal union its members, a record id its table and its brand. Both libraries decode the same value to the same type.
- **One migration tool.** SurrealKit owns tables from `fromTable()` and `fromStore()`. surqlize [refuses to generate or apply their definitions](../tests/unit/surrealkit/ownership.test.ts), even alongside its own tables. To move a simple schema to surqlize, review the [one-time handoff](../README.md#transfer-a-simple-schema-to-orm-ownership-once) on a fresh database.

## What the mapping gives

| Generated | surqlize |
| --- | --- |
| `RecordIdFor("t")`, branded | `record<t>`, holding the brand: links resolve for `withFetch()`, `.out()` and `.in()` |
| a union of record ids | `record<a \| b>` |
| `Struct` | `object` of its fields |
| `Array` | `array` |
| `optionalKey`, `T \| undefined` | `option` |
| `NullOr(T)` | `null \| T` |
| `String`, a literal union of strings | `string`, holding the literals |
| `Int`, `Float`, `SurrealNumber` | `int`, `float`, `number` |
| `Duration`, `Uuid`, `Decimal` | the surqlize type of the same SDK class |
| `Bytes`, `Int64` | `bytes` (`Uint8Array`), `bigint` |
| `DateTime` | `any`, holding the SDK's `DateTime`: surqlize's `date` holds a `Date` |
| a relation table | an edge from its `in` tables to its `out` tables |

A field the database fills in on create (`DEFAULT`) may be left out of `.content()`; a field no write may set (`VALUE`, `COMPUTED`) is read-only, as a computed field is. `.withFetch()`, `.computed()` and `.attach()` work on a table from a module as on one from `table()`. Declare computed fields in the `.surql` so SurrealKit applies their definitions.

### Keys, projections and sessions

The builder takes the encoded record key from the generated id schema. For named tuples the descriptor supplies the position of each property. The builder snapshots the admitted key and retains native values, including the nanosecond precision of a DateTime. Generated relation endpoints use their declared key schemas. A wildcard accepts an SDK record from any table.

Select the read shape when constructing the table. A full row and a permission-limited row have distinct types and may have different optional keys. A projection retains the constraints on its selected fields. Fetch links before projecting them under aliases. For restricted reads use the connected server version as described in [the migration guide](../MIGRATING.md#from-100-alpha5). Permission checks remain the database's responsibility.

The create, merge and replacement codecs run on their own inputs. Keys and write restrictions declared by the descriptor apply even when optional validation of handwritten fields is disabled. Plain `table()` schemas still accept SDK keys and use their declared defaults.

## One transaction

Both libraries run on the SDK's `Surreal` service. `layer(surrealLayer)` adds effect-surrealkit's `SurrealClient` to the layer that provides it. Only the opener commits, cancels or retries.

- **[surqlize opens](../tests/integration/surrealkit.test.ts).** Inside `db.transaction(body)` on the Effect API, use `db.execute(query, tx)` and `tx.execute(statement, input)`. On the Promise API, use the transaction's query builders and `tx.surreal.execute(statement, [input])`.
- **[SurrealKit opens](../tests/integration/scoped.test.ts).** Import `kitTransaction` from `surqlize/surrealkit`. On either API, call `db.transactionWith(kitTransaction, body)`. Inside the body, use `tx.run(query)` and `tx.execute(statement, ...args)`. The tests run both operations in either order and check commit and rollback.

The [ordering fixture](../tests/integration/scoped.test.ts) starts at zero.
Use Kit to add one, then the ORM to set ten. A committed read returns ten.
Reverse the operations and the result is eleven. On rollback the next read
returns zero in either order.

Run queries from provisional models through the current transaction. Models move to the parent ORM only after confirmed commit. On the Promise API the static transaction type stays narrow. If the commit reply is lost, discard those models and read the database independently before retrying. See [the migration guide](../MIGRATING.md#from-100-alpha6).

A native function call uses the session. To call a function within a transaction, pass a bound query through the handle or execute a typed statement. A legacy transaction function call fails before dispatch.

## On the embedded engine

Keep one copy of `surrealdb` installed so the embedded engine and the generated schemas use the same SDK classes. See the [installation instructions](../README.md#installation) and the [server and embedded test jobs](../.github/workflows/ci.yml).
