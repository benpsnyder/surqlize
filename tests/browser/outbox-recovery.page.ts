import type { Command, Setup, View } from "./outbox-recovery.worker";

const has = (state: View, value: string) =>
	state.rows.some((row) => row.payload.includes(JSON.stringify(value)));
function check(ok: boolean, message: string) {
	if (!ok) throw new Error(message);
}

function start(name: string, workers: Worker[]) {
	return async (setup: Omit<Setup, "name"> = {}) => {
		const worker = new Worker("/worker.js", { type: "module" });
		workers.push(worker);
		const ask = (action: Command) =>
			new Promise<View>((resolve, reject) => {
				const timeout = setTimeout(
					() => reject(new Error("Worker did not respond")),
					5000,
				);
				worker.onmessage = (event: MessageEvent<View | string>) => {
					clearTimeout(timeout);
					if (typeof event.data === "string") reject(new Error(event.data));
					else resolve(event.data);
				};
				worker.onerror = (event) => {
					clearTimeout(timeout);
					reject(new Error(event.message));
				};
				worker.postMessage(action);
			});
		await ask({ name, ...setup });
		return Object.assign(ask, { close: () => worker.terminate() });
	};
}

type Start = ReturnType<typeof start>;
const failures: string[] = [];
async function test(name: string, run: (open: Start) => Promise<void>) {
	const workers: Worker[] = [];
	try {
		await run(start(name, workers));
	} catch (error) {
		failures.push(`${name}: ${String(error)}`);
	} finally {
		for (const worker of workers) worker.terminate();
	}
}

async function held(open: Start) {
	const a = await open({ hold: "send" });
	await a({ write: "old" });
	await a("pause");
	return a;
}
async function interrupted(open: Start) {
	const a = await held(open);
	a.close();
	const b = await open();
	const recovered = await b("capture");
	check(recovered.issues[0] === "outcome-unknown", "Missing dispatch intent");
	return b;
}

export async function recovery() {
	await test("append from an earlier snapshot", async (open) => {
		const a = await open(),
			b = await open();
		await a({ write: "old" });
		const next = await b({ write: "newer", id: "two" });
		check(
			has(next, "old") && has(next, "newer"),
			"A stale tab overwrote an existing row",
		);
	});
	await test("unseen dependent predecessor", async (open) => {
		const b = await open(),
			a = await held(open);
		await b({ write: "newer" });
		const busy = await b("flush");
		check(
			!busy.events.length && has(busy, "old") && has(busy, "newer"),
			"A dependent escaped the held write",
		);
		await a("release");
	});
	await test("handoff and late completion", async (open) => {
		const a = await held(open),
			b = await open();
		check(
			!(await b("flush")).events.length,
			"A second tab repeated an active write",
		);
		const c = await open();
		await c({ write: "late", id: "two" });
		await a("release");
		check(
			has(await c("inspect"), "late"),
			"A late completion removed another entry",
		);
	});
	await test("failed durable retirement", async (open) => {
		const a = await open({ failRemoval: true });
		await a({ write: "old" });
		const failed = await a("flush");
		check(
			failed.issues[0] === "cleanup" && !failed.events.includes("ok:old"),
			"Published before cleanup",
		);
		await a("dispose");
		const b = await open();
		check(
			!(await b("flush")).events.length,
			"Retried after confirmed delivery",
		);
	});
	await test("scope partition", async (open) => {
		const a = await open();
		await a({ write: "old" });
		await a("dispose");
		const b = await open({ scope: "scope-b" });
		const state = await b("flush");
		check(
			!state.events.length &&
				!state.pending.length &&
				!state.issues.length &&
				has(state, "old"),
			"Another owner inherited a write",
		);
	});
	await test("active owner holds resolution", async (open) => {
		const a = await held(open),
			b = await open();
		await b("capture");
		const active = await b({ decide: "not-applied" });
		check(
			active.events.includes("refused:not-applied"),
			"Replayed during a live claim",
		);
		check(
			(await a("release")).events.includes("ok:old"),
			"Owner lost its write",
		);
		check(
			!(await b("flush")).events.includes("send:old"),
			"Second tab replayed the write",
		);
	});
	await test("crash and reconcile", async (open) => {
		const b = await interrupted(open),
			c = await open();
		await c("capture");
		check(
			!(await b("flush")).events.length,
			"An interrupted send was replayed",
		);
		const wrong = await b({ decide: "applied", id: "other" });
		check(
			wrong.events.includes("refused:applied") && has(wrong, "old"),
			"Accepted the wrong record",
		);
		const settled = await b({ decide: "applied" });
		check(
			settled.events.includes("resolved:applied") && !has(settled, "old"),
			"A proven write stayed unresolved",
		);
		const stale = await c({ decide: "not-applied" });
		check(
			stale.events.includes("refused:not-applied") &&
				!(await c("flush")).events.includes("send:old"),
			"A stale resolution replayed the write",
		);
	});
	await test("old resolution after confirmed non-delivery", async (open) => {
		const b = await interrupted(open),
			c = await open();
		await c("capture");
		await b({ decide: "not-applied" });
		const stale = await c({ decide: "applied" });
		check(
			stale.events.includes("refused:applied") &&
				!stale.events.includes("ack:old") &&
				has(stale, "old"),
			"An old proof settled a later revision",
		);
		check(
			(await b("flush")).events.filter((e) => e === "send:old").length === 1,
			"A proven unsent write must send once",
		);
	});
	await test("independent progress", async (open) => {
		const b = await interrupted(open);
		await b({ write: "newer" });
		await b({ write: "free", id: "two" });
		const next = await b("flush");
		check(
			next.events.filter((e) => e.startsWith("send:")).join() === "send:free" &&
				has(next, "old") &&
				has(next, "newer"),
			"Incorrect dependency order",
		);
	});
	await test("retired sequence gap", async (open) => {
		const a = await open({ hold: "send" }),
			b = await open();
		await a({ write: "old", id: "first" });
		await a({ write: "middle" });
		await a("pause");
		const state = await b({ write: "newer" });
		const ordered = [...state.rows].sort((x, y) => x.seq - y.seq);
		check(
			ordered.length === 2 &&
				ordered[0]?.payload.includes("middle") === true &&
				ordered[1]?.payload.includes("newer") === true,
			"A stale tab reused a lower slot",
		);
		check(!(await b("flush")).events.length, "Newer write jumped the queue");
		await a("release");
	});
	await test("scope switch before dispatch", async (open) => {
		const a = await open();
		await a({ write: "old" });
		await a("switch");
		const state = await a("flush");
		check(
			!state.events.length && !state.pending.length && has(state, "old"),
			"Wrong scope sent or inherited the write",
		);
	});
	await test("review an unscoped legacy row", async (open) => {
		const a = await open({ legacy: true });
		const state = await a("flush");
		check(
			state.issues[0] === "legacy" && !state.events.length && has(state, "old"),
			"Replayed a legacy write without proof",
		);
	});
	await test("applied proof survives cleanup failure", async (open) => {
		const a = await open({ lost: true, failRemoval: true });
		await a({ write: "old" });
		await a("flush");
		await a("capture");
		await a("offline");
		const known = await a({ decide: "applied" });
		check(
			known.issues[0] === "cleanup" && known.events.includes("refused:applied"),
			"Lost an applied proof",
		);
		await a("allow");
		check(
			(await a({ decide: "not-applied" })).events.includes(
				"refused:not-applied",
			),
			"Reused an old issue",
		);
		check(
			(await a("flush")).events.filter((e) => e === "send:old").length === 1,
			"Repeated a confirmed write",
		);
	});
	await test("append while a storage snapshot is pending", async (open) => {
		const a = await open({ hold: "refresh" });
		await a("pause");
		await a({ write: "newer" });
		await a("release");
		const state = await a("flush");
		check(
			state.events.join() === "send:newer,ack:newer,ok:newer",
			"A stale snapshot detached a live caller",
		);
	});
	await test("scope switch during claim", async (open) => {
		const a = await open({ hold: "claim" });
		await a({ write: "old" });
		await a("pause");
		await a("switch");
		const state = await a("release");
		check(
			!state.events.length && has(state, "old"),
			"Sent after the owner changed during CAS",
		);
	});
	await test("replace only the local ready tail", async (open) => {
		const a = await open();
		await a({ write: "original" });
		const merged = await a({ write: "edit", edit: true });
		check(
			merged.rows.length === 1 &&
				has(merged, "edit") &&
				!has(merged, "original"),
			"Edit did not replace the ready tail",
		);
		const drained = await a("flush");
		check(
			drained.events.join() === "send:edit,ack:edit,ok:original,ok:edit",
			"Folded callers did not share one acknowledged result",
		);
	});
	await test("no folding across an unseen edit", async (open) => {
		const a = await open(),
			b = await open();
		await a({ write: "original" });
		await b({ write: "middle", edit: true });
		const queued = await a({ write: "last", edit: true });
		check(queued.rows.length === 3, "Folded past a second writer");
		const state = await a("flush");
		check(
			state.events.filter((e) => e.startsWith("send:")).join() ===
				"send:original,send:middle,send:last",
			"Edits reordered across tabs",
		);
	});
	await test("the claimant owns the ready tail", async (open) => {
		const a = await open();
		await a({ write: "original" });
		const b = await open({ hold: "claim" });
		await b("pause");
		const queued = await a({ write: "last", edit: true });
		check(
			queued.rows.length === 2 && has(queued, "original"),
			"Replaced a claimed predecessor",
		);
		check(
			(await b("release")).events.includes("ack:original"),
			"Displaced the active sender",
		);
		const state = await a("flush");
		check(
			state.events.join() === "rejected:original,send:last,ack:last,ok:last",
			"Cross-owner retirement settled the wrong waiter",
		);
	});
	await test("a retired position may be reused without folding", async (open) => {
		const a = await open();
		await a({ write: "original" });
		const b = await open();
		await b("flush");
		const queued = await a({ write: "last", edit: true });
		check(
			queued.rows.length === 1 &&
				queued.rows[0]?.seq === 1 &&
				has(queued, "last"),
			"Unexpected tail position",
		);
		const state = await a("flush");
		check(
			state.events.join() === "rejected:original,send:last,ack:last,ok:last",
			"Reused a retired operation identity",
		);
	});
	await test("an imported tail has no local caller", async (open) => {
		const a = await open();
		await a({ write: "original" });
		const b = await open();
		check(
			(await b({ write: "last", edit: true })).rows.length === 2,
			"Folded into an imported operation",
		);
	});
	await test("generated writes stay separate", async (open) => {
		const a = await open({ noFold: true });
		await a({ write: "original" });
		check(
			(await a({ write: "last", edit: true })).rows.length === 2,
			"Skipped the generated input policy",
		);
	});
	if (failures.length > 0) throw new Error(failures.join("\n"));
}
