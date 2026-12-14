/** Run in a standalone install. This script accepts no server address. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const run = (cmd, ...args) =>
	execFileSync(cmd, args, { stdio: "inherit", timeout: 120000 });
const emit = (...args) =>
	run(
		process.execPath,
		resolve("node_modules/effect-surrealkit/dist/cli.js"),
		...args,
	);
const schema = "build/schema.v2.json";

run("surrealkit", "compile", "--out", schema);
run("surrealkit", "compile", "--out", schema, "--check");
for (const mode of [[], ["--check"]]) {
	emit(
		"--input",
		schema,
		"--store",
		"people",
		"--out",
		"build/generated",
		"--import-extension",
		".ts",
		"--layer",
		...mode,
	);
	emit(
		"statements",
		"--input",
		"queries",
		"--schema",
		schema,
		"--out",
		"build/statements",
		"--import-extension",
		".ts",
		"--verify",
		"--verify-schema",
		"database/schema/person.surql",
		...mode,
	);
}
run(
	process.execPath,
	resolve("node_modules/typescript/bin/tsc"),
	"--runExternalCode",
);
if (!process.argv.includes("--offline")) await exercise();

async function exercise() {
	const reserve = createServer();
	reserve.listen(0, "127.0.0.1");
	await once(reserve, "listening");
	const address = reserve.address();
	assert(address && typeof address !== "string");
	const host = `127.0.0.1:${address.port}`;
	reserve.close();
	await once(reserve, "close");
	const server = spawn(
		"surreal",
		["start", "--bind", host, "--user", "root", "--pass", "root", "memory"],
		{ stdio: "ignore" },
	);
	const done = once(server, "exit");
	try {
		const deadline = Date.now() + 30000;
		while (true) {
			assert.equal(server.exitCode, null, "The disposable database stopped");
			const version = await fetch(`http://${host}/version`, {
				signal: AbortSignal.timeout(500),
			}).then(
				(r) => r.text(),
				() => undefined,
			);
			if (version) {
				assert.equal(version, "surrealdb-4.0.2");
				break;
			}
			assert(Date.now() < deadline, "Database startup timed out");
			await sleep(100);
		}
		const url = `ws://${host}/rpc`;
		const options = [
			"--host",
			url,
			"--ns",
			"app",
			"--db",
			"main",
			"--user",
			"root",
			"--pass",
			"root",
		];
		run("surrealkit", "sync", ...options);
		run(
			"surrealkit",
			"typegen",
			...options,
			"--out",
			"build/observed.v2.json",
			"--no-generated-at",
		);
		// Sync can also emit a document. Check the authored source is still current.
		run("surrealkit", "compile", "--out", schema, "--check");
		const program = (...args) =>
			execFileSync(process.execPath, args, {
				env: { ...process.env, SURREAL_URL: url },
				stdio: "inherit",
				timeout: 30000,
			});
		const upgrade = process.argv.includes("--upgrade");
		if (upgrade) program("legacy/legacy.mjs", "--seed");
		program("--import", "effect-surrealkit/register", "example.ts");
		if (upgrade) {
			program("upgrade.ts");
			program("legacy/legacy.mjs", "--readback");
		}
	} finally {
		server.kill();
		const force = setTimeout(() => server.kill("SIGKILL"), 5000);
		try {
			await done;
		} finally {
			clearTimeout(force);
		}
	}
}
