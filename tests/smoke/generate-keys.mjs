// Run in the isolated full-package consumer before checking generated-keys.mts.
// An offline copy of the same schema document can be supplied as the first argument.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const commit = "161f41c3139b00cee9a11d6b65a264cae11de6ea";
const url = `https://raw.githubusercontent.com/benpsnyder/surrealkit/${commit}/crates/surrealkit/tests/fixtures/typegen_corpus/compiled/corpus.v2.json`;
async function download() {
	const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
	assert(response.ok, `Corpus download returned ${response.status}`);
	return new Uint8Array(await response.arrayBuffer());
}
const downloadOnly = process.argv[2] === "--download";
const bytes =
	process.argv[2] && !downloadOnly
		? readFileSync(process.argv[2])
		: await download();
assert.equal(
	createHash("sha256").update(bytes).digest("hex"),
	"de0b2b9115a1ae60af3efe759d1b8635708ff239e367c5cce1dd95a013240bcf",
);
if (downloadOnly) {
	writeFileSync(process.argv[3], bytes);
	process.exit(0);
}
const cli = fileURLToPath(
	new URL("cli.js", import.meta.resolve("effect-surrealkit/emitter")),
);
execFileSync(
	process.execPath,
	[
		cli,
		"--out",
		"corpus",
		"--store",
		"corpus",
		"--acknowledge",
		"object-without-fields=The upstream conformance corpus deliberately includes an empty object on kinds.",
	],
	{ input: bytes, stdio: ["pipe", "inherit", "inherit"] },
);
