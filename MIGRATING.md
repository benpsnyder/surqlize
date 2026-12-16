# Migrating from surqlize 0.1 to 1.0

This guide is for a project that uses surqlize 0.1 on the `surrealdb` 2.x SDK and moves to surqlize 1.0, which runs on the `surrealdb` 3.0 SDK (`3.0.0-alpha.15`). surqlize 1.0 is in alpha. It is a proposal on a fork, not a SurrealDB release.

The schema (`table`, `edge`, `t.*`) and the query builder (`db.select()`, `db.create()`, `.where()`, `.return()` and the rest) work as they did. What changes is the connection you give `orm()`, and the parts of surqlize that touch the SDK. Each section below names one change, with a "Before" (surqlize 0.1 on `surrealdb` 2.x) and an "After" (surqlize 1.0 on `surrealdb` 3.0).

This guide covers what surqlize users meet. For every 2.x call of the SDK itself and its 3.0 form, see [the SDK's MIGRATING.md](https://github.com/benpsnyder/surrealdb.js/blob/v3-effect-alpha.15/MIGRATING.md).

## Live views and the 0.1 return test

Keep one store per authenticated client and installation. A pending read
can outlive a view. Await `store.close()` before releasing the client,
and `stop.close()` to finish a live subscription's cleanup. A stale view
can still display its last good projection while it waits for a fresh
snapshot. Check the reason before relying on the current data.

The [checked-store example](examples/checked-store/README.md#start-with-an-existing-row)
runs the old JavaScript packages and both current APIs against one
disposable database. It also records the declaration limitation in the
original published 0.1.0 package. Preserve a matched backup when changing
the schema, migration history or queued writes.

## From 1.0.0-alpha.13

Keep SDK alpha.15 and Kit rc.13. No schema or queue conversion is needed.
The [component examples](README.md#one-store-for-the-ui-examples) share a
typed task store. In Solid, import the control-flow components and narrow
one snapshot before reading its rows. Returning to alpha.13 restores the
older examples. Keep the corrected component code in your application.

## From 1.0.0-alpha.12

Install SDK alpha.15 once and keep Kit rc.13. Close active stores and
the previous client before upgrading. See the SDK’s [session cleanup
notes](https://github.com/benpsnyder/surrealdb.js/blob/v3-effect-alpha.15/MIGRATING.md#session-cleanup-from-alpha15).
Regenerating the checked examples with rc.13 keeps their existing build
metadata. The queue format, schema and stored records need no conversion.

**IndexedDB.** Consecutive edits to a handwritten record can share one
commit when they are already waiting behind the same local write.
A storage notification can therefore observe several committed edits.
Treat it as a signal to refresh. A subscriber exception goes to the
host’s error reporter and cannot turn a committed edit into a failed save.
An aborted replacement rejects the initiating edit. The previous row
remains and later edits keep their own save attempts. A missing server
reply still requires independent reconciliation.

**Custom storage.** Leave `groupPendingEdits` unset to compare each
eligible shared edit separately. Opt in only with atomic `appendOrReplace`, cross-owner
claims and revision checks. Rejecting a transaction must leave the old row
intact. Adapters with per-edit validation or commit hooks should keep the
default. Generated writes, deletes and attempted operations stay separate.
See the [offline example](README.md#saving-a-burst-of-offline-edits) for
transaction counts and the browser check.

**Returning to alpha.12.** Close the stores, reconcile uncertain writes and
restore the previous package, generated modules and lockfile together.
Already combined edits remain one durable operation. Returning to the
earlier build cannot recover intermediate values or reverse a server write.

## From 1.0.0-alpha.11

Keep SDK alpha.14 and Kit rc.13. Update the Surqlize package and lockfile
together. The change affects the in-memory index of direct live views.
No schema, generated descriptor or outbox conversion is needed. A query
still publishes a new snapshot on each change. A large view can spend
more time copying rows than finding the changed row.

To return, restore the alpha.11 package and lockfile. Close active stores
before restarting, and reconcile any pending writes before replay.

## From 1.0.0-alpha.10

Install SDK alpha.14 once and regenerate Kit modules with rc.13.
Keep the previous lockfile and generated modules together. To roll back,
restore alpha.10, SDK alpha.13 and Kit rc.12 together. Check stored state
before retrying writes after a short batch reply. SDK alpha.14 can reject
an early block return before sending the batch to older servers. See
[batch control flow](https://github.com/benpsnyder/surrealdb.js/blob/v3-effect-alpha.14/MIGRATING.md#early-exits-in-a-batch-from-alpha14).

## From 1.0.0-alpha.9

For alpha.10, install one SDK alpha.13 instance. Regenerate Kit modules and manifests
with the rc.12 emitter. The minimum peer versions are unchanged.

Batch separators now start on a fresh line. Earlier versions could let a
trailing line comment in a trusted expression hide a later statement.
Review affected batches against stored records before replaying any
writes. An unexpected answer count now fails with `OrmError` before
decoding, even when a custom retry predicate would accept any error.

Direct live views now wait until an interior deletion to build the
position arrays. The first interior deletion can take time proportional
to the rows left in the view. Applications keep the same keys and
snapshot order. Draining the view releases its row index.

This index lives in memory. No stored record, pending write or migration
history needs rewriting. To return to alpha.9, restore SDK alpha.12, Kit
rc.11, the generated modules and the previous lockfile together. First
reconcile any write for which the server reply was lost.

## From 1.0.0-alpha.8

For alpha.9, use one SDK alpha.12 installation. When you use generated modules,
regenerate them with the rc.11 emitter. For a return to alpha.8 restore
the previous generated files, SDK alpha.11, Kit rc.10 and lockfile
together. The direct store index is in memory. This change requires no
migration of stored rows or pending writes.

A direct query can spend more memory when first loaded and less CPU
processing a burst of changes. Measure both for a short-lived view.
A published snapshot stays independent of subsequent updates. Continue
to await live cleanup and reconcile uncertain writes before changing
installations. For mixed operations see [both transaction openers](v1/COMPOSITION.md#one-transaction).

## From 1.0.0-alpha.7

The intermediate alpha.8 release used SDK alpha.11 and Kit rc.10. For
alpha.14, use the [current installation](#installing). Keep the previous
lockfile and generated modules together. Before switching back
to alpha.7, reconcile pending writes and restore its SDK alpha.10 and
Kit rc.9 pins. Verify the restored catalog and queue before reopening
the application.

A disposed store now exposes an empty `pending.getSnapshot()` and
`pending.unresolved()`. Active listeners receive the empty view once.
An empty list after disposal gives no information about delivery. Keep
the write receipt for an operation already in flight. To inspect or
reconcile durable writes, open the same storage and scope under the
original owner in a new store and await `store.ready`.

Treat `stale: true` as a request to wait for a fresh result. A newer
live edit or deletion can arrive while the outbox is clearing a write.
The direct view keeps the last change it applied and schedules a read.
An event during an active read invalidates that read. Until the next
successful read, the last confirmed projection stays visible and any
refresh error remains available.

## From 1.0.0-alpha.6

For the current release install one SDK alpha.15 instance. When using Kit, regenerate the contracts and manifest with rc.13. The optional adapter marks imported tables as externally managed. Apply their definitions through Kit. To transfer ownership, review the complete document with `handoffSchema` and test both owners separately on fresh databases. Any reported loss stops conversion. See the [standalone application](examples/checked-store/README.md).

For a Kit-owned transaction use `db.transactionWith(kitTransaction, body)`. Use `tx.run(query)` inside the body for ORM models. A model statement prepared against the parent can no longer be executed on a different transaction. The protocol binder can return a service-free Effect to check scope. Direct callers that inspected `statement.bind().value` must narrow the result or execute the statement through its owner. Plain projections remain composable.

A provisional model can build a query, but that query must run through the current scope. Wait for an acknowledged commit before using the model on the parent. Discard models from canceled, interrupted, superseded and uncertain attempts. An unknown outcome requires an independent read before any retry.

## Pending writes from alpha.6 and earlier

Before opening a persistent queue, stop every older tab or writer, back up the queue and database together and verify the original owner. The old records lack delivery information. Treat each one as possibly committed.

1. Choose a stable, non-secret scope key for the server, namespace, database and owner. Supply `outboxScope: { key, current, legacy: "review" }` alongside `storage` only after checking ownership. A queue with mixed or unknown owners requires manual separation first. Without this opt-in, `store.ready` rejects on an unscoped record. No automatic send occurs.
2. Await `store.ready`. Each adopted operation has a durable ID and revision. Remove the legacy option after conversion. Reopening the queue retains the same outstanding decisions. A new scope cannot claim a converted entry.
3. Inspect `store.pending.unresolved()` and [resolve each operation](README.md#optimistic-and-offline-writes) against independent evidence. Preserve current rows, including edits made since the first request. A missing reply alone never authorizes another write. Keep other writers quiescent while proving that a write was never applied.
4. Before reverting the code, settle every pending write, verify the final effects independently and retain a compatible backup. Older code cannot read the version-two envelopes. Do not hand an unsettled queue to a prior reader.

### Record identity during reconciliation

Use the unescaped table name when defining a table. An SDK `RecordId`
carries that name in `id.table.name`. Its printed form can include quoting.
Before adopting an older queue, check any nested record links to tables
that need quoting against the original writes. Earlier writers could store
the printed table spelling. If the stored key is ambiguous, retain the
backup and reconcile it independently before dispatch.

A pending edit to `task:1` blocks the same record whether the application
used `1n` or `1`. The string `"1"` remains a different key. Use `bigint`
for large integers to preserve every digit. Normalization for comparison
cannot recover precision already lost by a JavaScript number. The same
rule applies inside tuple and object keys. A date and an SDK datetime
match only at the same instant, including nanoseconds. This comparison
does not rewrite the submitted values.

## Migration history from alpha.6 and earlier

**Back up the database and test a restore before upgrading the migration writer.** Older versions select an inverse by a millisecond timestamp. If two applications share a timestamp, or the clock moves backwards, an older client can reverse the wrong migration and remove a populated table. An earlier client can also show a preview and execute a different change after confirmation.

Use a single writer version for each database. Stop older writers before the first new change. Each new entry records its application order and a checksum covering its timestamp, position, forward text and inverse. The checksums detect accidental changes. Restrict write access to migration history to the migration owner. History contains a reserved `_migrations:__surqlize_head` record. Read entries with `applied()` or the CLI status command. Keep the marker and the entries together when making a backup.

The new writer can extend an unambiguous older history. It stops on tied legacy timestamps, an invalid position or a history that no longer matches its marker. The time order of multiple legacy entries alone cannot prove which change came last. Automatic undo stops at that boundary. Compare the applied changes, catalog and populated rows against a verified backup and the original change records. Rehearse recovery on a copy. Guessing an order from record ids can remove data.

To approve exactly what you reviewed, pass the result of `plan` as the final argument to `migrate(client, definitions, options, preview)` or the selected history entry to `rollback(client, entry)`. The Effect equivalents are `Migrator.migrate(definitions, options, preview)` and `Migrator.rollback(entry)`. The CLI does this for its previews. A changed selection requires a new preview. Keep other schema tools idle while applying changes. The shared revision coordinates cooperating migration writers.

If the connection closes during a migration or undo, the database may have committed the change. Reconnect and check the schema, history and affected rows before deciding what to do. Reinstalling an old package cannot restore a database. To go back to an old writer, restore the compatible database backup, code, generated files and lockfile together, then reconcile later writes.

### Preserve issued sequence numbers

Keep each existing sequence's name, `BATCH` and `START` unchanged. The textual definition returned by `INFO FOR DB` contains the starting value and batch size. It omits the next number. Some releases expose a separate `resume` value in `INFO FOR DB STRUCTURE`. The migration history has no portable way to restore that value. Changing the definition or recreating it can issue a number that was already used. Planning now refuses automatic changes, renames and removals of existing sequences, including removals requested with `removeMissing`.

You can still add a sequence. Put it in its own migration if you will need to undo other changes independently. Rollback stops before running any inverse that would remove or recreate a sequence, including older recorded instructions. If a change is necessary, stop writers, verify the last issued numbers against an independent record, and rehearse the change on a restored copy. Verify that the next issued number exceeds all previous ones before resuming writes.

In-place changes now record an inverse that overwrites only the changed definition. Removed and renamed definitions still use plain creation for the old name. Existing history is left intact. Preview older inverses and verify them on a copy before applying them.

### Renaming a populated string field on 4.x

On a populated SCHEMAFULL table, a new required field needs an existing-row migration. Use the following narrow path for one required string, optionally protected by one synchronous unique index. Declare the destination with `.was("username")`. Keep the table and grants unchanged. Other fields, custom grants, events, a differently shaped index or an unsupported conversion need a separate authored migration.

Stop application writers, back up and verify a restore first. Run each phase separately with its own preview. For example, start the copy with the following options.

```ts
import { t, table } from "surqlize";
import { plan, migrate } from "surqlize/migrate";

const account = table("account", { displayName: t.string().was("username") });
const copy = {
  existingRows: {
    kind: "rename-string", table: "account",
    from: "username", to: "displayName", phase: "copy",
  },
} as const;
const preview = await plan(client, [account], copy);
// Inspect preview.up and preview.down and confirm the database and history.
await migrate(client, [account], copy, preview);
```

1. The `copy` phase creates the required field, fills it from the old one and checks equality before committing. The original field and index remain available. A transient empty string only exists inside the transaction.
2. If the table has a unique index, declare that index on the target and review a new `repoint` plan. The server builds the index from committed values. Verify that a duplicate is still refused.
3. The `retire` plan checks both columns again before removing the original. Verify values and permissions on a second session and require an empty follow-up plan. Roll back in reverse order using the reviewed history entries.

Between steps and after each reversal, observe `(INFO FOR TABLE account).migrations.progress` until it is absent. Recheck the populated rows and index before proceeding. A conflict requires a fresh review. A missing reply requires checking the actual history and catalog first. Never run individual statements from a preview manually. The public migration call keeps the rewrite, guard checks and history update together. On 3.x use the normal rename path. The 4.x option requires an identified server version.

### Changing a full-text analyzer

Pause other writers while changing the schema. On a populated table, changing an analyzer under its existing name can change tokenization while the old search terms remain indexed. Use a new analyzer name. On 3.x a synchronous index build can only see a previously committed analyzer. A background build can report success before the index works.

For a populated 3.x table, use three separately reviewed migrations, each with a complete definition of the objects you intend to keep.

1. Declare the new analyzer alongside the old one. Leave the index on the old analyzer.
2. Switch the index to the new analyzer while both exist. On 3.0.5, or when using a query-only connection that cannot report a version, give the index a new name and supply the previous name through `previousNames`. An in-place rebuild on that version can leave different search results after a failed change. Verify searches using existing mixed-case text and compare the rows and index definitions.
3. Retire the old analyzer only after the new index works. Reverse the three steps in the opposite order to go back.

On 4.0.2 a populated index can switch to a new analyzer in one transaction. The migrator checks both directions and rechecks any required empty table inside the write transaction. If an older migration needs an unavailable analyzer during reversal, stop and verify recovery on a populated copy before proceeding.

## From 1.0.0-alpha.5

Upgrade the SDK and ORM together. Install SDK alpha.15 with this version of the ORM and regenerate any Kit modules with rc.13. Keep the previous lockfile and generated modules together if you need to return to alpha.5 and SDK alpha.7. Import the ORM and the optional adapter as ES modules so they share class identities.

**Function calls.** A native function call belongs to a session. The server can execute a native call outside a transaction even when the call carries a transaction id. Replace a transaction's `tx.run(greet, [name])` with a typed statement or a query bound to that transaction. For example, with `surql` from `surrealdb`, use ``await tx.surreal.query(surql`RETURN fn::greet(${name})`)`` inside a Promise transaction. For an Effect transaction, use ``yield* tx.query(surql`RETURN fn::greet(${name})`)``. The query returns one result per statement. An old JavaScript call to the transaction method is refused before dispatch. A session can still call `db.run(greet, [name])`.

**Generated keys.** For a key declared as `[city: string, at: datetime]`, use `db.select("reading", { at, city })` or `db.select("reading", [city, at])`. The descriptor supplies the order. Supply every named part exactly once. Preserve the tuple type when constructing SDK records and ranges separately. An array of unknown length cannot establish that the timestamp is the second component. Keep the named fields out of the written data. Read them from the returned row. Omitting the key still addresses the whole table. An explicit `undefined` argument on a generated table is an error.

**Reads and writes.** Use `fromTable(descriptor, { visibility: "visible", serverVersion: await client.version() })` or the equivalent `fromStore` option when the reader may lack a field. The default expects the full select shape. Choose the create input for new records and the content input for complete replacements, including `upsert().content()`. A replacement can require fields with create defaults. Merge inputs follow the field's removal rules. Generated keys and operation inputs are checked independently of the optional ORM validation setting.

**Restricted reads.** Obtain the version from the connected client before building a visible table or store. For conditional permissions inside an object, the adapter requires a supported stable server from 3.1.6, the earliest tested version that passed the restricted projection. A 3.0.5 fixture returned a nested value to a reader who should have seen only the public fields. On that line the adapter refuses the restricted view before a query starts. Select only known public fields through an explicit projection, or upgrade the server. This also applies when wrapping a Kit `readAs` descriptor for such a table. A visible schema describes which fields might be absent. Database permissions still belong on the server.

**Projection order.** Call `fetch("author")` before `return(post => ({ writer: post.author }))`. The builder resolves the requested link under its output alias. If you project first, the callback has already committed to the record id type. The reverse order now fails at construction.

**Stored writes.** A generated create that omits a server default preserves the existing default on an upsert. A repeated operation can still trigger an update event. If an answer is missing, reconcile the committed state independently. The outbox now preserves SDK DateTime values at nanosecond precision. Older readers cannot decode those entries. Before reverting, retain a backup and settle or reconcile pending writes with the new reader. Never delete an unsettled queue or treat changing dependencies as a data restore.

## Installing

The examples use the alpha.14 package. Use TypeScript 5.9 or later with strict checking. The SDK already requires that floor. Projects using 5.0 through 5.8 must upgrade their compiler. The alpha.5 fix for TS5114 lets TypeScript 7.1 check both entry points with `skipLibCheck: false`. Keep one installed copy each of the SDK and Effect. For generated tables use the matching `effect-surrealkit` rc.13 emitter and regenerate both the code and its manifest from the original schema document.

The `surrealdb` 3.0 SDK is not on npm. Install it, and surqlize, from git package refs. Each holds the built package, so nothing is built on install. surqlize's tags have the form `surqlize-<version>`, such as `surqlize-1.0.0-alpha.14`. `effect` 4 is a peer of the SDK and of surqlize, so install it too.

Before:

```json
{
  "dependencies": {
    "surqlize": "^0.1.0",
    "surrealdb": "^2.1.0"
  }
}
```

After:

```bash
bun add surqlize@github:benpsnyder/surqlize#surqlize-1.0.0-alpha.14 \
  surrealdb@github:benpsnyder/surrealdb.js#56990242a9d117e62ae44dc94cc6c6f2c8c85ab9 \
  effect@^4.1.7
```

```json
{
  "dependencies": {
    "effect": "^4.1.7",
    "surqlize": "github:benpsnyder/surqlize#surqlize-1.0.0-alpha.14",
    "surrealdb": "github:benpsnyder/surrealdb.js#56990242a9d117e62ae44dc94cc6c6f2c8c85ab9"
  }
}
```

- The README's [Installation](README.md#installation) section has the details for Bun and for pnpm.
- The 3.0 SDK is ESM only and needs Node 22.19 or later. A CommonJS program loads it with `require` of an ES module.
- Your project and surqlize must still resolve one copy of `surrealdb`. See [One copy of `surrealdb`](README.md#one-copy-of-surrealdb).

## The connection

### Connecting

In 2.x you made a `Surreal`, then connected it, signed in and chose a namespace and database. In 3.0 a client exists only once it is connected. `SurrealClient.connect()` from `surrealdb/promise` resolves once the connection is open and signed in.

- The namespace and database are brands: `Namespace("app")` and `Database("main")`, from `surrealdb`.
- `auth` is a function that returns the credentials. The password is `Redacted.make(...)`, from `effect`, so it never prints. The client asks `auth` again when it reconnects, so it signs in again by itself.

Before:

```ts
import { Surreal } from "surrealdb";
import { orm } from "surqlize";

const surreal = new Surreal();
await surreal.connect("ws://localhost:8000");
await surreal.signin({ username: "root", password: "root" });
await surreal.use({ namespace: "app", database: "main" });

const db = orm(surreal, user);
```

After:

```ts
import { Redacted } from "effect";
import { Database, Namespace } from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { orm } from "surqlize";

const surreal = await SurrealClient.connect("ws://localhost:8000", {
  namespace: Namespace("app"),
  database: Database("main"),
  auth: () => ({ username: "root", password: Redacted.make("root") }),
});

const db = orm(surreal, user);
```

- Close the client with `surreal.close()`, or declare it with `await using`.
- The address is typed by its scheme. A URL read from configuration goes through the SDK's `isWebSocketUrl()` first.
- SDK alpha.8 selects the namespace and database given to `connect`. When creating a database, define it explicitly in your setup and select it with `use` before querying.

### No unconnected client

0.1 code often built an ORM over a client that was never connected, to build or print queries: `orm(new Surreal(), user)`. 3.0 has no such client. To build queries with no server, connect a client over the SDK's test transport from `surrealdb/testing`.

Before:

```ts
import { Surreal } from "surrealdb";

const db = orm(new Surreal(), user);
console.log(db.select("user").toString());
```

After:

```ts
import { Layer } from "effect";
import { Surreal } from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import * as TestTransport from "surrealdb/testing";

const surreal = await SurrealClient.connect(
  Layer.provideMerge(Surreal.layer({}), TestTransport.layer()),
);
const db = orm(surreal, user);
console.log(db.select("user").toString());
```

### Sessions

`orm()` takes a client, or a session that the client's `newSession()` or a session's `fork()` gives. A session takes its namespace, database and `auth` as options, or later through `use()` and `signin()`. `forkSession()` is now `fork()`, and `closeSession()` is now `close()`. A token is an `AccessToken`, made from a `Redacted` string.

Before:

```ts
const tenant = await surreal.newSession();
await tenant.signin({ username: "root", password: "root" });
await tenant.use({ namespace: "app", database: "tenant_a" });

const session = await surreal.forkSession();
await session.authenticate(userToken);
const db = orm(session, user);
await session.closeSession();
```

After:

```ts
import { AccessToken, Database, Namespace } from "surrealdb";

const root = () => ({ username: "root", password: Redacted.make("root") });

const tenant = await surreal.newSession({
  namespace: Namespace("app"),
  database: Database("tenant_a"),
  auth: root,
});

const forked = await tenant.fork();
await forked.authenticate(AccessToken(Redacted.make(userToken)));
const db = orm(forked, user);
await forked.close();
```

A session from `newSession()` or `fork()`, and the client, work with `await using`.

### Which client a call needs

surqlize now checks at compile time that a connection can do what an entry needs.

| Call | Needs |
| --- | --- |
| `orm()` | A client over WebSocket (`ws://`, `wss://`), or a session of one. It needs live queries and interactive transactions. A client over HTTP does not compile. |
| `plan`, `migrate`, `rollback`, `applied`, `introspect` from `surqlize/migrate` | Any client, an HTTP client included. They only send `query`. |
| `db.batch()`, `db.transaction()`, `db.live()` | The ORM's client or session. Inside a transaction, `tx.batch()`, `tx.transaction()` and `tx.live()` fail with an `OrmError`. |
| `createStore(db)` | It follows a `SurrealClient`'s `statusChanges()` to tell when the connection drops. For an ORM over a session, pass `{ connection }`. |

Before:

```ts
const surreal = new Surreal();
await surreal.connect("http://localhost:8000");
const db = orm(surreal, user); // accepted
```

After:

```ts
const http = await SurrealClient.connect("http://localhost:8000", options);
orm(http, user); // does not compile: no live queries or interactive transactions
await migrate(http, [user]); // compiles: the migrator only sends queries

const ws = await SurrealClient.connect("ws://localhost:8000", options);
const db = orm(ws, user);
```

`orm()` no longer takes the request scope that 2.x's `surreal.withSignal()` returned. Use `db.withSignal()` instead (see [Retries, timeouts and signals](#retries-timeouts-and-signals)).

## Results typed by decoders

surqlize's own queries are typed as before: `await db.select("user")` gives typed, parsed rows.

A call you make on the client itself is different. In 3.0 it answers `unknown` unless you give it a `decoder`. A decoder is an Effect Schema or any Standard Schema, and every `t.*` type is one. There is no type argument such as `query<T>()` any more.

`.prepare()` now returns a `BoundQuery` with a `decoder`. Passing that decoder types the answer and runs it through the query's own parsing. In 0.1, a prepared query was typed but not parsed.

Before:

```ts
const [users] = await surreal.query<[User[]]>("SELECT * FROM user");

const prepared = db.select("user").prepare();
const [rows] = await surreal.query(prepared); // typed, not parsed
```

After:

```ts
import { Table } from "surrealdb";
import { t } from "surqlize";

const people = await surreal.select(new Table("person"), {
  decoder: t.array(t.object({ name: t.string() })),
}); // { name: string }[]

const sum = await surreal.run("fn::add", [1, 2], { decoder: t.number() }); // number

const prepared = db.select("user").prepare();
const [rows] = await surreal.query(prepared, { decoder: prepared.decoder }); // typed and parsed
```

A prepared query does not carry `.signal()`, `.requestTimeout()` or `.retry()`. Pass the SDK's `{ signal, requestTimeout }` with the call.

## The 3.0 error names

The SDK's errors now carry a `Surreal` prefix. These are the ones a surqlize user is most likely to catch:

| 2.x | 3.0 |
| --- | --- |
| `UnsuccessfulApiError`, its status and body under `response` | `SurrealUnsuccessfulApiError`, with `path`, `method`, `status`, `headers` and `body` on the error itself |
| `NotFoundError` | `SurrealNotFoundError` |
| `AlreadyExistsError` | `SurrealAlreadyExistsError` |
| `NotAllowedError` | `SurrealNotAllowedError` |
| `QueryError` | `SurrealQueryError` |
| `ValidationError` (the server's) | `SurrealValidationError` |
| `ThrownError` | `SurrealThrownError` |
| `ServerError` | No class. `ServerFailure` is a type: the union of the server's ten error classes |
| `LiveSubscriptionError` | `SurrealLiveClosedError` |
| `isRetryableConflict(error)` | `isTransactionConflict(error)` |

Where surqlize raises them:

- A `db.api()` call whose status is outside 2xx rejects with `SurrealUnsuccessfulApiError`. Its message no longer contains the status; read `error.status`.
- A batch that creates a record that already exists rejects with `SurrealAlreadyExistsError`.
- A live query on a table that does not exist rejects with `SurrealNotFoundError`.

Before:

```ts
import { isRetryableConflict, UnsuccessfulApiError } from "surrealdb";

try {
  await db.api(echo).post("/echo", { text: "hi" });
} catch (error) {
  if (error instanceof UnsuccessfulApiError) {
    console.log(error.response.status, error.response.body);
  }
  if (isRetryableConflict(error)) retryLater();
}
```

After:

```ts
import { isTransactionConflict, SurrealUnsuccessfulApiError } from "surrealdb";

try {
  await db.api(echo).post("/echo", { text: "hi" });
} catch (error) {
  if (error instanceof SurrealUnsuccessfulApiError) {
    console.log(error.status, error.body);
  }
  if (isTransactionConflict(error)) retryLater();
}
```

surqlize's own errors keep their names: `OrmError`, `ValidationError` (a write that fails the schema), `DuplicateSurrealError` and `TypeParseError`, all from `surqlize`.

## A live subscription's id is a string

`sub.id` was a `Uuid`. It is now the SDK's `LiveQueryId`, a branded string. To make one from text, for the SDK's `liveOf()`, call `LiveQueryId(text)`. A managed subscription is registered again after a reconnect, and its `id` changes to the new one.

Before:

```ts
import type { Uuid } from "surrealdb";

const sub = await db.live("user");
const id: Uuid = sub.id;
store.set("live", id.toString());
```

After:

```ts
import type { LiveQueryId } from "surrealdb";

const sub = await db.live("user");
const id: LiveQueryId = sub.id; // already a string
store.set("live", id);
```

Two more changes to live queries:

- An unmanaged subscription (one with a `.return()` projection) now ends when its connection drops. Its iteration finishes without a `KILLED` message, and `isAlive` turns `false`. In 0.1 it went silent and `isAlive` stayed `true`.
- `KILLED` is still the last message when the server ends a query. The SDK's `GAP` events, which mark a restart after a reconnect, are not passed on.

## Retries, timeouts and signals

### `.retry()`

The 3.0 SDK never sends a call twice, and has no retry settings of its own. surqlize now retries by itself.

- Without `.retry()`, a query or batch is sent once.
- `.retry()` with no options used to take the 2.x connection's retry settings. It now has surqlize's own defaults: up to 5 retries, waiting 100 ms at first and doubling the wait up to 2000 ms.
- The options are `attempts`, `retryDelay`, `retryDelayMultiplier`, `retryDelayMax` and `retryable`. `retryable` defaults to the SDK's `isTransactionConflict`, which reads the structured conflict that SurrealDB 3.1.0 and later report.
- `RetryOptions` and `RetryValue` are now surqlize's types. Import them from `surqlize`, not `surrealdb`.

Before:

```ts
import type { RetryValue } from "surrealdb";

const retry: RetryValue = { attempts: 3 };
await db.update("counter", "visits").set({ n: { "+=": 1 } }).retry(); // the connection's settings
await db.batch(a, b).retry(retry);
```

After:

```ts
import type { RetryValue } from "surqlize";

const retry: RetryValue = { attempts: 3 };
await db.update("counter", "visits").set({ n: { "+=": 1 } }).retry(); // 5 retries, 100 ms doubling to 2 s
await db.batch(a, b).retry(retry);
```

### `.requestTimeout()`

`.requestTimeout(ms)` still gives up with an error named `TimeoutError`, and `0` still waits without limit. The error is now a `DOMException` named `TimeoutError`. Its `cause` is the SDK's `SurrealTimeoutError`, which says whether the call was sent. A call that runs out of the client's own `requestTimeout`, where `.requestTimeout()` was not called, rejects with `SurrealTimeoutError` itself.

Before:

```ts
try {
  await db.select("report").requestTimeout(5_000);
} catch (error) {
  if ((error as Error).name === "TimeoutError") showSlow();
}
```

After:

```ts
import { SurrealTimeoutError } from "surrealdb";

try {
  await db.select("report").requestTimeout(5_000);
} catch (error) {
  if (error instanceof DOMException && error.name === "TimeoutError") showSlow();
  if (error instanceof SurrealTimeoutError) showSlow(); // the client's own limit
}
```

### Signals

`.signal()` and `db.withSignal()` work as before: the request is abandoned when the signal aborts, and the promise rejects with the signal's reason. Several signals still combine.

What changed is what `withSignal()` holds. In 2.x, `withSignal()` came from the SDK, and `orm()` accepted the scope that `surreal.withSignal()` returned. 3.0 has no `withSignal()`: every call takes `{ signal }`. `db.withSignal(signal)` now keeps the signal in the ORM and passes it to each call, and `db.withSignal(signal).surreal` is the same client as `db.surreal`.

Before:

```ts
const scoped = orm(surreal.withSignal(request.signal), user);
await scoped.select("user");
```

After:

```ts
const scoped = db.withSignal(request.signal);
await scoped.select("user");

// A call on the SDK itself takes the signal in its options
await surreal.query("RETURN 1", { signal: request.signal });
```

A live subscription made through `db.withSignal(signal)` ends when the signal aborts.

## The transaction callback

`db.transaction()` keeps both forms. Both now run on the SDK's `withTransaction()`, which commits when its body resolves and cancels when it rejects.

In the callback form, the callback decides: the transaction commits when it resolves and is cancelled when it rejects. `tx.commit()` and `tx.cancel()` inside the callback now reject with an `OrmError`. To cancel, throw.

Before:

```ts
await db.transaction(async (tx) => {
  const user = await tx.create("user").only().set({ name: "Alice", age: 17 });
  if (user.age < 18) {
    await tx.cancel(); // reached the 2.x SDK's cancel()
    return;
  }
  await tx.update(user.id).set({ status: "adult" });
});
```

After:

```ts
await db.transaction(async (tx) => {
  const user = await tx.create("user").only().set({ name: "Alice", age: 17 });
  if (user.age < 18) throw new Error("not an adult"); // cancels the transaction
  await tx.update(user.id).set({ status: "adult" });
}); // commits when the callback resolves
```

The manual form is unchanged in use: `const tx = await db.transaction()`, then `await tx.commit()` or `await tx.cancel()`. The transaction stays open until one of them is called, and each waits for the server's answer.

`tx.transaction()` now throws an `OrmError`, as transactions cannot be nested.

If you used the SDK's own transactions beside surqlize, `beginTransaction()` is gone. Use `withTransaction()`, and pass a prepared query's decoder to type its answer:

Before:

```ts
const tx = await surreal.beginTransaction();
const [users] = await tx.query(db.select("user").prepare());
await tx.commit();
```

After:

```ts
const prepared = db.select("user").prepare();
const [users] = await surreal.withTransaction((tx) =>
  tx.query(prepared, { decoder: prepared.decoder }),
);
```

## A table's linked class: `attachedModel`

`TableSchema.model` was the class given to `table(tb, fields, Class)`. It is now
`TableSchema.attachedModel`, and `model()` is a method: it gives the base class
of a model, whose instances query through the ORM that read them (see the
README's "Model helpers"). `table(tb, fields, Class)` works as before.

## An empty batch

`db.batch()` with no queries still resolves to `[]`. In 0.1 it passed an empty list to the 2.x SDK's `transaction()`, which answered `[]`. The 3.0 SDK refuses an empty request, so surqlize now sends nothing and resolves to `[]` itself. An aborted signal still rejects an empty batch with the signal's reason, as it would a batch with something to send.

Before:

```ts
const results = await db.batch(); // [] from the SDK's transaction([])
```

After:

```ts
const results = await db.batch(); // [], nothing is sent

await db.batch().signal(AbortSignal.abort(reason)); // rejects with `reason`
```

## Computed fields under the migrator

The migrator and `generateSchema()` define a table's computed fields with its other fields, each as `DEFINE FIELD … COMPUTED`. In 0.1 the migrator defined a computed field as an ordinary field of its type, and `db.defineComputed()` had to run after it to make it computed. A field an earlier migration defined that way is redefined as computed by the next `migrate`, which `plan` shows as a `field.modify`. `.computed()` also takes raw SurrealQL, `expr("…")`, for an expression the query builder cannot write.

Before:

```ts
await migrate(surreal, [user, post]); // DEFINE FIELD fullName … TYPE string
await db.defineComputed(); // DEFINE FIELD OVERWRITE fullName … COMPUTED (…)
```

After:

```ts
await migrate(surreal, [user, post]); // DEFINE FIELD fullName … COMPUTED (…)
```

`db.defineComputed()` still defines computed fields on their own.
