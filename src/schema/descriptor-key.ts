import { Predicate, type Schema } from "effect";
import { RecordId, type RecordIdValue, Uuid } from "surrealdb";
import { OrmError } from "../error";
import type { AbstractType } from "../types";

/** Operation schemas supplied by an adapter, independent of its package. */
export type DescriptorCodecs = {
	readonly presence: Readonly<
		Record<
			string,
			{
				readonly create: string;
				readonly merge: string;
				readonly content: string;
			}
		>
	>;
	readonly id: Schema.Top;
	readonly select: Schema.Top;
	readonly visible?: Schema.Top;
	readonly create?: Schema.Top;
	readonly merge?: Schema.Top;
	readonly content?: Schema.Top;
	readonly read: Schema.Top;
	readonly visibility: "select" | "visible";
};

/** Kept on the id field so that derived tables retain their key contract. */
export const descriptorKey = Symbol.for("surqlize/descriptor-key");

export type DescriptorKey<
	Stored = unknown,
	Named = unknown,
	Names extends readonly string[] = readonly string[],
	Codecs extends DescriptorCodecs = DescriptorCodecs,
> = {
	readonly [descriptorKey]: {
		readonly names: Names;
		readonly stored?: Stored;
		readonly named?: Named;
		readonly codecs: Codecs;
		readonly row: AbstractType;
		readonly accepts: (value: unknown) => boolean;
	};
};

/** Retain optional properties, open rows and brands as emitted. */
export type DescriptorRow<Fields, Fallback> = Fields extends {
	readonly id: DescriptorKey<unknown, unknown, readonly string[], infer Codecs>;
}
	? WithExtraFields<Codecs["read"]["Type"], Fallback>
	: Fallback;

type WithExtraFields<Row, Fallback> = unknown extends Row
	? Fallback
	: Exclude<keyof Fallback, keyof Row> extends never
		? Row
		: Row & Omit<Fallback, keyof Row>;

export type HasDescriptor = {
	readonly _fields: { readonly id: AbstractType & DescriptorKey };
};

export function hasDescriptor(table: unknown): table is HasDescriptor {
	return (
		Predicate.hasProperty(table, "_fields") &&
		Predicate.hasProperty(table._fields, "id") &&
		Predicate.hasProperty(table._fields.id, descriptorKey)
	);
}

/** Only an unmodified row can use the descriptor's whole-record decoder. */
export function storedRow(table: unknown): AbstractType | undefined {
	if (!hasDescriptor(table)) return undefined;
	if ("attachedModel" in table && table.attachedModel) return undefined;
	if (
		"computedFields" in table &&
		Array.isArray(table.computedFields) &&
		table.computedFields.length
	)
		return undefined;
	return table._fields.id[descriptorKey].row;
}

export function descriptorOf(table: unknown): DescriptorCodecs | undefined {
	return hasDescriptor(table)
		? table._fields.id[descriptorKey].codecs
		: undefined;
}

export type PresenceOf<S> = S extends HasDescriptor
	? S["_fields"]["id"][typeof descriptorKey]["codecs"]["presence"]
	: never;

type Operation =
	| "id"
	| "read"
	| "select"
	| "visible"
	| "create"
	| "merge"
	| "content";
type CodecOf<S, Op extends Operation> = S extends HasDescriptor
	? S["_fields"]["id"][typeof descriptorKey]["codecs"] extends Record<
			Op,
			infer C extends Schema.Top
		>
		? C
		: never
	: never;

export type DescriptorInput<S, Op extends Operation> = CodecOf<S, Op>["Type"];
export type DescriptorEncoded<S, Op extends Operation> = CodecOf<
	S,
	Op
>["Encoded"];

export type KeyNamesOf<S> = S extends HasDescriptor
	? S["_fields"]["id"][typeof descriptorKey]["names"][number]
	: never;

export function keyNames(table: unknown): readonly string[] {
	return hasDescriptor(table) ? table._fields.id[descriptorKey].names : [];
}

type StoredKey<S> = S extends {
	readonly _fields: { readonly id: DescriptorKey<infer Stored> };
}
	? Stored
	: RecordIdValue;

/** Raw subject keys, including named input for generated tuples. */
export type KeyOf<S> = S extends {
	readonly _fields: { readonly id: DescriptorKey<infer Stored, infer Named> };
}
	? Stored | Named
	: RecordIdValue;

/** A direct SDK id may lack the generated brand, but its table and stored key must match. */
export type IdOf<S> = S extends { readonly tb: infer Tb extends string }
	? RecordId<Tb> & { readonly id: StoredKey<S> }
	: never;

type EndpointId<R> =
	R extends RecordId<infer Tb>
		? RecordId<Tb> & { readonly id: R["id"] }
		: never;

export type EndpointOf<S, Side extends "in" | "out"> = S extends HasDescriptor
	? S["_fields"] extends Record<Side, infer Field extends AbstractType>
		? EndpointId<Field["infer"]>
		: never
	: RecordId;

const invalid = (tb: string) =>
	new OrmError(`Invalid record key for table "${tb}"`);

function normalize(
	tb: string,
	value: unknown,
	names: readonly string[],
): RecordIdValue {
	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "bigint" ||
		Array.isArray(value) ||
		value instanceof Uuid
	)
		return value;
	if (!Predicate.isObject(value)) throw invalid(tb);
	const proto = Object.getPrototypeOf(value);
	if (proto !== null && proto !== Object.prototype) throw invalid(tb);
	if (names.length === 0) return value;
	if (
		Reflect.ownKeys(value).length !== names.length ||
		names.some((name) => !Object.hasOwn(value, name))
	)
		throw invalid(tb);
	return names.map((name) => value[name]);
}

/** Only owned key containers are copied. Keep native SDK leaves and their precision. */
function copyPart(value: unknown, parents: Set<object>): unknown {
	if (typeof value !== "object" || value === null) return value;
	const proto = Object.getPrototypeOf(value);
	if (!Array.isArray(value) && proto !== null && proto !== Object.prototype)
		return value;
	if (parents.has(value))
		throw new OrmError("A record key cannot contain a cycle");
	parents.add(value);
	const copy = Array.isArray(value)
		? value.map((part) => copyPart(part, parents))
		: Object.fromEntries(
				Object.entries(value).map(([key, part]) => [
					key,
					copyPart(part, parents),
				]),
			);
	parents.delete(value);
	return copy;
}

function snapshotKey(tb: string, value: RecordIdValue): RecordIdValue {
	if (typeof value !== "object" || value instanceof Uuid) return value;
	return normalize(tb, copyPart(value, new Set()), []);
}

export function snapshotId<N extends string>(record: RecordId<N>): RecordId<N> {
	const stored = snapshotKey(record.table.name, record.id);
	return stored === record.id ? record : new RecordId(record.table, stored);
}

export function recordFor<Tb extends string>(
	table: { readonly tb: Tb },
	input: unknown,
): RecordId<Tb> {
	if (!table) throw new OrmError("The record refers to an unregistered table");
	if (input instanceof RecordId && input.table.name !== table.tb)
		throw invalid(table.tb);
	const spec = hasDescriptor(table)
		? table._fields.id[descriptorKey]
		: undefined;
	let id: RecordId<Tb>;
	if (input instanceof RecordId) {
		id = spec ? snapshotId(input) : input;
	} else {
		const raw = normalize(table.tb, input, spec?.names ?? []);
		id = new RecordId(table.tb, spec ? snapshotKey(table.tb, raw) : raw);
	}
	if (spec && !spec.accepts(id)) throw invalid(table.tb);
	return id;
}

/** A table plus its key and a single RecordId are separate call forms. */
export function fromRawKey<Tb extends string>(
	table: { readonly tb: Tb },
	input: unknown,
): RecordId<Tb> {
	if (input instanceof RecordId)
		throw new OrmError(
			"Pass a RecordId alone, or pass the table and its raw key",
		);
	return recordFor(table, input);
}

export function keyFor(
	table: { readonly tb: string },
	input: unknown,
): RecordIdValue {
	return fromRawKey(table, input).id;
}

export function validateEndpoint(
	edge: { readonly tb: string; readonly _fields: Record<string, AbstractType> },
	side: "in" | "out",
	record: unknown,
): void {
	if (hasDescriptor(edge) && !edge._fields[side]?.validate(record)) {
		throw new OrmError(`Invalid ${side} endpoint for relation "${edge.tb}"`);
	}
}
