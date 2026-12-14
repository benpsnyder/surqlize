/** Run after build. Check the tarball from outside the repository, without path aliases. */
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { devDependencies } from "../package.json";
import { packConsumer } from "./pack-consumer.ts";

const root = mkdtempSync(join(tmpdir(), "surqlize-consumers-"));
const options = {
	lib: ["ESNext", "DOM"],
	target: "ESNext",
	module: "Preserve",
	moduleResolution: "bundler",
	types: [],
	strict: true,
	exactOptionalPropertyTypes: true,
	noUncheckedIndexedAccess: true,
	verbatimModuleSyntax: true,
	skipLibCheck: false,
	noEmit: true,
};

async function check(directory: string, files: string[], compiler: string) {
	await Bun.write(
		join(directory, "tsconfig.json"),
		JSON.stringify({ compilerOptions: options, files }),
	);
	await $`node ${join("node_modules", compiler, "bin", "tsc")} --extendedDiagnostics`.cwd(
		directory,
	);
}

async function declarations(directory: string, compiler: string) {
	// Use a second project to check the emitted consumer, including its generated imports.
	await Bun.write(
		join(directory, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				...options,
				noEmit: false,
				declaration: true,
				emitDeclarationOnly: true,
				outDir: "decl",
			},
			files: ["inferred.mts"],
		}),
	);
	await $`node ${join("node_modules", compiler, "bin", "tsc")}`.cwd(directory);
	await check(directory, ["reimport.mts"], compiler);
}

async function consumer(typescript: string, kit: boolean) {
	const directory = join(root, typescript, kit ? "full" : "minimal");
	cpSync("tests/smoke", directory, { recursive: true });
	const { version: effect } = await Bun.file(
		"node_modules/effect/package.json",
	).json();
	// Check the RC separately from the installed TypeScript peer.
	const preview = typescript === "7.1.1-rc";
	const compiler = preview ? "preview" : "typescript";
	const dependencies = {
		surqlize: "file:../../surqlize.tgz",
		surrealdb: devDependencies.surrealdb,
		effect,
		typescript: preview ? "7.0.2" : typescript,
		...(preview ? { preview: "npm:typescript@7.1.1-rc" } : {}),
	};
	if (kit) {
		cpSync("tests/fixtures/surrealkit/members", join(directory, "members"), {
			recursive: true,
		});
		for (const name of ["react", "@types/react", "vue", "solid-js", "svelte"]) {
			const { version } = await Bun.file(
				`node_modules/${name}/package.json`,
			).json();
			Object.assign(dependencies, { [name]: version });
		}
		Object.assign(dependencies, {
			"effect-surrealkit": devDependencies["effect-surrealkit"],
			"@surrealdb/node": devDependencies["@surrealdb/node"],
			"@surrealdb/node-native": devDependencies["@surrealdb/node-native"],
			"@types/node": "24.19.2",
		});
	}
	await Bun.write(
		join(directory, "package.json"),
		JSON.stringify({ private: true, type: "module", dependencies }),
	);
	await $`bun install --ignore-scripts`.cwd(directory);
	if (kit) {
		await $`node generate-keys.mjs ${join(root, "corpus.json")}`.cwd(directory);
		await $`node identity.mjs`.cwd(directory);
		await check(
			directory,
			[
				"generated.mts",
				"entries.mts",
				"generated-keys.mts",
				"function-scope.mts",
			],
			compiler,
		);
		await declarations(directory, compiler);
		await Bun.write(
			join(directory, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: { ...options, types: ["node"] },
				files: ["live-keys.mts"],
			}),
		);
		await $`node ${join("node_modules", compiler, "bin", "tsc")}`.cwd(
			directory,
		);
		if (typescript === "7.0.2")
			await $`bun live-keys.mts`
				.cwd(directory)
				.env({ ...process.env, SURREAL_URL: "" });
	} else {
		if (existsSync(join(directory, "node_modules/effect-surrealkit"))) {
			throw new Error("The root entry must install without effect-surrealkit");
		}
		await check(directory, ["minimal.mts"], compiler);
		await check(directory, ["type-check.mts"], compiler);
	}
}

try {
	await packConsumer(root);
	await $`node tests/smoke/generate-keys.mjs --download ${join(root, "corpus.json")}`;
	for (const version of [
		"5.9.2",
		"5.9.3",
		"6.0.3",
		"7.0.2",
		"7.1.0-beta",
		"7.1.1-rc",
	]) {
		await consumer(version, false);
		await consumer(version, true);
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}
