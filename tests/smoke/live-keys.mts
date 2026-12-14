// Run generate-keys.mjs first. Uses an in-memory engine or an explicitly
// selected disposable loopback server. Each API gets its own namespace.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { NodeEngine } from "@surrealdb/node";
import { Effect, Layer, Redacted, Schema, Stream } from "effect";
import * as Kit from "effect-surrealkit";
import {
	create,
	idRange,
	type NamedKeyOf,
	param,
	type RecordKeyOf,
	recordId,
	select,
} from "effect-surrealkit/statement";
import { OrmError, orm } from "surqlize";
import { type AnyQuery, orm as effectOrm } from "surqlize/effect";
import { fromStore, fromTable } from "surqlize/surrealkit";
import {
	Auth,
	BoundExcluded,
	BoundIncluded,
	BoundQuery,
	Database,
	DateTime,
	isWebSocketUrl,
	Namespace,
	RecordId,
	RecordIdRange,
	type StartupFailure,
	Surreal,
	type Transport,
	Uuid,
} from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { store } from "./corpus/_store.js";
import { IdIntTable } from "./corpus/id-int.js";
import { type Reading, ReadingCreate, ReadingTable } from "./corpus/reading.js";

const adjacent = new DateTime("2026-01-01T00:00:00.123456790Z");
const at = new DateTime("2026-01-01T00:00:00.123456789Z");
const uuid = new Uuid("01923599-93d8-74df-a268-3308edbdff89");
const key = (city: string): [string, DateTime] => [city, at];
const id = (city: string) => new RecordId("reading", key(city));
const named: NamedKeyOf<typeof ReadingTable> = { at, city: "a" };
const positional: RecordKeyOf<typeof ReadingTable> = key("b");
const start = new BoundIncluded(key("b"));
const end = new BoundExcluded(key("e"));

const lookup = recordId(ReadingTable, {
	at: param("at", Kit.DateTime),
	city: param("city", Kit.String),
});
const kitRead = select(ReadingTable, lookup).only().build();
const kitCreate = create(ReadingTable, lookup)
	.content(param("data", ReadingCreate))
	.build();
const kitRange = select(
	ReadingTable,
	idRange(ReadingTable, {
		from: ["b", param("at", Kit.DateTime)],
		to: ["e", param("at", Kit.DateTime)],
	}),
).build();

// The default corpus uses the safe-number profile. Check the same table
// separately with its native Int64 codec for keys beyond the safe range.
const int64 = Kit.RecordIdFor("id_int", { key: Kit.Int64 });
const bigintTable = Kit.table({
	...IdIntTable,
	id: int64,
	select: Schema.Struct({ id: int64 }),
});
const big = 2n ** 60n + 7n;
const tables = fromStore(store);
const schema = {
	reading: tables.reading,
	sample: tables.sample,
	id_uuid: tables.id_uuid,
	id_object: tables.id_object,
	id_array: tables.id_array,
	id_int: fromTable(bigintTable),
};
const ddl = `
DEFINE TABLE reading SCHEMAFULL;
DEFINE FIELD id ON reading TYPE [city: string, at: datetime];
DEFINE FIELD celsius ON reading TYPE float;
DEFINE TABLE sample SCHEMAFULL;
DEFINE FIELD id ON sample TYPE [device: uuid, channel: int, at: datetime];
DEFINE FIELD level ON sample TYPE option<float>;
DEFINE TABLE id_object SCHEMAFULL;
DEFINE FIELD id ON id_object TYPE { region: string, n: int };
DEFINE TABLE id_array SCHEMAFULL;
DEFINE FIELD id ON id_array TYPE [string, datetime];
DEFINE TABLE id_uuid SCHEMAFULL;
DEFINE FIELD id ON id_uuid TYPE uuid;
DEFINE TABLE id_int SCHEMAFULL;
DEFINE FIELD id ON id_int TYPE int;`;

function layer(): Layer.Layer<
	Surreal | Transport.EngineCapabilities,
	StartupFailure
> {
	const url = process.env.SURREAL_URL;
	if (!url)
		return Surreal.layer().pipe(
			Layer.provideMerge(NodeEngine.layer({ storage: "memory" })),
		);
	if (!isWebSocketUrl(url) || new URL(url).hostname !== "127.0.0.1") {
		throw new Error("Use a disposable loopback WebSocket server");
	}
	return Surreal.layerWebSocket(url, {
		auth: Auth.provider(
			Effect.succeed({ username: "root", password: Redacted.make("root") }),
		),
	});
}

function checkReading(row: Reading | undefined, city: string, celsius: number) {
	assert(row);
	assert(row.id instanceof RecordId && row.id.equals(id(city)));
	assert(row.at instanceof DateTime && row.id.id[1] instanceof DateTime);
	assert.equal(row.city, city);
	assert.equal(row.at.toString(), at.toString());
	assert.equal(row.id.id[1].toString(), at.toString());
	assert.equal(row.celsius, celsius);
}
const cities = (rows: readonly Reading[]) =>
	rows
		.map((row) => row.city)
		.sort()
		.join("");

async function exercise(mode: "promise" | "effect") {
	const client = await SurrealClient.connect(layer());
	const name = `keys_${randomUUID().replaceAll("-", "")}`;
	try {
		const version = await client.version();
		assert.match(version, /^(?:surrealdb-)?4\.0\.2$/);
		console.log(
			mode,
			process.env.SURREAL_URL ? "WebSocket" : "embedded",
			version,
		);
		await client.query(
			new BoundQuery(
				`DEFINE NAMESPACE ${name}; USE NS ${name}; DEFINE DATABASE ${name};`,
			),
		);
		await client.use({ namespace: Namespace(name), database: Database(name) });
		await client.query(new BoundQuery(ddl));
		const db = orm(client, schema);
		const program = effectOrm(schema);
		const build: Pick<
			typeof program,
			"select" | "create" | "upsert" | "insert" | "delete" | "update" | "live"
		> = mode === "promise" ? db : program;
		const execute = async <Q extends AnyQuery>(q: Q): Promise<Q["type"]> =>
			mode === "promise" ? q.execute() : client.runEffect(program.execute(q));

		const [a] = await execute(
			build.create("reading", named).content({ celsius: 1 }),
		);
		checkReading(a, "a", 1);
		const byKit =
			mode === "promise"
				? await client.execute(kitRead, [named])
				: await client.runEffect(
						Surreal.use((session) => session.execute(kitRead, named)),
					);
		checkReading(byKit, "a", 1);
		const created = await client.execute(kitCreate, [
			{ at, city: "b", data: { celsius: 2 } },
		]);
		checkReading(created, "b", 2);
		checkReading((await execute(build.select(created.id)))[0], "b", 2);
		checkReading(
			(await execute(build.select("reading", positional)))[0],
			"b",
			2,
		);
		checkReading((await execute(build.select(id("a"))))[0], "a", 1);
		const neighboring = { city: "a", at: adjacent };
		await execute(
			build.create("reading", neighboring).content({ celsius: 99 }),
		);
		const nearby = await client.execute(kitRead, [neighboring]);
		assert.equal(nearby?.at.toString(), adjacent.toString());
		assert.equal(nearby?.celsius, 99);
		checkReading((await execute(build.select("reading", named)))[0], "a", 1);
		await execute(build.delete("reading", neighboring));
		checkReading(
			(
				await execute(build.upsert("reading", key("c")).content({ celsius: 3 }))
			)[0],
			"c",
			3,
		);
		checkReading(
			(await execute(build.upsert(id("c")).content({ celsius: 30 })))[0],
			"c",
			30,
		);
		const inserted = await execute(
			build.insert("reading", [
				{ id: { at, city: "d" }, celsius: 4 },
				{ id: id("e"), celsius: 5 },
			]),
		);
		assert.equal(cities(inserted), "de");
		const values = await execute(
			build
				.insert("reading")
				.fields(["id", "celsius"])
				.values([key("f"), 6], [id("g"), 7]),
		);
		assert.equal(cities(values), "fg");
		const window = await execute(
			build.select(new RecordIdRange("reading", start, end)),
		);
		assert.equal(cities(window), "bcd");
		assert.deepEqual(window, await client.execute(kitRange, [{ at }]));
		const remaining = [
			[
				new RecordIdRange(
					"reading",
					new BoundExcluded(key("b")),
					new BoundIncluded(key("e")),
				),
				"cde",
			],
			[new RecordIdRange("reading", start, undefined), "bcdefg"],
			[new RecordIdRange("reading", undefined, end), "abcd"],
		] as const;
		for (const [range, expected] of remaining) {
			assert.equal(cities(await execute(build.select(range))), expected);
		}

		const object = { region: "north", n: 7 };
		const writeObject = build.create("id_object", object).content({});
		object.n = 42;
		await execute(writeObject);
		assert.deepEqual(
			(await execute(build.select("id_object", { n: 7, region: "north" })))[0]
				?.id.id,
			{ region: "north", n: 7 },
		);
		await execute(build.create("id_array", positional).content({}));
		assert(
			(await execute(build.select("id_array", positional)))[0]?.id.equals(
				new RecordId("id_array", key("b")),
			),
		);
		await execute(build.create("id_uuid", uuid).content({}));
		const native = (await execute(build.select("id_uuid", uuid)))[0]?.id.id;
		assert(native instanceof Uuid && native.equals(uuid));
		await execute(build.create("id_int", big).content({}));
		assert.equal((await execute(build.select("id_int", big)))[0]?.id.id, big);
		const sample = { at, channel: 7, device: uuid };
		await execute(build.create("sample", sample).content({ level: 1 }));
		const [saved] = await execute(build.select("sample", sample));
		assert(
			saved?.device.equals(uuid) &&
				saved.at.toString() === at.toString() &&
				saved.channel === 7,
		);

		// Every invalid operation must be refused before it can create "z".
		const wrong = new RecordId("sample", [uuid, 7, at]);
		// @ts-expect-error The table is not registered.
		assert.throws(() => build.select(new RecordId("elsewhere", "x")), OrmError);
		const bad = new BoundExcluded<[DateTime, string]>([at, "e"]);
		const malformed = new RecordIdRange("reading", undefined, bad);
		// @ts-expect-error The upper bound is a reversed reading ID.
		assert.throws(() => build.select(malformed), OrmError);
		// @ts-expect-error A sample ID is not a reading.
		assert.throws(() => build.select("reading", wrong), OrmError);
		const mixed = [
			{ id: id("z"), celsius: 20 },
			{ id: wrong, celsius: 21 },
		];
		// @ts-expect-error A single malformed row invalidates the entire batch.
		assert.throws(() => build.insert("reading", mixed), OrmError);
		const bulk = build.insert("reading").fields(["id", "celsius"]);
		// @ts-expect-error VALUES must check each key too.
		assert.throws(() => bulk.values([id("z"), 20], [wrong, 21]), OrmError);
		assert.equal(cities(await execute(build.select("reading"))), "abcdefg");

		// Wait for registration and cleanup on the server. The update to a
		// different key must not satisfy this single-record subscription.
		const info = Schema.Tuple([
			Schema.Struct({ lives: Schema.Record(Schema.String, Schema.String) }),
		]);
		async function waitForRegistrations(n: number) {
			const deadline = Date.now() + 5000;
			do {
				const [table] = await client.query("INFO FOR TABLE reading", {
					decoder: info,
				});
				if (Object.keys(table.lives).length === n) return;
				await delay(20);
			} while (Date.now() < deadline);
			throw new Error(`Expected ${n} registrations`);
		}
		const subscription =
			mode === "promise"
				? await db.live("reading", named).execute()
				: undefined;
		const cancel = new AbortController();
		const observe = async () => {
			const options = { signal: cancel.signal };
			if (subscription)
				return await client.runEffect(
					subscription.messages.pipe(
						Stream.take(1),
						Stream.runCollect,
						Effect.timeout("5 seconds"),
					),
					options,
				);
			return await client.runEffect(
				program
					.changes(program.live(id("a")))
					.pipe(Stream.take(1), Stream.runCollect, Effect.timeout("5 seconds")),
				options,
			);
		};
		try {
			const [events] = await Promise.all([
				observe(),
				(async () => {
					await waitForRegistrations(1);
					await execute(
						build.update("reading", positional).merge({ celsius: 22 }),
					);
					await execute(build.update("reading", named).merge({ celsius: 11 }));
				})(),
			]);
			const [event] = events;
			assert(event?.action === "UPDATE");
			checkReading(event.value, "a", 11);
		} finally {
			cancel.abort();
			await subscription?.kill();
		}
		await waitForRegistrations(0);
		await execute(build.delete(id("a")));
		assert.deepEqual(await execute(build.select("reading", named)), []);
		console.log(mode, "single-key live delivery and cleanup passed");
		console.log(
			mode,
			"keys, Kit parity, ranges and mixed-batch refusals passed",
		);
	} finally {
		try {
			await client.query(new BoundQuery(`REMOVE NAMESPACE IF EXISTS ${name}`));
		} finally {
			await client.close();
		}
	}
}
await exercise("promise");
await exercise("effect");
