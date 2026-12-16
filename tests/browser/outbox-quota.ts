import {
	memoryStorage,
	Outbox,
	type OutboxStorage,
} from "../../src/store/outbox";
import { restore } from "../../src/store/outbox-recovery";

type Fields = Record<string, string>;
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const bytes = (text: string) => new TextEncoder().encode(text).length;

function equal(actual: unknown, expected: unknown, label: string) {
	if (JSON.stringify(actual) !== JSON.stringify(expected))
		throw new Error(label);
}

// Use a byte cap on the complete envelope, including the operation and revision.
// No rejected comparison changes the previous row.
function harness(group: boolean | undefined, quota = false) {
	let owner = "local";
	let online = false;
	const state = { writes: 0, attempts: 0 };
	const memory = memoryStorage();
	const scope = { key: owner, current: () => owner };
	const storage: OutboxStorage = {
		...memory,
		...(group === undefined ? {} : { groupPendingEdits: group }),
		withClaim: async (_id, work) => work(),
		appendOrReplace: async (payload, tail) => {
			state.attempts++;
			const row = (await memory.load()).at(-1);
			if (row?.seq !== tail.seq || row.payload !== tail.expected) {
				if (!memory.append) throw new Error("missing append");
				return { seq: await memory.append(payload), replaced: false };
			}
			if (quota && bytes(tail.replacement) > bytes(row.payload)) {
				throw new DOMException("capacity", "QuotaExceededError");
			}
			await memory.put(row.seq, tail.replacement);
			return { seq: row.seq, replaced: true };
		},
	};
	const read = async () =>
		(await storage.load()).map(
			(row) => restore(row.payload, scope)?.operation.data,
		);
	const outcomes: Promise<unknown>[] = [];
	const sent: unknown[] = [];
	const hooks = { after: () => {} };
	const queue = new Outbox({
		storage,
		outboxScope: scope,
		isOnline: () => online,
		isPermanent: () => false,
		retry: { minMs: 60000, maxMs: 60000 },
		send: async (op) => {
			sent.push(op.data);
			return op.data;
		},
		acknowledge: () => {},
		onWrite: () => {
			state.writes++;
			hooks.after();
		},
	});
	function edit(data: Fields) {
		outcomes.push(
			queue
				.enqueue({ kind: "update", table: "item", id: "one", data })
				.catch((error: unknown) =>
					error instanceof Error ? error.message : "unexpected failure",
				),
		);
	}
	return {
		queue,
		read,
		state,
		hooks,
		edit,
		sent,
		outcomes,
		leave: () => {
			owner = "another";
		},
		async drain() {
			online = true;
			await queue.flush();
			await turn();
			equal(await read(), [], "durable retirement");
			const result = await Promise.all(outcomes);
			queue.dispose();
			return result;
		},
	};
}
async function guards(values: Fields[], expected: number) {
	const q = harness(true);
	await q.queue.ready;
	for (const data of values) q.edit(data);
	await turn();
	equal(
		q.state,
		{ writes: values.length, attempts: expected },
		"intermediate width or key guard",
	);
	const final = Object.assign({}, ...values);
	equal(await q.read(), [final], "reopen value");
	equal(
		await q.drain(),
		values.map(() => final),
		"folded callers",
	);
	equal(q.sent, [final], "single delivery");
}
const series = (...xs: string[]) => xs.map((x) => ({ x }));

export async function checkOutboxQuota() {
	for (const mode of [undefined, false, true]) {
		const q = harness(mode, true);
		await q.queue.ready;
		// Equal UTF-16 lengths, different UTF-8 sizes. The rejected write
		// must neither poison the prior edit nor hide behind its successor.
		for (const data of series("a", "b", "é", "c")) q.edit(data);
		await turn();
		equal(q.state, { writes: 3, attempts: 2 }, "quota failure attribution");
		equal(await q.read(), series("b", "c"), "durable survivors");
		equal(
			await q.drain(),
			[{ x: "b" }, { x: "b" }, "capacity", { x: "c" }],
			"caller outcomes",
		);
	}
	for (const mode of [undefined, false]) {
		const q = harness(mode);
		await q.queue.ready;
		for (const data of series("a", "b", "c")) q.edit(data);
		await turn();
		equal(q.state, { writes: 3, attempts: 2 }, "no implicit grouping");
		equal(await q.drain(), series("c", "c", "c"), "legacy results");
	}
	await guards(series("0", "ab", "é", "cd"), 3);
	await guards(series("0", "a", "bbbb", "c"), 3);
	// Both encodings have the same length, yet the merged field set grew.
	await guards([{ x: "0" }, { x: "12345678" }, { x: "", y: "1" }], 2);
	await guards(series("0", "a", "b", "c"), 1);

	const q = harness(true);
	await q.queue.ready;
	q.hooks.after = () => {
		if (q.state.writes === 2) {
			q.leave();
			q.edit({ x: "wrong owner" });
		}
	};
	for (const data of series("a", "b", "c")) q.edit(data);
	await turn();
	equal(q.state, { writes: 2, attempts: 1 }, "retired callbacks");
	equal(await q.outcomes[3], "Outbox scope changed", "reentrant owner");
	equal(q.queue.getSnapshot(), [], "retired view");
	equal(await q.read(), series("c"), "prior owner durability");
	equal(q.sent, [], "retired dispatch");
	q.queue.dispose();
}
