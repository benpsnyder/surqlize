/** Pack the release manifest and built files without changing the source checkout. */
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { $ } from "bun";
import manifest from "../package.json";
import { manifestProblems, refManifest } from "./package-ref.ts";

export async function packConsumer(destination: string) {
	const release = refManifest(manifest);
	const problems = manifestProblems(release);
	if (problems.length) {
		console.error(problems.join("\n"));
		process.exit(1);
	}
	const dir = mkdtempSync(join(tmpdir(), "surqlize-release-"));
	try {
		for (const name of [...manifest.files, "README.md", "LICENSE"]) {
			cpSync(name, join(dir, name), { recursive: true });
		}
		await Bun.write(
			join(dir, "package.json"),
			`${JSON.stringify(release, null, "\t")}\n`,
		);
		mkdirSync(destination, { recursive: true });
		// npm must also be able to read the package with its published peers.
		await $`npm pack --offline --ignore-scripts --dry-run --silent`.cwd(dir);
		await $`bun pm pack --ignore-scripts --filename ${join(destination, "surqlize.tgz")}`.cwd(
			dir,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	const destination = process.argv[2];
	if (!destination) {
		console.error("Usage: bun scripts/pack-consumer.ts <output-directory>");
		process.exit(1);
	}
	await packConsumer(resolve(destination));
}
