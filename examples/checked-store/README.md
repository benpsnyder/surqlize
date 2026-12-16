# One schema, one connection

This is a runnable version of the [typed query example in SDK issue 756](https://github.com/surrealdb/surrealdb.js/issues/756). It uses the published package entries and a fresh loopback database.

Use Node 24.22.3 with the SurrealKit rc.11 CLI and SurrealDB 4.0.2 on PATH. Copy this folder to an empty directory outside any workspace. The example expects the fork package refs in its manifest. Use either installer.

```sh
bun install --ignore-scripts
node verify.mjs
```

```sh
pnpm install --ignore-scripts
node verify.mjs
```

The runner first compiles the authored schema offline, emits the registry and checked Layer, and verifies the query on a disposable embedded engine. It checks a second generation and TypeScript's import of the same query file. TypeScript 7.1 runs the installed content mapper, so review the package refs before allowing external compiler code. Use `node verify.mjs --offline` to stop at this point.

The full run starts a new in-memory database, syncs only the Kit schema, takes an independent catalog observation and closes the server on exit. The Layer checks the selected scope and schema on the SDK service already in use. A fluent projection and the authored query run over the same connection. The example verifies a rejected binding, invalid answer, rollback, commit, index drift and restoration. The extra negative fixture checks a misspelt field at compile time.

For a project that keeps Kit ownership, edit `database/schema/person.surql` and regenerate the descriptors. Never run an ORM migration to redefine this table. Keep generated output separate from the source documents. Read the [migration guide](../../MIGRATING.md) before changing the owner.

## Start with an existing row

For the optional upgrade test, keep the old client in its own directory.
Run one of the following from a separate copy of this example, after
installing the main dependencies as above.

```sh
(cd legacy && bun install --ignore-scripts)
node verify.mjs --upgrade
```

```sh
(cd legacy && pnpm install --ignore-scripts)
node verify.mjs --upgrade
```

The disposable 4.0.2 server starts with the same Kit-owned schema.
A separate Node process runs `surqlize@0.1.0` with `surrealdb@2.2.2`.
It creates the original row, receives the live change, cancels a
transaction and verifies the old error and deadline behavior. The
current client checks the generated schema, queries and transaction
controls, including a pre-aborted call, a real deadline and a typed
failure. A Promise transaction updates the original row. An Effect
transaction using the Kit opener advances it again. The listener sees the
committed change. A new legacy process then reads that same row and checks
the other fields.

The legacy process uses the JavaScript exports. The original published
0.1.0 declaration file contains an invalid `infer<T>` reference and
TypeScript 5.9.3 rejects it before checking application code (TS1003 and
TS1109). The later 0.1 source at
[27e080f](https://github.com/benpsnyder/surqlize/commit/27e080f)
builds corrected declarations. The current example always checks the
new declarations with `skipLibCheck: false`. The two processes share
only the disposable database. The demonstration does not move a queue
or a migration history between incompatible readers.

### Reproduce the legacy declaration check

After installing the legacy dependencies, run
`(cd legacy && node node_modules/typescript/bin/tsc)`. With the registry
package this command reports TS1003 and TS1109 at line 1394 of its
`dist/index.d.ts`. The upgrade test uses that package's JavaScript.

To check the same reader against the later source build, start at the
root of this repository with the earlier commit available locally.
Choose a new, empty directory outside the repository and set `CHECK` to
its absolute path. Use Bun 1.4.5 for the historical lockfile.

```sh
set -eu
test -n "$CHECK"
mkdir "$CHECK/source" "$CHECK/reader"
git archive 27e080f61c70498c289d5d3a371788620f2ece16 | tar -x -C "$CHECK/source"
(cd examples/checked-store/legacy && cp legacy.mjs package.json tsconfig.json "$CHECK/reader/")
(cd "$CHECK/source" && bun ci --ignore-scripts && bun run build && npm pack --offline --ignore-scripts --pack-destination "$CHECK")
(cd "$CHECK/reader" && bun add --ignore-scripts ./../surqlize-0.1.0.tgz && node node_modules/typescript/bin/tsc)
```

The second check must pass with the same SDK, JavaScript and compiler.
Keep this comparison separate from the legacy runtime installation.
