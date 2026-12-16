# surqlize 1.0 roadmap

Each alpha is one commit on `v1-effect`, squash-merged from a pull request in this fork, and tagged `v1-effect-alpha.N`. alpha.0 was the setup: surqlize on the surrealdb 3.0 client. alpha.1 makes it usable and adoptable. alpha.2 puts Effect at its heart. alpha.3 composes it with surrealkit and brings the ORM's open work onto the 3.0 core. alpha.4 keeps it current with its dependencies and the servers it runs on.

✅ done · 🟡 in part · ⬜ to do

## Direct views in alpha.10

A direct query starts with the row array and key map. Removing rows from
either end preserves consecutive positions. The first interior deletion
indexes only the remaining rows. A rolling window periodically renumbers
live keys in their original order. No key extractor is called again.

The [direct store benchmark](../scripts/bench-live-store.mjs) compared
alpha.9 and the alpha.10 prototype before the SDK upgrade. Both used
SDK alpha.12, Effect 4.2.1 and
Node 26.13.1. Each arm contributed 18 warmed samples across three
alternating runs. Each 10,000-row view published its initial result and
all 1,000 changes to one subscriber.

| Median | Eager positions | Deferred positions |
| --- | ---: | ---: |
| Retained heap per initial view | 769.50 KiB | 612.87 KiB |
| Initial load per view | 1.383 ms | 1.364 ms |
| 1,000 shuffled updates | 5.15 ms | 5.05 ms |
| 1,000 shuffled updates and deletions | 4.96 ms | 5.24 ms |

Initial retained heap fell by 20.35%. The largest increase among the six
burst medians was 5.8% for mixed changes in shuffled order. This exercise
excludes network and rendering. Measure first-event latency separately
when a nearly empty view is refilled.

### Cost of the first interior deletion

On SDK alpha.13 and Effect 4.2.1 we measured a single deletion in a
10,000-row direct view. The three builds ran in all six loading orders
twice, with 216 measured deletions per build.

| Build | Median time |
| --- | ---: |
| Alpha.9, arrays built at startup | 19.12 µs |
| Deferred arrays, grown one position at a time | 55.26 µs |
| Alpha.10, arrays allocated at the required length | 45.36 µs |

Sizing the array once reduced the first deletion cost in all twelve
processes. The 95th percentile fell from 100.66 to 80.87 µs compared
with growing the array. Alpha.9 still handles that first deletion faster.
An initial view retained about 613 KiB with either deferred implementation.
For a view that frequently reloads and immediately deletes rows, measure
that first edit as well as the initial load and longer bursts.

## Reviewing alpha.9

The [composition guide](COMPOSITION.md) and
[checked-store walkthrough](../examples/checked-store/README.md)
show how either library opens the transaction. The live store now
maintains direct row positions during updates. Recheck publication
order, interruption and cold memory as well as update throughput
with [the direct store benchmark](../scripts/bench-live-store.mjs).
In a synthetic comparison on Node 26.13.1, the previous alpha.8 build and
the alpha.9 candidate both used SDK alpha.12 and Effect 4.2.1. A subscriber
received the initial view and all 1,000 changes to 10,000 rows in each run.

| Median | alpha.8 | alpha.9 candidate |
| --- | ---: | ---: |
| Initial load per store | 1.25 ms | 2.03 ms |
| Initial retained heap per store | 535 KiB | 769 KiB |
| 1,000 updates in permuted order | 25.09 ms | 6.91 ms |
| 1,000 front deletes | 23.19 ms | 6.13 ms |
| 1,000 deletes in permuted order | 21.52 ms | 11.58 ms |

Six paired measurements followed two warm-ups per arm. Heap deltas used
20 stores sharing the same input rows and forced collection. Burst allocation
stayed roughly flat. The measurement excludes rendering, network traffic,
sorting and pending edits. Short-lived views can spend more time loading
than they save on updates.

The entries below describe their original milestones.

## 1.0.0-alpha.1: usable and adoptable

### 1. Install and upgrade

- ✅ Pin the SDK by its release ref, `surrealdb-3.0.0-alpha.2`. alpha.0 pins the pre-release ref, which holds the same package.
- ✅ A package ref of surqlize for each alpha: the built package at a tag of its own, so a consumer installs it with no build step and no build allowance. `prepare` stays for building from source.
- ✅ `MIGRATING.md` from surqlize 0.1 on surrealdb 2.x to 1.0, from alpha.0's notes:
  - the connection: `SurrealClient.connect`, sessions, and which client a call needs;
  - results typed by decoders;
  - the 3.0 error names;
  - a live subscription's id as a string;
  - retries, timeouts and signals;
  - the transaction callback;
  - an empty batch.
- ✅ Install notes for Bun and for a pnpm workspace: a named catalog and its build allowances.

Done when a fresh Bun project and a fresh pnpm workspace each install alpha.1 and run the README's quick start on SurrealDB 3.3.4 and on the embedded engine.

### 2. The embedded engine

- ✅ `orm()` over a client built on `@surrealdb/node`, with memory and file storage, shown in the README.
- ✅ The integration suite runs on the embedded engine as a target beside WebSocket, in CI, with no server.

### 3. Effect-native surqlize: `surqlize/effect`

- ✅ An entry that takes the SDK's `Surreal` service from its layers:
  - queries, batches and transactions are `Effect`s that fail with the SDK's tagged errors;
  - live queries and the store's changes are `Stream`s.
- ✅ The Promise API stays, built on the same core.
- ✅ Type tests that hold each entry's requirements and error channel exactly, and the SDK's capability gates.
- ✅ An Effect section in the README, whose examples are compiled and run.

### 4. Statements

- ✅ A surqlize query runs through the SDK's `execute` as a statement of its protocol, version 1 (`text`, `bind`, `decode`, `classify`). It then composes with any other producer of that protocol.

### 5. Left from alpha.0

- ✅ `AnyConnection` takes no `any`: it writes out the members the ORM calls, which relate across the SDK's `S`. It takes a client over WebSocket, on the engine, with extra services, and a session, and refuses one over HTTP. `db.surreal` is the connection given to `orm()`, typed as it was given.
- ✅ A `requestTimeout()` that runs out is a `DOMException` `TimeoutError`, with the SDK's error as its `cause`. Document it.
- ✅ Follow the SDK's alpha.3 for two client findings:
  - a namespace and database given to `connect` must already exist;
  - a reconnect message is logged on the first connection.

## 1.0.0-alpha.2: Effect at the heart

alpha.1's `surqlize/effect` is a wrapper over a Promise core. In alpha.2 the core becomes Effect, and the Promise API becomes a facade over it, the way the SDK's `surrealdb/promise` sits over `surrealdb`. The public Promise API and its behaviour stay as they are, so code written against alpha.0 or alpha.1 keeps working.

- ✅ Execution on the SDK's `Surreal` service: queries, batches and transactions are Effects in the core, and `surqlize/effect` is the core's own entry, not a wrapper. The Promise ORM runs them through a managed runtime and rejects with the same errors as before.
- ✅ Errors: each of surqlize's errors is a tagged error, and each operation's error channel names exactly what it can fail with.
- ✅ Live queries and the store: `Stream`s with a `Scope` in the core, and the store's state in a `SubscriptionRef`. The React, Solid, Svelte and Vue bindings stay on the facade, unchanged for their users.
- ✅ Resources and time: retries are `Schedule`s; timeouts are the SDK's request deadline or `Effect.timeout`; an aborted signal interrupts. Nothing runs detached.
- ✅ The migrator and the CLI as Effect programs.
- ✅ Schema: each table's value types give an Effect Schema, which decodes results and checks writes, in place of the hand-written parser.

Done when no `async`, `await` or `new Promise` remains outside the Promise facade and the framework bindings, and every test passes through both entries.

## 1.0.0-alpha.3: composing with surrealkit, and the ORM's open work

- ✅ Composition with surrealkit: `surqlize/surrealkit` builds surqlize's tables from the module effect-surrealkit generates, so the schema lives once, in SurrealKit's `.surql` ([v1/COMPOSITION.md](COMPOSITION.md)). `layer()` puts effect-surrealkit's client on the SDK's layer, and inside `db.transaction()` its statements and surqlize's queries commit or are cancelled together, on both APIs. It runs on effect-surrealkit 1.0.0-rc.3, surrealkit's release on the surrealdb 3.0 SDK.
- ✅ A generated module's own create input passes to `.content()` as it is. A write takes readonly arrays, tuples and sets at any depth: each type's `accept` is its `infer` with those readonly, and `.content()`, `.set()`, `.merge()` and `.replace()` are typed by it. A read and `parse()` still give mutable ones.
- ✅ `.withFetch()`: a relation's records fetched with the query that reaches them, typed by what is fetched ([surrealdb/surqlize#107](https://github.com/surrealdb/surqlize/issues/107)).
- ✅ Model helpers: a table bound to a class, with the class's queries and methods ([surrealdb/surqlize#106](https://github.com/surrealdb/surqlize/pull/106)).
- ✅ Computed fields in schema statements and migrations, those written as raw SurrealQL included ([surrealdb/surqlize#108](https://github.com/surrealdb/surqlize/issues/108), [#117](https://github.com/surrealdb/surqlize/pull/117)).
- ✅ The migrator reads `IN` and `INSIDE`, a parenthesised `THROW` and a field named `permissions` the way the server writes them ([surrealdb/surqlize#116](https://github.com/surrealdb/surqlize/pull/116)).
- ✅ Rolling back a changed field restores its stored definition with `OVERWRITE`, as for a computed field: SurrealDB 3.3.4 refuses a plain `DEFINE FIELD` on a field that exists.
- ✅ Record access that verifies an external JWT ([surrealdb/surqlize#115](https://github.com/surrealdb/surqlize/pull/115)).
- ✅ SurrealDB 3.0.x: a record selected by its id inside the batch or transaction that wrote it comes back without its `id`. Work around it in the renderer, or document it, so 3.0.x users are not surprised.
- ✅ SurrealDB 3.0.x: a sorted query that returns an object is refused ("Missing order idiom"), and 3.0 to 3.2 refuse one sorted by a field it does not return. Each sort key is selected under an alias and omitted, so it sorts on every version, by an expression too.
- ✅ TypeScript 7: the five README examples it rejects compile there too.

Where an item builds on an open pull request upstream, its work is brought onto the 3.0 core and its author is credited in the commit.

## 1.0.0-alpha.4: current with its dependencies

- ✅ effect-surrealkit 1.0.0-rc.5, whose generated manifests record the peers they run on. The test fixtures are regenerated by its emitter from their schema documents, which are kept beside them, and a unit test runs the installed emitter with `--check` on them, so a release that generates something else is caught. The optional peer stays `^1.0.0-rc.3`.
- ✅ CI tests the newest patch of each server line: SurrealDB 3.0.5, 3.1.6, 3.2.6, 3.3.5, and 4.0.1, the line the embedded engine runs and the first 4.x server tested. SurrealDB 4.0 runs a statement that loses a transaction conflict again by itself before it reports the conflict, so the store's conflict test now makes the conflict reach the store on every version.
- ✅ Version 1.0.0-alpha.4.

## 1.0.0-alpha.5

- Check the packed package in fresh consumers with strict declaration checking on TypeScript 5.9, 6.0, 7.0 and both 7.1 previews. Inferring the array element before expanding its schema prevents the recursive comparison of two ORMs from failing with TS5114.
- Use SDK alpha.6, Effect 4.2.1, effect-surrealkit rc.7 and native 4.0.2 in development. Keep the optional bridge out of a minimal installation. Regenerate the two checked fixture manifests.
- Leave development overrides out of the built Git package. npm previously refused to repack the artifact with EOVERRIDE. Export the reviewed source tree for packaging and include the migration and Kit declarations in the dist check.
- Use an isolated second server in the named-environment CLI tests. Bound its startup, report early exit and clean up partial setup.

## 1.0.0-alpha.6

- Target SDK alpha.8 with the matching Node wrapper and generated descriptors from effect-surrealkit rc.8. Keep native function calls on sessions. A transaction uses a bound query or typed statement.
- Check generated ids, named parts, bounds, relation endpoints and insert rows before dispatch. Preserve key brands, visible rows and operation-specific codecs. Exercise compiler diagnostics and declaration emission from a fresh installation.
- Run the nested select regression and verify the result through projected link aliases. Check the key and class identity of every decoded row.

## 1.0.0-alpha.7

- Open a transaction through either library. The
  [scoped tests](../tests/integration/scoped.test.ts) change the order
  of an increment and a replacement. Both writes disappear on rollback.
- [Reconcile uncertain writes](../MIGRATING.md#pending-writes-from-alpha6-and-earlier)
  before replay. An equivalent integer key in another representation
  must wait for the original operation.
- Use application order for migration history. A timestamp alone cannot
  distinguish simultaneous applications or a clock that moved backwards.
  Follow the [existing-row procedure](../MIGRATING.md#renaming-a-populated-string-field-on-4x)
  before renaming a populated field.
- SPLIT retains its source array through filtering, then applies output
  aliases and hidden sort keys. The seven earlier 4.x exclusions now run
  against both the server and the embedded engine.

## 1.0.0-alpha.8

- Preserve the last confirmed projection while recovering. A late
  acknowledgement cannot replace a newer applied edit or deletion.
- Observe a missed change even if a table stays quiet after reconnect.
  The [store integration test](../tests/integration/store.test.ts)
  checks one recovery read and another update after the repair.
- Exercise both APIs on a populated row and read it again with a
  separate legacy process in [the upgrade example](../examples/checked-store/README.md#start-with-an-existing-row).

## Later

- Recheck the analyzer and index rollback under repeated migrations and compare the catalog after every reversal.
- Measure initial retained memory alongside update throughput and separate direct, ordered and refetched views.

## Building alpha.1

| Lane | Items | Depends on |
| --- | --- | --- |
| install | 1 | the SDK's release ref (exists) |
| engine | 2 | nothing |
| effect | 3 | nothing; the largest |
| statements | 4 | nothing |
| gaps | 5 | 3, for the connection type |

Each lane works on its own branch and lands in this pull request. The pull request is squash-merged as alpha.1 once every item is done or listed as left with its reason.
