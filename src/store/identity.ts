import { DateTime, RecordId, type RecordIdValue } from "surrealdb";
import { encode } from "./codec";

// Normalize only for identity checks, never for storage or dispatch. The SDK
// can decode an integer as either numeric type. Convert the represented
// integer to bigint, never the other way around: adjacent large keys differ.
// Object fields can return in a different order, even inside another id.
function canonical(value: RecordIdValue): RecordIdValue;
function canonical(value: unknown): unknown;
function canonical(value: unknown): unknown {
	if (typeof value === "number" && Number.isInteger(value))
		return BigInt(value);
	if (value instanceof Date) return new DateTime(value);
	if (value instanceof RecordId) {
		const record: RecordId = value;
		return new RecordId(record.table, canonical(record.id));
	}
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

/** Keep the existing display key for simple ids. For compound ids, align the
 * order of object fields across the overlay, live event and acknowledged row. */
export function recordKeyOf(id: unknown): string {
	return String(
		id instanceof RecordId && typeof id.id === "object" ? canonical(id) : id,
	);
}
