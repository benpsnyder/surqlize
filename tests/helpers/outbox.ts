import { encode } from "../../src/store/codec";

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
