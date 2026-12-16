import { memoryStorage, Outbox, type OutboxOp } from "../../src/store/outbox";
import { restore } from "../../src/store/outbox-recovery";

const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function check(ok: boolean, message: string) {
	if (!ok) throw new Error(message);
}
function equal(actual: unknown, expected: unknown, label: string) {
	check(JSON.stringify(actual) === JSON.stringify(expected), label);
}
const scope = { key: "local", current: () => "local" };
const edit = (value: number, id = "x"): OutboxOp => ({
	table: "item",
	kind: "update",
	id,
	data: { value },
});

// Simulate ifAvailable and an atomic tail comparison. Interleave only at
// explicit barriers, independently of the browser's transaction scheduler.
function fixture() {
	const storage = Object.assign(memoryStorage(), { groupPendingEdits: true });
	const state = {
		online: false,
		owner: "local",
		writes: 0,
		denied: false,
		attempts: 0,
		lose: false,
		onWrite: () => {},
	};
	const sent: OutboxOp[] = [];
	const acknowledged: unknown[] = [];
	const claims = new Set<string>();
	storage.withClaim = async (id, work) => {
		if (state.denied || claims.has(id)) return;
		claims.add(id);
		try {
			return await work();
		} finally {
			claims.delete(id);
		}
	};
	storage.appendOrReplace = async (payload, tail) => {
		state.attempts++;
		const current = (await storage.load()).at(-1);
		if (current?.seq === tail.seq && current.payload === tail.expected) {
			const previous = restore(current.payload, scope)!;
			const next = restore(tail.replacement, scope)!;
			check(claims.has(previous.operationId), "replacement without claim");
			check(
				next.operationId === previous.operationId &&
					previous.revision !== next.revision,
				"fold identity",
			);
			await storage.put(tail.seq, tail.replacement);
			return { seq: tail.seq, replaced: true };
		}
		return { seq: await storage.append!(payload), replaced: false };
	};
	function open(key = "local") {
		return new Outbox({
			storage,
			outboxScope: { key, current: () => state.owner },
			isOnline: () => state.online,
			isPermanent: () => false,
			retry: { minMs: 60000, maxMs: 60000 },
			onWrite() {
				state.writes++;
				state.onWrite();
			},
			send(op) {
				sent.push(op);
				if (state.lose && op.id === "x")
					return Promise.reject(new Error("lost reply"));
				return Promise.resolve(op);
			},
			acknowledge(_op, row) {
				acknowledged.push(row);
			},
		});
	}
	const queue = open();
	const durable = async () =>
		(await storage.load()).map(
			({ payload }) => restore(payload, scope)?.operation,
		);
	return { storage, state, queue, open, sent, acknowledged, durable };
}
type Fixture = ReturnType<typeof fixture>;
async function drain({ state, queue }: Fixture) {
	await turn();
	state.online = true;
	await queue.flush();
}
async function interruptedFold(f: Fixture, failAt: number) {
	const { storage, queue, state, sent } = f;
	const aborted = new DOMException("storage abort", "AbortError");
	const fold = storage.appendOrReplace!;
	let attempt = 0;
	storage.appendOrReplace = (...args) =>
		++attempt === failAt ? Promise.reject(aborted) : fold(...args);
	const first = queue.enqueue(edit(0));
	await turn();
	const calls = [first];
	for (let i = 1; i < failAt; i++) {
		calls.push(queue.enqueue(edit(i)));
		await turn();
	}
	const failed = queue.enqueue({ ...edit(failAt), data: { aborted: true } });
	const rejected = failed.then(
		() => false,
		(e) => e === aborted,
	);
	const next = queue.enqueue(edit(10));
	const last = queue.enqueue(edit(11));
	await drain(f);
	check(
		await rejected,
		"only the initiating call should reject with the abort",
	);
	equal(
		await Promise.all(calls),
		calls.map(() => edit(failAt - 1)),
		"prior waiters",
	);
	equal(await Promise.all([next, last]), [edit(11), edit(11)], "later waiters");
	equal(sent, [edit(failAt - 1), edit(11)], "aborted edit dispatched");
	check(state.writes === calls.length + 2, "aborted write published");
}
async function contested(f: Fixture, deny: boolean) {
	const { storage, state, queue, open, sent } = f;
	const other = open();
	try {
		await other.ready;
		const first = queue.enqueue(edit(1));
		await turn();
		const gate = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const claim = storage.withClaim!;
		storage.withClaim = async (id, work) => {
			entered.resolve();
			await gate.promise;
			return claim(id, work);
		};
		const second = queue.enqueue(edit(2));
		const third = queue.enqueue(edit(3));
		await entered.promise;
		const peer = other.enqueue(edit(9)).then(
			() => false,
			(e: unknown) =>
				e instanceof Error && e.message.includes("Another owner settled"),
		);
		await turn();
		state.denied = deny;
		gate.resolve();
		await turn();
		state.denied = false;
		const expected = deny
			? [edit(1), edit(9), edit(2), edit(3)]
			: [edit(1), edit(9), edit(3)];
		equal(await f.durable(), expected, "contention changed durable order");
		await drain(f);
		equal(sent, expected, "claim fallback dispatch");
		equal(
			await Promise.all([first, second, third]),
			[edit(1), deny ? edit(2) : edit(3), edit(3)],
			"wrong caller result",
		);
		await other.flush();
		check(await peer, "a writer acknowledged another writer's result");
	} finally {
		other.dispose();
	}
}

async function duringFold(f: Fixture) {
	const { storage, state, queue, sent } = f;
	const gate = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const fold = storage.appendOrReplace!;
	storage.appendOrReplace = async (...args) => {
		entered.resolve();
		await gate.promise;
		return fold(...args);
	};
	const calls = [
		queue.enqueue(edit(1)),
		queue.enqueue(edit(2)),
		queue.enqueue(edit(3)),
	];
	await entered.promise;
	calls.push(queue.enqueue(edit(4)));
	const tombstone: OutboxOp = { table: "item", kind: "delete", id: "x" };
	const removed = queue.enqueue(tombstone);
	const after = queue.enqueue(edit(5));
	let settled = 0;
	for (const p of calls)
		void p.then(
			() => settled++,
			() => settled++,
		);
	state.online = true;
	void queue.flush();
	await turn();
	check(
		settled === 0 && state.writes === 1 && sent.length === 0,
		"published before commit",
	);
	gate.resolve();
	equal(
		await Promise.all(calls),
		calls.map(() => edit(4)),
		"arrival during fold",
	);
	equal(
		await Promise.all([removed, after]),
		[tombstone, edit(5)],
		"delete barrier",
	);
	equal(
		sent,
		[edit(4), tombstone, edit(5)],
		"stale flush or tombstone crossed",
	);
	check(state.attempts === 2, "expected one replacement per captured group");
}

async function uncertain(f: Fixture) {
	const { queue, state, sent } = f;
	state.lose = true;
	const pending = [1, 2, 3].map((n) => queue.enqueue(edit(n)));
	const outcomes = Promise.allSettled(pending);
	const independent = queue.enqueue(edit(4, "y"));
	await drain(f);
	equal(await independent, edit(4, "y"), "other key blocked");
	await queue.flush();
	equal(sent, [edit(3), edit(4, "y")], "uncertain write replayed");
	const [issue] = queue.unresolved();
	if (!issue || issue.reason !== "outcome-unknown")
		throw new Error("missing uncertainty");
	await queue.resolve(issue, { decision: "discard" });
	for (const result of await outcomes) {
		check(
			result.status === "rejected" &&
				result.reason instanceof Error &&
				result.reason.message === "Outbox write discarded",
			"incorrect discard result",
		);
	}
	equal(f.acknowledged, [edit(4, "y")], "uncertain write acknowledged");
}

async function retire(f: Fixture, dispose: boolean) {
	const { queue, state, storage, open } = f;
	const gate = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const append = storage.append!;
	storage.append = async (payload) => {
		started.resolve();
		await gate.promise;
		return append(payload);
	};
	let successes = 0;
	for (const value of [1, 2, 3])
		void queue.enqueue(edit(value)).then(
			() => successes++,
			() => undefined,
		);
	await started.promise;
	if (dispose) queue.dispose();
	else state.owner = "other";
	state.online = true;
	gate.resolve();
	await turn();
	const next = open("other");
	try {
		await next.ready;
		await turn();
		await next.flush();
		check(
			f.sent.length === 0 && successes === 0 && state.writes === 0,
			"retired writer dispatched",
		);
		equal(queue.getSnapshot(), [], "retired view visible");
		const rows = await storage.load();
		check(
			rows.length > 0 &&
				rows.every((row) => restore(row.payload, scope) !== undefined),
			"cross-owner storage",
		);
	} finally {
		next.dispose();
	}
}

async function capped(
	f: Fixture,
	count: number,
	offset: number,
	replacements: number,
) {
	const { queue, state } = f;
	const calls = Array.from({ length: count }, (_, index) =>
		queue.enqueue(edit(index + offset)),
	);
	await turn();
	const last = edit(count - 1 + offset);
	equal(await f.durable(), [last], "group not durable");
	check(state.writes === count, "missing write notification");
	await drain(f);
	equal(
		await Promise.all(calls),
		calls.map(() => last),
		"wrong grouped caller outcome",
	);
	equal(f.sent, [last], "duplicate dispatch");
	check(state.attempts === replacements, "incorrect replacement count");
}

async function staleRefresh(f: Fixture) {
	const { queue, storage, state } = f;
	const original = queue.enqueue(edit(1));
	await turn();
	const loaded = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<void>();
	const load = storage.load;
	storage.load = async () => {
		const rows = await load();
		storage.load = load;
		loaded.resolve();
		await gate.promise;
		return rows;
	};
	state.online = true;
	const stale = queue.flush();
	await loaded.promise;
	const edits = [queue.enqueue(edit(2)), queue.enqueue(edit(3))];
	await turn();
	equal(f.sent, [], "dispatched during stale refresh");
	gate.resolve();
	await stale;
	equal(
		await Promise.all([original, ...edits]),
		[edit(3), edit(3), edit(3)],
		"stale refresh lost waiters",
	);
	equal(f.sent, [edit(3)], "stale refresh dispatched obsolete data");
}

async function observerFailure(
	f: Fixture,
	subscriber: boolean,
	brokenReporter = false,
) {
	const { state, queue, storage } = f;
	let committed = false;
	const failure = new Error("observer failed");
	const reported: unknown[] = [];
	let throws = 0;
	const fold = storage.appendOrReplace!;
	storage.appendOrReplace = async (...args) => {
		const result = await fold(...args);
		committed = result.replaced;
		return result;
	};
	function notify() {
		if (committed && !throws) {
			throws++;
			throw failure;
		}
	}
	if (subscriber) queue.subscribe(notify);
	else state.onWrite = notify;
	const outcomes: unknown[] = [];
	const last = edit(3);
	const original = Object.getOwnPropertyDescriptor(globalThis, "reportError");
	Object.defineProperty(globalThis, "reportError", {
		configurable: true,
		value: (error: unknown) => {
			reported.push(error);
			if (brokenReporter) throw new Error("reporter failed");
		},
	});
	try {
		for (const value of [1, 2, 3]) {
			void queue.enqueue(edit(value)).then(
				(result) => outcomes.push(result),
				(error: unknown) => outcomes.push(error),
			);
		}
		await turn();
	} finally {
		if (original) Object.defineProperty(globalThis, "reportError", original);
		else Reflect.deleteProperty(globalThis, "reportError");
	}
	check(throws === 1, "missing post-commit observer failure");
	check(
		reported.length === 1 && reported[0] === failure,
		"observer failure not reported exactly once",
	);
	equal(await f.durable(), [last], "observer changed durable result");
	equal(queue.getSnapshot(), [last], "observer retired the committed entry");
	equal(outcomes, [], "observer settled an unsent edit");
	await drain(f);
	await turn();
	equal(f.sent, [last], "observer changed dispatch");
	equal(f.acknowledged, [last], "observer changed acknowledgement");
	equal(outcomes, [last, last, last], "observer orphaned a waiter");
	equal(await storage.load(), [], "observer prevented cleanup");
}

async function retireAtClaim(
	f: Fixture,
	dispose: boolean,
	afterCommit: boolean,
) {
	const { state, storage, queue } = f;
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const claim = storage.withClaim!;
	storage.withClaim = async (id, work) => {
		entered.resolve();
		await release.promise;
		return claim(id, work);
	};
	let stopped = false;
	function retireOwner() {
		stopped = true;
		if (dispose) queue.dispose();
		else state.owner = "other";
	}
	if (afterCommit)
		state.onWrite = () => {
			if (state.writes === 2) retireOwner();
		};
	const outcomes: unknown[] = [];
	for (const n of [1, 2, 3]) {
		void queue.enqueue(edit(n)).then(
			(row) => outcomes.push(row),
			(error: unknown) => outcomes.push(error),
		);
	}
	await entered.promise;
	if (!afterCommit) retireOwner();
	release.resolve();
	await turn();
	check(stopped, "writer never retired");
	check(state.writes === (afterCommit ? 2 : 1), "published after retirement");
	const expected = afterCommit ? [edit(3)] : [edit(1), edit(2), edit(3)];
	equal(await f.durable(), expected, "writer crossed ownership during claim");
	equal(queue.getSnapshot(), [], "retired writer view");
	await drain(f);
	equal(f.sent, [], "retired writer dispatched");
	equal(outcomes, [], "retired writer settled unacknowledged writes");
	if (!dispose) {
		state.owner = "local";
		await queue.flush();
		await turn();
		equal(f.sent, expected, "resumed writer replayed stale edits");
		equal(
			outcomes,
			afterCommit ? [edit(3), edit(3), edit(3)] : expected,
			"resumed waiter ownership",
		);
	}
}

async function reentrant(f: Fixture, subscriber = false) {
	const { state, storage, queue } = f;
	const gate = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const fold = storage.appendOrReplace!;
	storage.appendOrReplace = async (...args) => {
		if (state.attempts === 1) {
			entered.resolve();
			await gate.promise;
		}
		return fold(...args);
	};
	const calls: Promise<unknown>[] = [];
	let settled = 0;
	function enqueue(value: number) {
		const result = queue.enqueue(edit(value));
		void result.then(
			() => settled++,
			() => settled++,
		);
		calls.push(result);
	}
	let added = false;
	function append() {
		if (added || state.attempts !== 1) return;
		added = true;
		enqueue(4);
		enqueue(5);
		state.online = true;
		void queue.flush();
	}
	if (subscriber) queue.subscribe(append);
	else state.onWrite = append;
	for (const n of [1, 2, 3]) enqueue(n);
	await entered.promise;
	await turn();
	equal(await f.durable(), [edit(3)], "reentrant edits crossed commit");
	check(
		settled === 0 && f.sent.length === 0,
		"reentrant flush sent a partial group",
	);
	gate.resolve();
	const rows = await Promise.all(calls);
	equal(
		rows,
		[edit(5), edit(5), edit(5), edit(5), edit(5)],
		"transferred waiters",
	);
	equal(f.sent, [edit(5)], "reentrant duplicate");
	check(state.attempts === 2 && state.writes === 5, "reentrant capture count");
}

// No yield after the first write. The first replacement must already
// include both followers before storage decides its outcome.
async function groupedFallback(f: Fixture, abort: boolean) {
	const { storage, queue, state } = f;
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const failure = new DOMException("cancelled", "AbortError");
	const append = storage.appendOrReplace!;
	const proposals: unknown[] = [];
	storage.appendOrReplace = async (payload, tail) => {
		proposals.push(
			[tail.expected, payload, tail.replacement].map(
				(text) => restore(text, scope)?.operation,
			),
		);
		if (proposals.length === 1) {
			entered.resolve();
			await release.promise;
			if (abort) throw failure;
		}
		return append(payload, tail);
	};
	const peer = f.open();
	try {
		await peer.ready;
		const outcomes: unknown[] = [];
		const calls = [1, 2, 3, 4].map((value) =>
			queue.enqueue(edit(value)).then(
				(row) => {
					outcomes.push(row);
					return row;
				},
				(error: unknown) => {
					outcomes.push(error);
					return error;
				},
			),
		);
		await entered.promise;
		const other = abort
			? undefined
			: peer.enqueue(edit(9)).then(
					() => false,
					(e: unknown) =>
						e instanceof Error && e.message.includes("Another owner settled"),
				);
		await turn();
		equal(
			await f.durable(),
			abort ? [edit(1)] : [edit(1), edit(9)],
			"uncommitted group visible",
		);
		equal(outcomes, [], "group settled before storage");
		release.resolve();
		await turn();
		const expected = abort ? [edit(1), edit(4)] : [edit(1), edit(9), edit(4)];
		equal(await f.durable(), expected, "group fallback order");
		equal(
			proposals,
			[
				[edit(1), edit(2), edit(4)],
				[edit(abort ? 3 : 2), edit(abort ? 4 : 3), edit(4)],
			],
			"wrong grouped proposal or retry predecessor",
		);
		check(
			state.writes === (abort ? 3 : 5),
			"incorrect durable notification count",
		);
		if (abort)
			check(
				outcomes.length === 1 && outcomes[0] === failure,
				"wrong abort waiter",
			);
		else equal(outcomes, [], "contention settled a caller");
		await drain(f);
		const [one, two, three, four] = await Promise.all(calls);
		equal([one, three, four], [edit(1), edit(4), edit(4)], "surviving waiters");
		check(abort ? two === failure : two === four, "initiator outcome");
		equal(f.sent, expected, "group fallback dispatch");
		equal(f.acknowledged, expected, "group fallback acknowledgement");
		if (other) {
			await peer.flush();
			check(await other, "foreign caller received local result");
		}
		equal(await storage.load(), [], "group fallback cleanup");
	} finally {
		release.resolve();
		peer.dispose();
	}
}

export async function checkOutboxRaces() {
	for (const run of [
		(f: Fixture) => groupedFallback(f, true),
		(f: Fixture) => groupedFallback(f, false),
		(f: Fixture) => retireAtClaim(f, false, false),
		(f: Fixture) => retireAtClaim(f, true, false),
		(f: Fixture) => retireAtClaim(f, false, true),
		(f: Fixture) => retireAtClaim(f, true, true),
		(f: Fixture) => observerFailure(f, true),
		(f: Fixture) => observerFailure(f, false),
		(f: Fixture) => interruptedFold(f, 1),
		(f: Fixture) => interruptedFold(f, 2),
		(f: Fixture) => contested(f, true),
		(f: Fixture) => contested(f, false),
		(f: Fixture) => retire(f, true),
		(f: Fixture) => retire(f, false),
		uncertain,
		staleRefresh,
		duringFold,
		reentrant,
		(f: Fixture) => reentrant(f, true),
		(f: Fixture) => observerFailure(f, true, true),
		(f: Fixture) => observerFailure(f, false, true),
		(f: Fixture) => capped(f, 32, 0, 2),
		(f: Fixture) => capped(f, 128, 0, 5),
		(f: Fixture) => capped(f, 32, 1000, 1),
		(f: Fixture) => capped(f, 33, 1000, 1),
		(f: Fixture) => capped(f, 34, 1000, 2),
		(f: Fixture) => capped(f, 128, 1000, 4),
	]) {
		const f = fixture();
		try {
			await f.queue.ready;
			await run(f);
		} finally {
			f.queue.dispose();
		}
	}
}
