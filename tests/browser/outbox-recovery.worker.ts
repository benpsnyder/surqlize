/** One page owner in its own JS realm and IndexedDB connection. Only the sender
 * and explicitly selected storage barriers are scripted. */
import { RecordId } from "surrealdb";
import { decode, encode } from "../../src/store/codec";
import { Outbox, type OutboxOp } from "../../src/store/outbox";
import type {
	OutboxIssue,
	OutboxResolution,
} from "../../src/store/outbox-recovery";
import {
	indexedDbStorage,
	type OutboxStorage,
} from "../../src/store/outbox-storage";

export type Setup = {
	name: string;
	scope?: string;
	hold?: "send" | "refresh" | "claim";
	failRemoval?: boolean;
	noFold?: boolean;
	lost?: boolean;
	legacy?: boolean;
};
export type Command =
	| Setup
	| { write: string; id?: string; edit?: boolean }
	| { decide: OutboxResolution["decision"]; id?: string }
	| "inspect"
	| "flush"
	| "pause"
	| "release"
	| "switch"
	| "capture"
	| "allow"
	| "offline"
	| "dispose";

const entered = Promise.withResolvers<void>();
const resume = Promise.withResolvers<void>();
const events: string[] = [];
const operation = (value: string, id = "one"): OutboxOp => ({
	table: "item",
	id,
	kind: "create",
	data: { value },
});
const label = (op: OutboxOp) => String(op.data?.value);
const record = (id: string) => ({ id: new RecordId("item", id), value: "old" });

let owner = "scope-a";
let online = false;
let failRemoval = false;
let paused = false;
let read: OutboxStorage["load"];
let queue: Outbox;
let captured: OutboxIssue | undefined;
let appended = Promise.withResolvers<void>();
let draining: Promise<void> | undefined;

async function pause() {
	entered.resolve();
	await resume.promise;
}

function storageFor(setup: Setup) {
	const storage = indexedDbStorage(setup.name);
	const { append, compareAndSwap, load } = storage;
	if (!append || !compareAndSwap)
		throw new Error("Missing atomic storage methods");
	read = load;
	storage.load = async () => {
		const rows = await load();
		if (paused && setup.hold === "refresh") await pause();
		return rows;
	};
	storage.append = async (payload) => {
		const seq = await append(payload);
		appended.resolve();
		return seq;
	};
	storage.compareAndSwap = async (seq, previous, next) => {
		if (next === undefined && failRemoval)
			throw new Error("Removal interrupted");
		if (paused && setup.hold === "claim" && next !== undefined) {
			const row = decode(next);
			if (
				row &&
				typeof row === "object" &&
				"phase" in row &&
				row.phase === "sending"
			)
				await pause();
		}
		return compareAndSwap(seq, previous, next);
	};
	return storage;
}

async function start(setup: Setup) {
	owner = setup.scope ?? owner;
	failRemoval = setup.failRemoval ?? false;
	let lose = setup.lost;
	const storage = storageFor(setup);
	if (setup.legacy) await storage.put(1, encode(operation("old")));
	queue = new Outbox({
		storage,
		canFold: () => !setup.noFold,
		onWrite: () => appended.resolve(),
		outboxScope: { key: owner, current: () => owner, legacy: "review" },
		isOnline: () => online,
		isPermanent: () => false,
		retry: { minMs: 60_000, maxMs: 60_000 },
		send: async (op) => {
			events.push(`send:${label(op)}`);
			if (lose) {
				lose = false;
				throw new Error("Lost reply after dispatch");
			}
			if (paused && setup.hold === "send" && op.id === "one") await pause();
			return { ...record(String(op.id)), value: label(op) };
		},
		acknowledge: (op) => events.push(`ack:${label(op)}`),
	});
	await queue.ready;
}

async function decide(command: Extract<Command, { decide: string }>) {
	if (!captured) throw new Error("Expected a captured issue");
	const decision = command.decide;
	const result: OutboxResolution =
		decision === "applied"
			? { decision, row: record(command.id ?? "one") }
			: { decision };
	await queue.resolve(captured, result).then(
		() => events.push(`resolved:${decision}`),
		() => events.push(`refused:${decision}`),
	);
}

async function command(action: Command) {
	if (typeof action === "object") {
		if ("name" in action) return start(action);
		if ("decide" in action) return decide(action);
		appended = Promise.withResolvers<void>();
		const { write, id } = action;
		const done = queue
			.enqueue({
				...operation(write, id),
				kind: action.edit ? "update" : "create",
			})
			.then(
				() => events.push(`ok:${write}`),
				() => events.push(`rejected:${write}`),
			);
		await Promise.race([appended.promise, done]);
		return;
	}
	switch (action) {
		case "capture":
			captured = queue.unresolved()[0];
			break;
		case "switch":
			owner = "scope-b";
			break;
		case "allow":
			failRemoval = false;
			break;
		case "offline":
			online = false;
			break;
		case "dispose":
			queue.dispose();
			break;
		case "pause":
			online = paused = true;
			draining = queue.flush();
			await entered.promise;
			break;
		case "release":
			paused = false;
			resume.resolve();
			await draining;
			break;
		case "flush":
			online = true;
			await queue.flush();
			break;
	}
}

const view = async () => ({
	rows: await read(),
	events,
	pending: queue.getSnapshot().map(label),
	issues: queue.unresolved().map((issue) => issue.reason),
});
export type View = Awaited<ReturnType<typeof view>>;
self.addEventListener("message", (message: MessageEvent<Command>) => {
	void command(message.data)
		.then(view)
		.then(
			(state) => self.postMessage(state),
			(error: unknown) => self.postMessage(String(error)),
		);
});
