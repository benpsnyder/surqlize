# One schema, one connection

This is a runnable version of the [typed query example in SDK issue 756](https://github.com/surrealdb/surrealdb.js/issues/756). It uses the published package entries and a fresh loopback database.

Use Node 24.22.3 with the SurrealKit rc.9 CLI and SurrealDB 4.0.2 on PATH. Copy this folder to an empty directory outside any workspace. The example expects the fork package tags in its manifest. Use either installer.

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
