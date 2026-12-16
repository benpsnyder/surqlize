// node --expose-gc scripts/bench-live-store.mjs [--deletes] [--observe] [dist/index.js [other/dist/index.js]]
// --deletes isolates the first interior deletion and a burst of 1,000
// distinct deletions in permuted order. Each sample starts with 10,000 rows.
// Direct delivery only. No server, sorting, pending writes or rendering.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { getHeapStatistics as heap } from "node:v8";

assert(global.gc, "Run Node with --expose-gc");
assert(
	Number.isFinite(heap().total_allocated_bytes),
	"Use Node with V8 total_allocated_bytes support",
);
const files = process.argv.slice(2);
const deletesOnly = files[0] === "--deletes";
if (deletesOnly) files.shift();
const observe = files[0] === "--observe";
if (observe) files.shift();
if (!files.length) files.push("dist/index.js");
const arms = await Promise.all(
	files.map(async (file, index) => {
		const { QueryStore } = await import(pathToFileURL(file).href);
		return { arm: index + 1, QueryStore };
	}),
);
const rows = Array.from({ length: 10000 }, (_, i) => ({ id: String(i), v: 0 }));
const events = 1000;
const deps = {
	mode: "direct",
	idleMs: 0,
	debounceMs: 1,
	keyOf: (row) => row.id,
	keyOfId: String,
	fetch: async () => rows,
};

function start(QueryStore) {
	const ready = Promise.withResolvers();
	let send,
		stop,
		calls = 0;
	const store = new QueryStore({
		...deps,
		registerStop: (close) => {
			stop = close;
		},
		live: async (handler) => {
			send = handler;
			return () => {};
		},
	});
	store.subscribe(() => {
		if (observe) store.getSnapshot();
		if (++calls === 1) ready.resolve();
	});
	return {
		store,
		ready: ready.promise,
		stop,
		send: (message) => send(message),
		calls: () => calls,
	};
}

async function initial(QueryStore) {
	// Share input rows and amortize heap noise over 20 independent stores.
	global.gc();
	const before = heap(),
		t = performance.now();
	const batch = Array.from({ length: 20 }, () => start(QueryStore));
	await Promise.all(batch.map((x) => x.ready));
	const ms = (performance.now() - t) / batch.length;
	const allocatedKiB =
		(heap().total_allocated_bytes - before.total_allocated_bytes) /
		1024 /
		batch.length;
	global.gc();
	const retainedKiB =
		(heap().used_heap_size - before.used_heap_size) / 1024 / batch.length;
	for (const x of batch) {
		assert.equal(x.calls(), 1);
		assert.equal(x.store.getSnapshot().data.length, rows.length);
		x.stop();
	}
	return { ms, allocatedKiB, retainedKiB };
}

async function burst(QueryStore, pattern, mode) {
	const x = start(QueryStore);
	await x.ready;
	const first = x.store.getSnapshot();
	const before = heap(),
		t = performance.now();
	for (let j = 0; j < events; j++) {
		const id = String(pattern === "front" ? j : (j * 7919) % rows.length);
		const action =
			mode === "delete" || (mode === "mixed" && j % 100 === 0)
				? "DELETE"
				: "UPDATE";
		x.send({ action, recordId: id, value: { id, v: j + 1 } });
	}
	const ms = performance.now() - t;
	const allocatedKiB =
		(heap().total_allocated_bytes - before.total_allocated_bytes) / 1024;
	const last = x.store.getSnapshot();
	assert.equal(x.calls(), events + 1);
	assert.equal(last.stale, false);
	assert.equal(last, x.store.getSnapshot());
	assert(Object.isFrozen(last.data));
	assert.deepEqual(first.data, rows);
	const expected = new Map(rows.map((row) => [row.id, row]));
	for (let j = 0; j < events; j++) {
		const id = String(pattern === "front" ? j : (j * 7919) % rows.length);
		if (mode === "update" || (mode === "mixed" && j % 100 !== 0))
			expected.set(id, { id, v: j + 1 });
		else expected.delete(id);
	}
	assert.deepEqual(last.data, [...expected.values()]);
	x.stop();
	return { ms, allocatedKiB, publications: events + 1 };
}

async function firstInteriorDelete(QueryStore) {
	const x = start(QueryStore);
	await x.ready;
	const first = x.store.getSnapshot();
	const index = rows.length / 2;
	const id = rows[index].id;
	const event = { action: "DELETE", recordId: id, value: { id, v: 1 } };

	// Include the first read of the changed snapshot in this sample.
	const before = heap().total_allocated_bytes;
	const startTime = performance.now();
	x.send(event);
	const last = x.store.getSnapshot();
	const us = (performance.now() - startTime) * 1000;
	const bytes = heap().total_allocated_bytes - before;

	const publications = x.calls();
	assert.equal(publications, 2);
	assert.equal(last.stale, false);
	assert.equal(last, x.store.getSnapshot());
	assert(Object.isFrozen(last.data));
	assert.deepEqual(first.data, rows);
	assert.deepEqual(last.data, rows.toSpliced(index, 1));
	x.stop();
	return { us, bytes, publications };
}

async function measure(name, run, warmups = 2, trials = 6) {
	const samples = arms.map(() => []);
	for (let i = 0; i < warmups + trials; i++) {
		for (const { arm, QueryStore } of i % 2 ? arms : arms.toReversed()) {
			const result = await run(QueryStore);
			if (i >= warmups) samples[arm - 1].push(result);
		}
	}
	for (const { arm } of arms) {
		const values = samples[arm - 1];
		const median = {};
		for (const key of Object.keys(values[0])) {
			const sorted = values.map((x) => x[key]).sort((a, b) => a - b);
			const middle = Math.floor(sorted.length / 2);
			median[key] =
				sorted.length % 2
					? sorted[middle]
					: (sorted[middle - 1] + sorted[middle]) / 2;
		}
		console.log(
			JSON.stringify({
				node: process.version,
				observe,
				arm,
				name,
				median,
				samples: values,
			}),
		);
	}
}
if (deletesOnly) {
	await measure("first-interior-delete", firstInteriorDelete, 6, 18);
	await measure("permuted-delete", (Store) =>
		burst(Store, "permuted", "delete"),
	);
} else {
	await measure("initial", initial);
	for (const pattern of ["front", "permuted"])
		for (const mode of ["update", "mixed", "delete"])
			await measure(`${pattern}-${mode}`, (Store) =>
				burst(Store, pattern, mode),
			);
}
