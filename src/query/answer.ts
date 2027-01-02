import { OrmError } from "../error";

/** One answer per statement. An empty row set and an explicit NONE both occupy a slot. */
export function singleAnswer(results: unknown): unknown {
	if (
		!Array.isArray(results) ||
		results.length !== 1 ||
		!Object.hasOwn(results, 0)
	) {
		const received = !Array.isArray(results)
			? typeof results
			: results.length === 1
				? "a missing answer"
				: results.length;
		throw new OrmError(
			`Expected one statement's answer, got ${received}. Check committed state before retrying.`,
		);
	}
	return results[0];
}
