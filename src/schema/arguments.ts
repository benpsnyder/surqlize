import { Exit, Schema, SchemaParser } from "effect";
import {
	type Bound,
	BoundExcluded,
	BoundIncluded,
	type RecordId,
	RecordIdRange,
	type RecordIdValue,
} from "surrealdb";
import { OrmError } from "../error";
import type {
	CreateInput,
	JsonPatchOp,
	ModificationState,
} from "../query/modification-methods";
import type { RelateEndpoint } from "../query/relate";
import type { ObjectType } from "../types";
import type { __type, WorkableContext } from "../utils";
import {
	type DescriptorInput,
	descriptorOf,
	type EndpointOf,
	fromRawKey,
	type HasDescriptor,
	hasDescriptor,
	type IdOf,
	type KeyNamesOf,
	type KeyOf,
	keyFor,
	keyNames,
	type PresenceOf,
	recordFor,
} from "./descriptor-key";
import type { EdgeSchema } from "./edge";

/** A key for one table cannot select an arbitrary member of a union. */
export type SingleTable<N, All = N> = N extends unknown
	? [All] extends [N]
		? N
		: never
	: never;

/** Check named components even when the argument came from a variable. */
export type ExactKey<K, Inputs> = K extends readonly unknown[]
	? unknown
	: Inputs extends unknown
		? K extends Inputs
			? Exclude<keyof K, keyof Inputs> extends never
				? unknown
				: never
			: never
		: never;

/** A literal endpoint must obey the same key contract as a direct lookup. */
export type CheckedValue<Tables, V> =
	V extends RecordId<infer Tb>
		? Tb extends keyof Tables
			? IdOf<Tables[Tb]>
			: unknown
		: V extends { readonly id: RecordId<infer Tb> }
			? Tb extends keyof Tables
				? { readonly id: IdOf<Tables[Tb]> }
				: unknown
			: unknown;

/** Keep an explicit undefined distinct from an omitted key on generated tables. */
export function targetOf<N extends string>(
	name: N,
	table: { readonly tb: N },
	keys: [] | [unknown],
): N | RecordId<N> {
	if (keys.length === 0 || (keys[0] === undefined && !hasDescriptor(table)))
		return name;
	return fromRawKey(table, keys[0]);
}

export type UniqueColumns<Names extends readonly string[]> =
	Names extends readonly [infer Head, ...infer Tail extends readonly string[]]
		? Head extends Tail[number]
			? never
			: UniqueColumns<Tail>
		: unknown;

export type RangeFor<S> =
	IdOf<S> extends RecordId<infer N, infer K> ? RecordIdRange<N, K> : never;

export function checkedRange<N extends string>(
	table: { readonly tb: N },
	range: RecordIdRange<N>,
): RecordIdRange<N> {
	const bound = (value: Bound<RecordIdValue>) => {
		if (!value) return undefined;
		const key = keyFor(table, value.value);
		return value instanceof BoundIncluded
			? new BoundIncluded(key)
			: new BoundExcluded(key);
	};
	return new RecordIdRange(range.table, bound(range.begin), bound(range.end));
}

type ResultRecord<Id> =
	Id extends RecordId<infer N>
		? RecordId<N> | { readonly id: RecordId<N> }
		: never;
type ResultRows<Id> = ResultRecord<Id> | readonly ResultRecord<Id>[];
type EndpointQuery<C extends WorkableContext, S, Id> = Exclude<
	RelateEndpoint<C>,
	RecordId | RecordId[]
> &
	(S extends HasDescriptor
		? { readonly [__type]: { readonly infer: ResultRows<Id> } }
		: unknown);

export type Endpoints<
	C extends WorkableContext,
	S,
	Side extends "in" | "out",
> = [S] extends [EdgeSchema]
	?
			| EndpointOf<S, Side>
			| EndpointOf<S, Side>[]
			| EndpointQuery<C, S, EndpointOf<S, Side>>
	: never;

type Operation = "create" | "merge" | "content";
export type OperationInput<
	S,
	Op extends Operation,
	Fallback,
> = S extends HasDescriptor ? DescriptorInput<S, Op> : Fallback;

type InsertItem<S extends { readonly schema: ObjectType }> = OperationInput<
	S,
	"create",
	CreateInput<S["schema"], "accept">
> & { id?: KeyOf<S> | IdOf<S> };
export type InsertData<S> = S extends HasDescriptor & {
	readonly schema: ObjectType;
}
	? InsertItem<S> | readonly InsertItem<S>[]
	: unknown;

/** Generic SET and MERGE calls infer their data type, including extra fields. */
type Excluded<S, Op extends Operation> = {
	[K in keyof PresenceOf<S>]: PresenceOf<S>[K] extends Record<Op, "excluded">
		? K
		: never;
}[keyof PresenceOf<S>];
export type FixedKeys<
	S,
	Op extends Operation = "merge",
> = S extends HasDescriptor
	?
			| KeyNamesOf<S>
			| "id"
			| (S extends EdgeSchema ? "in" | "out" : never)
			| Excluded<S, Op>
	: never;

export type WritableKeys<
	S,
	Op extends Operation = "merge",
> = S extends HasDescriptor
	? { readonly [K in FixedKeys<S, Op>]?: never }
	: unknown;

type InsertCell<S, K> = K extends "id"
	? KeyOf<S> | IdOf<S>
	: K extends keyof DescriptorInput<S, "create">
		? DescriptorInput<S, "create">[K]
		: never;
export type ValuesRow<S, F extends readonly string[]> = S extends HasDescriptor
	? { -readonly [I in keyof F]: InsertCell<S, F[I]> }
	: unknown[];

export function checkDerived(table: unknown, fields: readonly string[]): void {
	const names = keyNames(table);
	for (const name of names) {
		if (
			fields.some((field) => field === name || field.startsWith(`${name}.`))
		) {
			throw new OrmError(`Cannot write derived key field "${name}"`);
		}
	}
}

/** The adapter consumes decoded inputs. Run the matching encoder once per operation. */
const encoders = new WeakMap<
	Schema.Top,
	(input: unknown, op: Operation) => unknown
>();
export function inputFor(
	tables: Readonly<Record<string, unknown>>,
	subject: string | readonly string[],
	operation: Operation,
	data: unknown,
): unknown {
	return typeof subject === "string"
		? encodeInput(tables[subject], operation, data)
		: data;
}

function encodeInput(
	table: unknown,
	operation: Operation,
	data: unknown,
): unknown {
	const descriptor = descriptorOf(table);
	if (!descriptor) return data;
	const codec = descriptor[operation];
	if (!codec) throw new OrmError(`The descriptor has no ${operation} schema`);
	let encode = encoders.get(codec);
	if (!encode) {
		const parse = SchemaParser.encodeUnknownExit(
			Schema.make<Schema.Codec<unknown, unknown>>(codec.ast),
			{ onExcessProperty: "error" },
		);
		encode = (input, op) => {
			const result = parse(input);
			if (Exit.isFailure(result))
				throw new OrmError(`Invalid generated ${op} input`);
			return result.value;
		};
		encoders.set(codec, encode);
	}
	return encode(data, operation);
}

export function insertData(
	table: { readonly tb: string },
	data: unknown,
): unknown {
	if (!hasDescriptor(table)) return data;
	const one = (row: unknown) => {
		if (!row || typeof row !== "object")
			throw new OrmError(`Expected a row for "${table.tb}"`);
		checkDerived(table, Object.keys(row));
		if (!("id" in row)) return encodeInput(table, "create", row);
		const { id, ...content } = row;
		const encoded = encodeInput(table, "create", content);
		if (!encoded || typeof encoded !== "object")
			throw new OrmError("Expected an encoded record");
		return { ...encoded, id: recordFor(table, id) };
	};
	return Array.isArray(data) ? data.map(one) : one(data);
}

function changedPaths(patch: JsonPatchOp): string[] {
	if (patch.op === "test") return [];
	const paths = patch.op === "move" ? [patch.from, patch.path] : [patch.path];
	return paths.map((path) => {
		const [key] = path.replace(/^\//, "").split("/");
		if (!key)
			throw new OrmError(
				"A root patch cannot replace a record with derived key fields",
			);
		return key.replaceAll("~1", "/").replaceAll("~0", "~");
	});
}

function writtenNames(state: ModificationState): string[] {
	const keys = [
		state._set,
		state._merge,
		state._replace,
		state._content,
	].flatMap((value) =>
		value && typeof value === "object" ? Object.keys(value) : [],
	);
	return keys.concat(
		state._unset ?? [],
		state._patch?.flatMap(changedPaths) ?? [],
	);
}

/** Derived id components are read-only, including on a dynamically constructed update. */
export function checkWrite(
	tables: Readonly<Record<string, unknown>>,
	subject: string | readonly string[],
	state: ModificationState,
	operation: "create" | "merge" = "merge",
): void {
	for (const name of typeof subject === "string" ? [subject] : subject) {
		const table = tables[name];
		if (!hasDescriptor(table)) continue;
		const fields = writtenNames(state);
		const presence = descriptorOf(table)?.presence;
		for (const field of fields) {
			const name =
				presence && Object.hasOwn(presence, field)
					? field
					: field.split(".")[0];
			if (name && presence?.[name]?.[operation] === "excluded")
				throw new OrmError(
					`Field "${name}" cannot be modified by this operation`,
				);
		}
		checkDerived(table, fields);
	}
}
