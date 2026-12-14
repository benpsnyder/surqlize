// Run only inside a staged bench-keys consumer. Timings below are microseconds.
import assert from "node:assert/strict";
import { NodeEngine } from "@surrealdb/node";
import { Layer } from "effect";
import {
	BoundQuery,
	Database,
	DateTime,
	Namespace,
	RecordId,
	Surreal,
	Uuid,
} from "surrealdb";
import { SurrealClient } from "surrealdb/promise";

const size = process.argv[2];
assert(["small", "reading", "wide"].includes(size));
const m = await import(`./${size}.ts`);
const client = await SurrealClient.connect(
	Surreal.layer({
		namespace: Namespace("scratch"),
		database: Database("check"),
	}).pipe(Layer.provideMerge(NodeEngine.layer({ storage: "memory" }))),
);
try {
	const engine = await client.version();
	assert.equal(engine, "surrealdb-4.0.2");
	await client.query(
		new BoundQuery(
			"DEFINE TABLE viewer SCHEMAFULL; DEFINE FIELD name ON viewer TYPE string; DEFINE TABLE reading SCHEMAFULL; DEFINE FIELD id ON reading TYPE [city: string, at: datetime]; DEFINE FIELD celsius ON reading TYPE float; DEFINE TABLE sample SCHEMAFULL; DEFINE FIELD id ON sample TYPE [device: uuid, channel: int, at: datetime]; DEFINE FIELD level ON sample TYPE option<float>;",
		),
	);
	function key(id) {
		assert(id instanceof RecordId);
		assert.equal(id.toString(), m.id.toString());
		if (size === "small") {
			assert.equal(id.id, "a");
			return;
		}
		assert.equal(id.id.length, size === "reading" ? 2 : 3);
		assert(id.id.at(-1) instanceof DateTime);
		assert.equal(id.id.at(-1).toString(), "2026-01-01T00:00:00.123456789Z");
		if (size === "reading") {
			assert.equal(id.id[0], "here");
			return;
		}
		assert(id.id[0] instanceof Uuid);
		assert.equal(id.id[0].toString(), "01930a1b-8d66-7433-a123-456789abcdef");
		assert.equal(id.id[1], 9007199254740991);
	}
	const data =
		size === "small"
			? { label: "a" }
			: size === "reading"
				? { place: "here", stamp: m.at, value: 18 }
				: { source: m.device, slot: m.channel, stamp: m.at, value: 42 };
	const time = async (effect) => {
		const start = performance.now();
		const result = await client.runEffect(effect());
		const elapsed = (performance.now() - start) * 1000;
		assert.equal(result.length, 1);
		const id = effect === m.read ? result[0].key : result[0].id;
		key(id);
		if (effect === m.read) assert.deepEqual(result[0], { key: id, ...data });
		return elapsed;
	};
	const write = await time(m.write);
	const cold = await time(m.read);
	for (let i = 0; i < 4; i++) await time(m.read);
	const warm = [];
	for (let i = 0; i < 32; i++) warm.push(await time(m.read));
	for (let i = 0; i < 256; i++) {
		m.create();
		m.select();
	}
	const start = performance.now();
	let last;
	for (let i = 0; i < 4096; i++) {
		m.create();
		last = m.select();
	}
	const build = ((performance.now() - start) * 1000) / 4096;
	assert(last);
	console.log(
		JSON.stringify({
			engine,
			size,
			key: m.id.toString(),
			write,
			cold,
			warm,
			build,
		}),
	);
} finally {
	await client.close();
}
