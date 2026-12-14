/** After build, compare fresh Linux compiler processes. No warm-up or discarded runs. */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { devDependencies } from "../package.json";
import { packConsumer } from "./pack-consumer.ts";

const previous =
	"github:benpsnyder/surqlize#a072975f35a9660b1ff319013a8c16f53a68be57";
const typescript = "7.0.2";
const root = mkdtempSync(join(tmpdir(), "surqlize-bench-"));

async function install(name: string, surqlize: string) {
	const directory = join(root, name);
	mkdirSync(join(directory, "types"), { recursive: true });
	const { effect, surrealdb } = devDependencies;
	await Bun.write(
		join(directory, "package.json"),
		JSON.stringify({
			private: true,
			type: "module",
			dependencies: { surqlize, surrealdb, effect, typescript },
		}),
	);
	await Bun.write(
		join(directory, "types/only.ts"),
		'import { orm } from "surqlize"\nexport const make = orm\n',
	);
	await Bun.write(
		join(directory, "types/tsconfig.only.json"),
		JSON.stringify({
			compilerOptions: {
				lib: ["ESNext", "DOM"],
				target: "ESNext",
				module: "Preserve",
				moduleResolution: "bundler",
				types: [],
				strict: true,
				exactOptionalPropertyTypes: true,
				noUncheckedIndexedAccess: true,
				verbatimModuleSyntax: true,
				allowImportingTsExtensions: true,
				noEmit: true,
				skipLibCheck: false,
			},
			include: ["only.ts"],
		}),
	);
	await $`bun install --ignore-scripts`.cwd(directory);
	const version = await $`node node_modules/typescript/bin/tsc --version`
		.cwd(directory)
		.quiet()
		.text();
	if (version.trim() !== `Version ${typescript}`)
		throw new Error("Unexpected TypeScript version");
	return directory;
}

function measure(cwd: string) {
	const start = performance.now();
	const result = Bun.spawnSync({
		cmd: [
			"/usr/bin/time",
			"-f",
			"%M",
			"node",
			"node_modules/typescript/bin/tsc",
			"-p",
			"types/tsconfig.only.json",
			"--extendedDiagnostics",
		],
		cwd,
		env: { ...process.env, GOMAXPROCS: "4", LC_ALL: "C" },
	});
	const elapsedMs = performance.now() - start;
	const output = result.stdout.toString();
	if (result.exitCode !== 0) throw new Error(output + result.stderr.toString());
	const peakKiB = Number(result.stderr.toString().trim());
	const instantiations = Number(
		/^Instantiations:\s+(\d+)\s*$/m.exec(output)?.[1],
	);
	if (
		!(elapsedMs > 0) ||
		![peakKiB, instantiations].every(
			(value) => Number.isSafeInteger(value) && value > 0,
		)
	) {
		throw new Error("Missing elapsed time, peak RSS or type instantiations");
	}
	return { elapsedMs, peakKiB, instantiations };
}

type Sample = ReturnType<typeof measure>;
type Pair = { order: string; A: Sample; B: Sample };

function median(values: number[]) {
	const sorted = values.toSorted((a, b) => a - b);
	const left = sorted[Math.floor((sorted.length - 1) / 2)];
	const right = sorted[Math.floor(sorted.length / 2)];
	assert(left !== undefined && right !== undefined, "No measurements");
	return (left + right) / 2;
}

function report(pairs: Pair[]) {
	const lines = [
		"### Minimal strict consumer",
		`A = alpha.4, B = alpha.5. TypeScript ${typescript}, GOMAXPROCS=4. Changes use paired B/A ratios. Every sample is included.`,
		"",
		"| Metric | A median | B median | Median change | Change range | Above limit | Review |",
		"|---|---:|---:|---:|---:|---:|---|",
	];
	for (const [key, label, limit] of [
		["elapsedMs", "Elapsed ms", 20],
		["peakKiB", "Peak RSS KiB", 10],
		["instantiations", "Instantiations", 1],
	] as const) {
		const a = pairs.map((pair) => pair.A[key]);
		const b = pairs.map((pair) => pair.B[key]);
		const changes = pairs.map(({ A, B }) => (100 * (B[key] - A[key])) / A[key]);
		const above = changes.filter((value) => value > limit).length;
		const change = median(changes);
		const review =
			change > limit
				? "Investigate regression"
				: above
					? "Inconclusive"
					: "Within limit";
		if (above)
			console.warn(
				`::warning::${label} — ${review}, ${above}/${pairs.length} pairs above +${limit}%`,
			);
		lines.push(
			`| ${label} | ${median(a).toFixed(2)} | ${median(b).toFixed(2)} | ${change.toFixed(2)}% | ${Math.min(...changes).toFixed(2)}% to ${Math.max(...changes).toFixed(2)}% | ${above}/${pairs.length} > +${limit}% | ${review} |`,
		);
	}
	lines.push(
		"",
		"| Pair | Order | A ms | B ms | A KiB | B KiB | A instantiations | B instantiations |",
		"|---:|---|---:|---:|---:|---:|---:|---:|",
	);
	for (const [i, { order, A, B }] of pairs.entries()) {
		lines.push(
			`| ${i + 1} | ${order} | ${A.elapsedMs.toFixed(3)} | ${B.elapsedMs.toFixed(3)} | ${A.peakKiB} | ${B.peakKiB} | ${A.instantiations} | ${B.instantiations} |`,
		);
	}
	const summary = lines.join("\n");
	console.log(summary);
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}

try {
	await packConsumer(root);
	const a = await install("A", previous);
	const b = await install("B", "file:../surqlize.tgz");
	const pairs: Pair[] = [];
	for (let i = 0; i < 12; i++) {
		const pair =
			i % 2 === 0
				? { order: "AB", A: measure(a), B: measure(b) }
				: { order: "BA", B: measure(b), A: measure(a) };
		console.log(JSON.stringify({ pair: i + 1, ...pair }));
		pairs.push(pair);
	}
	report(pairs);
} finally {
	rmSync(root, { recursive: true, force: true });
}
