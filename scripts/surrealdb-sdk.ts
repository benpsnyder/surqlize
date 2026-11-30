/**
 * Builds the `surrealdb` 3.0 SDK that surqlize depends on, from a pinned commit, and packs it
 * into `vendor/surrealdb.tgz`, the file `package.json` names. The SDK is not on npm, and Bun
 * cannot install a package from a subdirectory of a git repository, so this runs before
 * `bun install`:
 *
 *     bun run sdk && bun install
 *
 * The commit below is the one place the SDK's version is pinned. The core bundles
 * `@surrealdb/sqon` and `@surrealdb/connection`, so one tarball is all surqlize needs.
 * A second run with the same commit does nothing. `SURREALDB_JS_REPOSITORY` overrides the
 * repository the commit is fetched from (a local clone, say).
 */
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const REPOSITORY =
	process.env.SURREALDB_JS_REPOSITORY ??
	"https://github.com/benpsnyder/surrealdb.js.git";
const COMMIT = "092a972edda08ec8d62753b00edfdf3c41f0e41c";

const vendor = resolve(import.meta.dir, "..", "vendor");
const tarball = join(vendor, "surrealdb.tgz");
const stamp = join(vendor, "surrealdb.commit");
const source = join(vendor, "surrealdb.js");

if (
	existsSync(tarball) &&
	existsSync(stamp) &&
	readFileSync(stamp, "utf8").trim() === COMMIT
) {
	console.log(
		`surrealdb ${COMMIT.slice(0, 7)} is already packed in vendor/surrealdb.tgz`,
	);
	process.exit(0);
}

function run(cmd: string[], cwd: string): void {
	console.log(`$ ${cmd.join(" ")}`);
	const result = Bun.spawnSync(cmd, {
		cwd,
		stdout: "inherit",
		stderr: "inherit",
	});
	if (result.exitCode !== 0) {
		console.error(`failed (exit ${result.exitCode}): ${cmd.join(" ")}`);
		process.exit(result.exitCode ?? 1);
	}
}

rmSync(source, { recursive: true, force: true });
mkdirSync(source, { recursive: true });
run(["git", "init", "--quiet"], source);
run(["git", "fetch", "--quiet", "--depth", "1", REPOSITORY, COMMIT], source);
run(["git", "checkout", "--quiet", "--detach", "FETCH_HEAD"], source);

run(["bun", "install", "--frozen-lockfile"], source);
run(["bun", "run", "build:sqon"], source);
run(["bun", "run", "build:connection"], source);
run(["bun", "run", "build:sdk"], source);

const sdk = join(source, "packages", "sdk");
for (const file of readdirSync(sdk))
	if (file.endsWith(".tgz")) rmSync(join(sdk, file));
run(["bun", "pm", "pack", "--ignore-scripts"], sdk);
const packed = readdirSync(sdk).find((file) => file.endsWith(".tgz"));
if (!packed) {
	console.error("bun pm pack wrote no tarball");
	process.exit(1);
}
renameSync(join(sdk, packed), tarball);
writeFileSync(stamp, `${COMMIT}\n`);
rmSync(source, { recursive: true, force: true });
console.log(`packed surrealdb ${COMMIT.slice(0, 7)} into vendor/surrealdb.tgz`);
