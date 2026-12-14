import { encode } from "../../src/store/codec";
import { memoryStorage, Outbox } from "../../src/store/outbox";

/** An existing version-two entry known to be unsent. */
export function queued(operation: unknown) {
	return encode({
		version: 2,
		scope: outboxScope.key,
		phase: "ready",
		operationId: crypto.randomUUID(),
		revision: crypto.randomUUID(),
		operation,
	});
}

export const outboxScope = { key: "fixture", current: () => "fixture" };

/** A real pending view, preloaded from memory storage and kept offline. */
export async function pendingView() {
	const storage = memoryStorage();
	await storage.put(1, queued({ table: "task", kind: "delete", id: "prior" }));
	const pending = new Outbox({
		storage,
		outboxScope,
		send: () => Promise.reject(new Error("unexpected dispatch")),
		acknowledge() {},
		isPermanent: () => false,
		isOnline: () => false,
		retry: { minMs: 5, maxMs: 10 },
	});
	await pending.ready;
	return { pending, storage };
}
