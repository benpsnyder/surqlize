// After build. Both packages run outside the workspace against their own Kit and SDK.
import assert from "node:assert/strict";
import {
	appendFileSync,
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { $ } from "bun";
import { devDependencies as dev } from "../package.json";
import { packConsumer } from "./pack-consumer.ts";

// These programs are both typechecked and executed. Invalid writes stay in uncalled functions.
const fixtures = {
	small: `import {Schema} from 'effect'
import {RecordId} from 'surrealdb'
import {orm} from 'surqlize/effect'
import {fromTable} from 'surqlize/surrealkit'
import {ViewerTable, ViewerId} from './generated/viewer.js'
export const db=orm({viewer:fromTable(ViewerTable)})
export const id=Schema.decodeUnknownSync(ViewerId)(new RecordId('viewer','a'))
export const create=()=>db.create("viewer","a").content({name:"a"})
export const select=()=>db.select(id).return(row=>({key:row.id,label:row.name}))
export const write=()=>db.execute(create())
export const read=()=>db.execute(select())
`,
	reading: `import {Schema} from 'effect'
import {DateTime,RecordId} from 'surrealdb'
import {orm} from 'surqlize/effect'
import {fromTable} from 'surqlize/surrealkit'
import {ReadingTable,ReadingId} from './corpus/reading.js'
export const db=orm({reading:fromTable(ReadingTable)})
export const at=new DateTime("2026-01-01T00:00:00.123456789Z")
export const id=Schema.decodeUnknownSync(ReadingId)(new RecordId('reading',['here',at]))
export const create=()=>db.create("reading",["here",at]).content({celsius:18})
export const select=()=>db.select(id).return(row=>({key:row.id,place:row.city,stamp:row.at,value:row.celsius}))
export const write=()=>db.execute(create())
export const read=()=>db.execute(select())
export function invalidWrite() {
// @ts-expect-error named parts are derived
db.update("reading").merge({city:"another"})
}
`,
	wide: `import {Schema} from 'effect'
import {DateTime,RecordId,Uuid} from 'surrealdb'
import {orm} from 'surqlize/effect'
import {fromStore} from 'surqlize/surrealkit'
import {store} from './corpus/_store.js'
import {SampleId} from './corpus/sample.js'
// Both releases use the same store. Alpha.5 rejects wildcard edges.
const {likes: _likes, ...tables} = store.tables
const {likes: _likeEdge, ...edges} = store.edges
export const db=orm(fromStore({...store,tables,edges}))
export const device=new Uuid("01930a1b-8d66-7433-a123-456789abcdef")
export const at=new DateTime("2026-01-01T00:00:00.123456789Z")
export const channel=9007199254740991
export const id=Schema.decodeUnknownSync(SampleId)(new RecordId("sample",[device,channel,at]))
export const create=()=>db.create("sample",[device,channel,at]).content({level:42})
export const select=()=>db.select(id).return(row=>({key:row.id,source:row.device,slot:row.channel,stamp:row.at,value:row.level}))
export const write=()=>db.execute(create())
export const read=()=>db.execute(select())
export function invalidWrite() {
// @ts-expect-error named parts are derived
db.update("sample").merge({device})
}
`,
} as const;
const scales = ["small", "reading", "wide"] as const;
type Scale = (typeof scales)[number];
const root = mkdtempSync(join(tmpdir(), "key-bench-"));
const generator = "tests/smoke/generate-keys.mjs";
const corpus = process.argv[2]
	? resolve(process.argv[2])
	: join(root, "corpus.json");
async function install(side: "A" | "B") {
	const cwd = join(root, side);
	mkdirSync(cwd);
	const previous = side === "A";
	const shared = {
		"@surrealdb/node-native": "4.0.2",
		effect: "4.2.1",
		typescript: "7.0.2",
	};
	const dependencies = {
		surqlize: previous
			? "github:benpsnyder/surqlize#c7cbac5dc5855bfb30cbde9ca752f8b1a07794f8"
			: "file:../surqlize.tgz",
		surrealdb: previous
			? "github:benpsnyder/surrealdb.js#c095c21b8d7ba8c15d593cd33da82d405b7bd025"
			: dev.surrealdb,
		"effect-surrealkit": previous
			? "github:benpsnyder/surrealkit#0d5274c59b7ae51ec60a478b5af99ba034fb6080"
			: dev["effect-surrealkit"],
		"@surrealdb/node":
			"github:benpsnyder/surrealdb.js#7af9b04de2963c434f133b7e47fb23aa59317eef",
		...shared,
	};
	await Bun.write(
		join(cwd, "package.json"),
		JSON.stringify({ private: true, type: "module", dependencies }),
	);
	await $`bun install --ignore-scripts`.cwd(cwd);
	const compiler = await $`node node_modules/typescript/bin/tsc --version`
		.cwd(cwd)
		.quiet()
		.text();
	assert.equal(compiler.trim(), "Version 7.0.2");
	const versions = {
		surqlize: previous ? "1.0.0-alpha.5" : "1.0.0-alpha.6",
		surrealdb: previous ? "3.0.0-alpha.7" : "3.0.0-alpha.8",
		"effect-surrealkit": previous ? "1.0.0-rc.7" : "1.0.0-rc.8",
		"@surrealdb/node": "4.0.0",
		...shared,
	};
	for (const [pkg, version] of Object.entries(versions)) {
		assert.equal(
			(await Bun.file(join(cwd, "node_modules", pkg, "package.json")).json())
				.version,
			version,
			pkg,
		);
	}
	console.log(side, versions, dependencies);
	cpSync(generator, join(cwd, "generate-keys.mjs"));
	await $`node generate-keys.mjs ${corpus}`.cwd(cwd);
	cpSync("tests/fixtures/surrealkit/members", join(cwd, "generated"), {
		recursive: true,
	});
	cpSync("scripts/bench-keys-runtime.mjs", join(cwd, "runtime.mjs"));
	const compilerOptions = {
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
	};
	for (const scale of scales) {
		await Bun.write(join(cwd, `${scale}.ts`), fixtures[scale]);
		await Bun.write(
			join(cwd, `${scale}.json`),
			JSON.stringify({ compilerOptions, files: [`${scale}.ts`] }),
		);
	}
	return cwd;
}
function median(xs: number[]) {
	const sorted = xs.toSorted((a, b) => a - b);
	const left = sorted[Math.floor((xs.length - 1) / 2)],
		right = sorted[Math.floor(xs.length / 2)];
	assert(left !== undefined && right !== undefined);
	return (left + right) / 2;
}
function measure(cwd: string, scale: Scale, runtime: boolean) {
	const args = runtime
		? ["bun", "runtime.mjs", scale]
		: [
				"node",
				"node_modules/typescript/bin/tsc",
				"-p",
				`${scale}.json`,
				"--extendedDiagnostics",
			];
	const stats = join(cwd, "time");
	const start = performance.now();
	const result = Bun.spawnSync({
		cmd: ["/usr/bin/time", "-o", stats, "-f", "%M %U %S", ...args],
		cwd,
		env: {
			...process.env,
			LC_ALL: "C",
			GOMAXPROCS: "4",
			TOKIO_WORKER_THREADS: "2",
			RAYON_NUM_THREADS: "2",
		},
	});
	const ms = performance.now() - start;
	const text = result.stdout.toString();
	if (result.exitCode !== 0) throw new Error(text + result.stderr.toString());
	const [rss, user, system] = readFileSync(stats, "utf8")
		.trim()
		.split(" ")
		.map(Number);
	assert(
		ms > 0 && rss && rss > 0 && user !== undefined && system !== undefined,
	);
	const cpuMs = Math.round((user + system) * 1000);
	assert(cpuMs > 0);
	if (!runtime) {
		const count = Number(/^Instantiations:\s+(\d+)\s*$/m.exec(text)?.[1]);
		assert(Number.isSafeInteger(count) && count > 0);
		return { ms, rss, cpuMs, count };
	}
	const { key, write, cold, warm, build, size, engine } = JSON.parse(text);
	assert.equal(size, scale);
	assert.equal(engine, "surrealdb-4.0.2");
	assert(typeof key === "string" && key.length > 0 && warm.length === 32);
	assert(
		[write, cold, build, ...warm].every((v) => Number.isFinite(v) && v > 0),
	);
	return { ms, rss, cpuMs, key, write, cold, warm: median(warm), build };
}
type Sample = ReturnType<typeof measure>;
type Pair = { A: Sample; B: Sample };
const samples = new Map<string, Pair[]>();
type Metric = Exclude<keyof Sample, "key">;
function metricRow(name: string, pairs: Pair[], key: Metric, limit?: number) {
	const a = pairs.map((p) => Number(p.A[key]));
	const b = pairs.map((p) => Number(p.B[key]));
	const changes = pairs
		.map(
			({ A, B }) => (100 * (Number(B[key]) - Number(A[key]))) / Number(A[key]),
		)
		.sort((x, y) => x - y);
	const change = median(changes);
	const above =
		limit === undefined ? 0 : changes.filter((value) => value > limit).length;
	const status =
		limit === undefined
			? "Diagnostic"
			: change > limit
				? "Investigate regression"
				: above
					? "Inconclusive"
					: "Within limit";
	if (above)
		console.warn(
			`::warning::${name} ${key} — ${status}, ${above}/12 pairs above +${limit}%`,
		);
	return `| ${name} | ${key} | ${median(a).toFixed(2)} | ${median(b).toFixed(2)} | ${change.toFixed(2)}% | ${changes[2]?.toFixed(2)} to ${changes[9]?.toFixed(2)}% | ${limit === undefined ? "—" : `${above}/12 > +${limit}%`} | ${status} |`;
}
function report() {
	const lines = [
		"### Generated key comparison",
		"A = alpha.5 + SDK alpha.7 + Kit rc.7. B = packed alpha.6 + SDK alpha.8 + Kit rc.8. Twelve alternating pairs. RSS in KiB. Write, cold, warm and build in µs. Count = instantiations. Cold, write, CPU and builder cost are diagnostic. The interval uses ranks 3 and 10. Any pair above the limit needs review.",
		"",
		"| Case | Metric | A median | B median | Paired change | Median interval | Above limit | Status |",
		"|---|---|---:|---:|---:|---|---|---|",
	];
	for (const [name, pairs] of samples) {
		const runtime = name.endsWith("runtime");
		const limits: Partial<Record<keyof Sample, number>> = runtime
			? { ms: 25, rss: 5, warm: 20 }
			: { ms: 20, rss: 10, count: 1 };
		assert.equal(pairs.length, 12);
		for (const key of [
			"ms",
			"rss",
			"cpuMs",
			"count",
			"write",
			"cold",
			"warm",
			"build",
		] as const) {
			if (pairs[0]?.A[key] === undefined) continue;
			lines.push(metricRow(name, pairs, key, limits[key]));
		}
	}
	const summary = lines.join("\n");
	console.log(summary);
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}
try {
	assert.equal(Bun.version, "1.4.5");
	assert.equal((await $`node --version`.quiet().text()).trim(), "v26.13.1");
	await packConsumer(root);
	if (!process.argv[2])
		await $`node tests/smoke/generate-keys.mjs --download ${corpus}`;
	const a = await install("A"),
		b = await install("B");
	for (let i = 0; i < 12; i++) {
		const offset = i % 3;
		for (const scale of [...scales.slice(offset), ...scales.slice(0, offset)])
			for (const runtime of [false, true]) {
				const name = `${scale} ${runtime ? "runtime" : "compiler"}`;
				const pair =
					i % 2 === 0
						? { A: measure(a, scale, runtime), B: measure(b, scale, runtime) }
						: { B: measure(b, scale, runtime), A: measure(a, scale, runtime) };
				if (runtime) assert.equal(pair.A.key, pair.B.key);
				console.log(JSON.stringify({ name, i, ...pair }));
				if (!samples.has(name)) samples.set(name, []);
				samples.get(name)?.push(pair);
			}
	}
	report();
} finally {
	rmSync(root, { recursive: true, force: true });
}
