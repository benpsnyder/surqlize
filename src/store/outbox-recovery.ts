import { RecordId } from "surrealdb";
import { decode, encode } from "./codec";
import type { OutboxOp } from "./outbox";
import type { OutboxStorage } from "./outbox-storage";

/** An opaque, stable partition for the server, namespace, database and owner.
 * Never use a password, token or other credential as the key. */
export type OutboxScope = {
	readonly key: string;
	readonly current: () => string | undefined;
	/** Adopt unscoped writes only after verifying the original owner. */
	readonly legacy?: "review";
};

export type OutboxIssue = {
	readonly operationId: string;
	readonly revision: string;
	readonly operation: OutboxOp;
	readonly reason: "legacy" | "outcome-unknown" | "invalid-result" | "cleanup";
};

/** Decide only after independently checking the effect of this exact write.
 * A missing response or a missing row alone cannot establish non-delivery. */
export type OutboxResolution =
	| { readonly decision: "applied"; readonly row: unknown }
	| { readonly decision: "not-applied" }
	| { readonly decision: "discard" };

export type Phase = "ready" | "retry" | "sending" | OutboxIssue["reason"];
export type Envelope = {
	readonly version: 2;
	readonly scope: string;
	readonly phase: Phase;
	readonly operationId: string;
	readonly revision: string;
	readonly operation: OutboxOp;
};

export function fresh(
	operation: OutboxOp,
	scope: string,
	phase: "ready" | "legacy" = "ready",
): Envelope {
	return {
		version: 2,
		scope,
		phase,
		operation,
		operationId: crypto.randomUUID(),
		revision: crypto.randomUUID(),
	};
}

export function advance(
	row: Envelope,
	phase: Phase,
	operation = row.operation,
): Envelope {
	return { ...row, phase, operation, revision: crypto.randomUUID() };
}

function validOp(value: unknown): value is OutboxOp {
	return (
		typeof value === "object" &&
		value !== null &&
		"table" in value &&
		typeof value.table === "string" &&
		value.table.length > 0 &&
		"id" in value &&
		"kind" in value &&
		(value.kind === "create" ||
			value.kind === "update" ||
			value.kind === "delete")
	);
}

function validRow(value: unknown): value is Envelope {
	return (
		typeof value === "object" &&
		value !== null &&
		"version" in value &&
		value.version === 2 &&
		"scope" in value &&
		typeof value.scope === "string" &&
		value.scope.length > 0 &&
		"revision" in value &&
		typeof value.revision === "string" &&
		value.revision.length > 0 &&
		"operationId" in value &&
		typeof value.operationId === "string" &&
		value.operationId.length > 0 &&
		"phase" in value &&
		typeof value.phase === "string" &&
		[
			"ready",
			"retry",
			"sending",
			"legacy",
			"outcome-unknown",
			"invalid-result",
			"cleanup",
		].includes(value.phase) &&
		"operation" in value &&
		validOp(value.operation)
	);
}

export function restore(
	payload: string,
	scope: OutboxScope,
): Envelope | undefined {
	const row = decode(payload);
	if (validRow(row)) return row.scope === scope.key ? row : undefined;
	if (validOp(row) && !("version" in row)) {
		if (scope.legacy !== "review" || scope.current() !== scope.key)
			throw new Error(
				"Unscoped outbox entries require an explicit legacy owner review",
			);
		return fresh(row, scope.key, "legacy");
	}
	throw new Error("Invalid or unsupported outbox entry");
}

export function issueFor(row: Envelope): OutboxIssue | undefined {
	const { operationId, revision, operation, phase } = row;
	if (phase === "ready" || phase === "retry") return;
	return {
		operationId,
		revision,
		operation: decode(encode(operation)) as OutboxOp,
		reason: phase === "sending" ? "outcome-unknown" : phase,
	};
}

export function checkResolution(record: Envelope, result: OutboxResolution) {
	if (result.decision === "discard") return;
	if (result.decision === "not-applied") {
		if (record.phase === "invalid-result" || record.phase === "cleanup")
			throw new Error("A confirmed answer cannot be replayed");
		return;
	}
	const { table, id, kind } = record.operation;
	if (result.decision === "applied") {
		const { row } = result;
		if (
			kind === "delete"
				? row === undefined
				: typeof row === "object" &&
					row !== null &&
					"id" in row &&
					row.id instanceof RecordId &&
					String(row.id.table) === table &&
					sameId(row.id.id, id)
		)
			return;
	}
	throw new Error("The resolution must match the pending record");
}

// Object keys can arrive in a different order after database round trips.
function canonical(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonical);
	if (
		value !== null &&
		typeof value === "object" &&
		Object.getPrototypeOf(value) === Object.prototype
	)
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((key) => [key, canonical(Reflect.get(value, key))]),
		);
	return value;
}

export const sameId = (left: unknown, right: unknown): boolean =>
	encode(canonical(left)) === encode(canonical(right));

const active = new WeakMap<OutboxStorage, Set<string>>();

/** Legacy adapters require exclusive, single-writer ownership. */
export async function claim<A>(
	storage: OutboxStorage,
	id: string,
	run: () => Promise<A>,
) {
	if (storage.withClaim) return storage.withClaim(id, run);
	const held = active.get(storage) ?? new Set<string>();
	if (held.has(id)) return;
	active.set(storage, held);
	held.add(id);
	try {
		return await run();
	} finally {
		held.delete(id);
	}
}

export async function replace(
	storage: OutboxStorage,
	seq: number,
	expected: string,
	next: string | undefined,
) {
	if (storage.compareAndSwap) {
		if (await storage.compareAndSwap(seq, expected, next)) return;
	} else if (
		(await storage.load()).some(
			(row) => row.seq === seq && row.payload === expected,
		)
	) {
		if (next === undefined) await storage.remove(seq);
		else await storage.put(seq, next);
		return;
	}
	throw new Error("Outbox revision changed in another writer");
}
