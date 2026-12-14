/**
 * `surqlize/surrealkit`: surqlize over a module that effect-surrealkit
 * generated from a SurrealKit schema.
 *
 * SurrealKit owns the schema: its `.surql` files are applied to the database
 * and read back as a schema document, from which effect-surrealkit emits a
 * module of table descriptors. This entry turns those descriptors into
 * surqlize tables, typed from the module, so no field is written twice. The
 * ORM's builders, relations, `withFetch()` and computed fields work on them as
 * on tables written with `table()`.
 *
 * Both libraries run on the SDK's `Surreal` service, so one layer serves the
 * two: {@link layer} adds effect-surrealkit's client to the layer that
 * provides `Surreal`. In `db.transaction(body)`, a statement of
 * effect-surrealkit runs on the same transaction as surqlize's queries with
 * `tx.execute(statement, input)`: the two commit together, or neither does.
 */
import { Layer, Schema, type SchemaAST } from "effect";
import type {
	EdgeDescriptor,
	FieldPermissions,
	StoreDescriptor,
	TableDescriptor,
} from "effect-surrealkit";
import { NoneAsAbsent } from "effect-surrealkit";
import {
	layerSurreal,
	type StatementScopeError,
	type StatementUnsupported,
	type SurrealClient,
	withScopedTransaction,
} from "effect-surrealkit/client";
import type {
	DateTime,
	Decimal,
	Duration,
	RecordId,
	Surreal,
	TransactionFailure,
	Uuid,
} from "surrealdb";
import { OrmError } from "../error";
import type { TransactionOpener } from "../query/scoped";
import { type ExternalSchema, external } from "../schema/ddl/ownership";
import {
	type DescriptorCodecs,
	type DescriptorKey,
	descriptorKey,
} from "../schema/descriptor-key";
import { EdgeSchema, edge } from "../schema/edge";
import { type Computed, TableSchema, table } from "../schema/table";
import {
	type AbstractType,
	type AnyType,
	type ArrayType,
	type BigIntType,
	type BoolType,
	type BytesType,
	type DecimalType,
	type DurationType,
	type HasDefault,
	type NullType,
	type NumberType,
	type ObjectType,
	type ObjectTypeInner,
	type OptionType,
	type RecordType,
	type StringType,
	t,
	type UnionType,
	type UuidType,
} from "../types";
import { verifiedServer } from "../utils/server-version";

// Declaration emit needs public names for inferred fromTable() results.
export { EdgeSchema, TableSchema };
export { SurrealClient } from "effect-surrealkit/client";

// ---------------------------------------------------------------------------
// Types: a generated value type as a surqlize field type
// ---------------------------------------------------------------------------

/**
 * `B`, a surqlize type, holding the values of `T`: the type a generated
 * schema decodes to, brands and literal unions included. `B` gives the
 * operators and functions of the field; `T` is what a row holds and what a
 * write takes.
 */
export type Holding<B extends AbstractType, T> = B & {
	readonly infer: T;
	readonly accept: T;
};

type IsUnion<T, U = T> = T extends unknown
	? [U] extends [T]
		? false
		: true
	: never;

/** A plain object of a generated row: not a value class of the SDK. */
type PlainObject<T> = T extends
	| RecordId
	| DateTime
	| Duration
	| Uuid
	| Decimal
	| Uint8Array
	| ReadonlySet<unknown>
	| ReadonlyMap<unknown, unknown>
	| readonly unknown[]
	| Date
	? false
	: T extends object
		? true
		: false;

/** The surqlize type of a value that is neither NONE nor NULL. */
type Defined<T> = [T] extends [RecordId<infer Tb>]
	? Holding<RecordType<Tb>, T>
	: [T] extends [string]
		? Holding<StringType, T>
		: [T] extends [number]
			? Holding<NumberType, T>
			: [T] extends [boolean]
				? Holding<BoolType, T>
				: [T] extends [bigint]
					? Holding<BigIntType, T>
					: [T] extends [DateTime]
						? // surqlize's `date` holds a `Date`; a generated datetime is the SDK's `DateTime`.
							Holding<AnyType, T>
						: [T] extends [Duration]
							? Holding<DurationType, T>
							: [T] extends [Uuid]
								? Holding<UuidType, T>
								: [T] extends [Decimal]
									? Holding<DecimalType, T>
									: [T] extends [Uint8Array]
										? Holding<BytesType, T>
										: [T] extends [ReadonlyArray<infer E>]
											? FieldOf<E> extends infer X extends AbstractType
												? Holding<ArrayType<X>, T>
												: never
											: IsUnion<T> extends true
												? Holding<AnyType, T>
												: PlainObject<T> extends true
													? ObjectFields<T> extends infer O extends
															ObjectTypeInner
														? Holding<ObjectType<O>, T>
														: never
													: Holding<AnyType, T>;

type ObjectFields<T> = { -readonly [K in keyof T]-?: FieldOf<T[K]> };

/**
 * The surqlize field type of a value a generated schema decodes to. It mirrors
 * {@link fieldOf}, which builds the same type from the schema at runtime.
 */
export type FieldOf<T> = [T] extends [never]
	? AnyType
	: unknown extends T
		? AnyType
		: undefined extends T
			? FieldOf<Exclude<T, undefined>> extends infer X extends AbstractType
				? OptionType<X>
				: never
			: null extends T
				? [Exclude<T, null>] extends [never]
					? NullType
					: Defined<Exclude<T, null>> extends infer X extends AbstractType
						? Holding<UnionType<[NullType, X]>, T>
						: never
				: Defined<T>;

type Presences<D extends TableDescriptor> = D["presence"];

/** A field the database fills on create: required on select, optional on create. */
type DefaultedOnCreate<
	D extends TableDescriptor,
	K,
> = K extends keyof Presences<D>
	? Presences<D>[K]["select"] extends "required"
		? Presences<D>[K]["create"] extends "optional" | "removable"
			? true
			: false
		: false
	: false;

/** A field no write sets: excluded from create, merge and content. */
type ReadOnly<D extends TableDescriptor, K> = K extends keyof Presences<D>
	? K extends "id" | "in" | "out"
		? false
		: Presences<D>[K]["create"] extends "excluded"
			? Presences<D>[K]["merge"] extends "excluded"
				? true
				: false
			: false
	: false;

type Visibility = DescriptorCodecs["visibility"];
type ReadSchema<D extends TableDescriptor, V extends Visibility> = NonNullable<
	D[V]
>;
type Row<D extends TableDescriptor, V extends Visibility> = ReadSchema<
	D,
	V
>["Type"];

type Field<D extends TableDescriptor, Value, K> =
	FieldOf<Value> extends infer X extends AbstractType
		? ReadOnly<D, K> extends true
			? Computed<X>
			: DefaultedOnCreate<D, K> extends true
				? X & HasDefault
				: X
		: never;

/** A schemaless row has a string index, but the descriptor still lists its declared fields. */
type FieldName<
	D extends TableDescriptor,
	V extends Visibility,
> = (string extends keyof Row<D, V> ? keyof D["presence"] : string) &
	keyof Row<D, V> &
	string;

export type FieldsOf<
	D extends TableDescriptor,
	V extends Visibility = "select",
> = {
	readonly [K in FieldName<D, V>]-?: Field<D, Row<D, V>[K], K> &
		(K extends "id" ? KeyField<D, V> : unknown);
};

// The id declaration carries its storage codec. Only the consumer tests import
// the full statement module to check these inputs against Kit's public types.
type EncodedKey<D extends TableDescriptor> = D["id"] extends {
	readonly "~type.parameters": readonly [infer Key extends Schema.Top];
}
	? Key["Encoded"]
	: never;

type NamedParts<Names extends readonly string[], Values> = {
	readonly [I in Extract<keyof Names, `${number}`> as Names[I] &
		string]: I extends keyof Values
		? Values[I]
		: Values extends readonly (infer Elem)[]
			? Elem
			: never;
};

type NamedKey<D extends TableDescriptor> = D extends {
	readonly idParts: infer N extends readonly string[];
}
	? NamedParts<N, Extract<EncodedKey<D>, readonly unknown[]>>
	: never;

/** Positional or named input accepted by the generated table's key codec. */
export type KeyInput<D extends TableDescriptor> = EncodedKey<D> | NamedKey<D>;

type KeyField<D extends TableDescriptor, V extends Visibility> = DescriptorKey<
	EncodedKey<D>,
	NamedKey<D>,
	D extends { readonly idParts: infer N extends readonly string[] }
		? N
		: readonly [],
	D & { readonly read: ReadSchema<D, V>; readonly visibility: V }
>;

type EdgeTables<S extends readonly Schema.Top[]> =
	S[number]["Type"] extends RecordId<infer Tb> ? Tb : string;

/** The surqlize table of a generated table descriptor. */
export type TableOf<
	D extends TableDescriptor,
	V extends Visibility = "select",
> = ExternalSchema &
	(D extends {
		readonly type: "relation";
		readonly edge: infer E extends EdgeDescriptor;
	}
		? EdgeSchema<
				EdgeTables<E["in"]>,
				D["name"],
				EdgeTables<E["out"]>,
				FieldsOf<D, V>
			>
		: TableSchema<D["name"], FieldsOf<D, V>, unknown>);

/** The surqlize tables of a generated store, by name: a schema map for `orm()`. */
export type TablesOf<
	S extends StoreDescriptor,
	V extends Visibility = "select",
> = {
	-readonly [K in keyof S["tables"]]: TableOf<S["tables"][K], V>;
};

// ---------------------------------------------------------------------------
// Runtime: the same types, built from the schemas
// ---------------------------------------------------------------------------

/** The representation effect-surrealkit gives each of its leaf schemas. */
type Representation = {
	readonly id?: string;
	readonly payload?: { readonly table?: string } | null;
};

const PREFIX = "effect-surrealkit/";

function representationOf(ast: SchemaAST.AST): Representation | undefined {
	const found = ast.annotations?.representation as Representation | undefined;
	return typeof found?.id === "string" && found.id.startsWith(PREFIX)
		? found
		: undefined;
}

/**
 * A leaf: a surqlize type whose values are decoded and checked by the
 * generated schema, so a field keeps its checks (a length, a range) and
 * decodes to what the module says.
 */
function holding<B extends AbstractType>(base: B, ast: SchemaAST.AST): B {
	const schema = Schema.make<Schema.Top>(ast);
	(base as { buildSchema: () => Schema.Top }).buildSchema = () => schema;
	return base;
}

/** The tables of a union of record ids, or `undefined` when it is not one. */
function recordTables(types: readonly SchemaAST.AST[]) {
	const tables: string[] = [];
	for (const member of types) {
		const found = representationOf(member);
		const table = found?.payload?.table;
		if (found?.id !== `${PREFIX}RecordIdFor` || table === undefined)
			return undefined;
		tables.push(table);
	}
	return tables;
}

function leafOf(ast: SchemaAST.AST): AbstractType | undefined {
	const found = representationOf(ast);
	if (found === undefined) return undefined;
	switch (found.id?.slice(PREFIX.length)) {
		case "RecordIdFor":
			return found.payload?.table === undefined
				? t.record()
				: t.record(found.payload.table);
		case "RecordIdAny":
			return t.record();
		case "String":
			return t.string();
		case "Int":
			return t.int();
		case "Float":
			return t.float();
		case "SurrealNumber":
			return t.number();
		case "Int64":
			return t.bigint();
		case "DateTime":
			// The SDK's `DateTime`, which surqlize's `date` (a `Date`) is not.
			return t.any();
		case "Duration":
			return t.duration();
		case "Uuid":
			return t.uuid();
		case "Decimal":
			return t.decimal();
		case "Bytes":
			return t.bytes();
		default:
			return t.any();
	}
}

/**
 * The surqlize type of a generated schema's AST. It mirrors {@link FieldOf}:
 * a record id is a `record<…>`, so links resolve to their table for
 * traversals and `withFetch()`; a struct is an object of its fields; an array
 * an array; a value that may be NONE an `option`; and each leaf takes the
 * generated schema as its own.
 */
export function fieldOf(ast: SchemaAST.AST): AbstractType {
	const leaf = leafOf(ast);
	if (leaf !== undefined) return holding(leaf, ast);
	switch (ast._tag) {
		case "String":
		case "TemplateLiteral":
			return holding(t.string(), ast);
		case "Number":
			return holding(t.number(), ast);
		case "Boolean":
			return holding(t.bool(), ast);
		case "BigInt":
			return holding(t.bigint(), ast);
		case "Null":
			return t.null();
		case "Literal":
			return holding(literalBase(typeof ast.literal), ast);
		case "Objects": {
			const fields: Record<string, AbstractType> = {};
			for (const property of ast.propertySignatures) {
				const type = fieldOf(property.type);
				fields[String(property.name)] = property.type.context?.isOptional
					? optional(type)
					: type;
			}
			return holding(t.object(fields), ast);
		}
		case "Arrays":
			return ast.elements.length === 0 && ast.rest.length === 1
				? holding(t.array(fieldOf(ast.rest[0] as SchemaAST.AST)), ast)
				: holding(t.any(), ast);
		case "Union":
			return unionOf(ast);
		case "Suspend":
			return holding(t.any(), ast);
		default:
			return holding(t.any(), ast);
	}
}

function optional(type: AbstractType): AbstractType {
	return type.name === "option" ? type : t.option(type);
}

function literalBase(kind: string): AbstractType {
	switch (kind) {
		case "string":
			return t.string();
		case "number":
			return t.number();
		case "boolean":
			return t.bool();
		case "bigint":
			return t.bigint();
		default:
			return t.any();
	}
}

function unionOf(ast: SchemaAST.Union): AbstractType {
	const defined = ast.types.filter((member) => member._tag !== "Undefined");
	if (defined.length < ast.types.length) {
		// `T | undefined`: a value that may be NONE.
		if (defined.length === 0) return t.none();
		const inner =
			defined.length === 1
				? fieldOf(defined[0] as SchemaAST.AST)
				: unionOf({ ...ast, types: defined } as SchemaAST.Union);
		return holding(optional(inner), ast);
	}
	const nonNull = ast.types.filter((member) => member._tag !== "Null");
	if (nonNull.length < ast.types.length && nonNull.length > 0) {
		const inner =
			nonNull.length === 1
				? fieldOf(nonNull[0] as SchemaAST.AST)
				: unionOf({ ...ast, types: nonNull } as SchemaAST.Union);
		return holding(t.union([t.null(), inner]), ast);
	}
	const tables = recordTables(ast.types);
	if (tables !== undefined) return holding(t.record(tables), ast);
	const kinds = new Set(
		ast.types.map((member) =>
			member._tag === "Literal" ? typeof member.literal : member._tag,
		),
	);
	if (kinds.size === 1) {
		const [kind] = kinds;
		if (kind === "string" || kind === "number" || kind === "boolean")
			return holding(literalBase(kind), ast);
	}
	return holding(t.any(), ast);
}

type ReadOptions<V extends Visibility> = {
	readonly visibility: V;
	/** The connected server's version, as returned by the SDK. */
	readonly serverVersion: string;
};

function conditionalChildren(field: FieldPermissions): boolean {
	return Object.values(field.fields ?? {}).some(
		(child) => child.select !== true || conditionalChildren(child),
	);
}

/** A visible schema describes optional fields. It cannot enforce a server permission.
 * 3.1.6 is the first supported, tested line for conditional reads inside an object.
 */
function checkVisibleRead(
	descriptor: TableDescriptor,
	visibility: Visibility,
	version?: string,
): void {
	if (visibility !== "visible" && descriptor.visible !== descriptor.select)
		return;
	if (
		!Object.values(descriptor.fieldPermissions ?? {}).some(conditionalChildren)
	)
		return;
	if (!verifiedServer(version, "3.1.6"))
		throw new OrmError(
			"Nested field permissions require a verified server version from 3.1.6. Pass serverVersion from the connected client or select only public fields.",
		);
}

/** The fields of a table descriptor's row, by name, `in` and `out` included. */
function fieldsOf(
	descriptor: TableDescriptor,
	visibility: Visibility,
): Record<string, AbstractType> {
	const read = descriptor[visibility];
	if (!read)
		throw new OrmError(
			`No ${visibility} schema for table "${descriptor.name}"`,
		);
	const ast = read.ast;
	if (ast._tag !== "Objects")
		throw new OrmError(
			`The select schema of table "${descriptor.name}" is not a struct`,
		);
	const fields: Record<string, AbstractType> = {};
	for (const property of ast.propertySignatures) {
		const type = fieldOf(property.type);
		fields[String(property.name)] = property.type.context?.isOptional
			? optional(type)
			: type;
	}
	if (!fields.id)
		throw new OrmError(`Missing record id on table "${descriptor.name}"`);
	Object.assign(fields.id, {
		[descriptorKey]: {
			names: descriptor.idParts ?? [],
			codecs: { ...descriptor, read, visibility },
			accepts: Schema.is(descriptor.id),
			row: holding(t.object(fields), NoneAsAbsent(read).ast),
		},
	});
	return fields;
}

function edgeTables(
	schemas: readonly Schema.Top[],
	relation: string,
): string[] {
	if (
		schemas.some(
			(schema) => representationOf(schema.ast)?.id === `${PREFIX}RecordIdAny`,
		)
	)
		return [];
	const tables = recordTables(schemas.map((schema) => schema.ast));
	if (tables === undefined || tables.length === 0)
		throw new OrmError(
			`The endpoints of relation "${relation}" are not record ids of named tables`,
		);
	return tables;
}

/**
 * The surqlize table of a table descriptor of a generated module: its fields
 * come from the descriptor's `select` schema, so none is written again. A
 * relation table becomes an edge between the tables it relates.
 *
 * @example
 * ```ts
 * import { PersonTable } from "./generated/person.js";
 * const person = fromTable(PersonTable).withFetch("manager");
 * const db = orm(person);
 * ```
 */
export function fromTable<const D extends TableDescriptor>(
	descriptor: D,
): TableOf<D>;
export function fromTable<
	const D extends TableDescriptor,
	const V extends Visibility,
>(descriptor: D, options: ReadOptions<V>): TableOf<D, V>;
export function fromTable(
	descriptor: TableDescriptor,
	options?: ReadOptions<Visibility>,
) {
	const visibility = options?.visibility ?? "select";
	checkVisibleRead(descriptor, visibility, options?.serverVersion);
	const fields = fieldsOf(descriptor, visibility);
	if (descriptor.type === "relation" && descriptor.edge !== undefined) {
		return external(
			edge(
				edgeTables(descriptor.edge.in, descriptor.name),
				descriptor.name,
				edgeTables(descriptor.edge.out, descriptor.name),
				fields,
			),
		);
	}
	return external(table(descriptor.name, fields));
}

/**
 * The surqlize tables of a generated store, by name, for `orm()`.
 *
 * @example
 * ```ts
 * import { store } from "./generated/index.js";
 * const db = orm(fromStore(store));
 * ```
 */
export function fromStore<const S extends StoreDescriptor>(
	store: S,
): TablesOf<S>;
export function fromStore<
	const S extends StoreDescriptor,
	const V extends Visibility,
>(store: S, options: ReadOptions<V>): TablesOf<S, V>;
export function fromStore(
	store: StoreDescriptor,
	options?: ReadOptions<Visibility>,
) {
	return Object.fromEntries(
		Object.entries(store.tables).map(([name, descriptor]) => [
			name,
			options ? fromTable(descriptor, options) : fromTable(descriptor),
		]),
	);
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

/**
 * effect-surrealkit's client over the `Surreal` service: its
 * `SurrealClient`, from the SDK's `Surreal`. surqlize's Effect ORM needs
 * `Surreal` itself, so this is the one layer the two need beside the SDK's.
 */
export const clientLayer: Layer.Layer<SurrealClient, never, Surreal> =
	layerSurreal;

/**
 * One layer for surqlize's Effect ORM and effect-surrealkit's client: the
 * SDK's layer, `surreal`, with effect-surrealkit's `SurrealClient` built over
 * the `Surreal` service it provides. Both libraries then run on the same
 * connection and session.
 *
 * @example
 * ```ts
 * const live = layer(
 *   Surreal.layer({ namespace, database }).pipe(Layer.provideMerge(WebSocketEngine.layer({ url }))),
 * );
 * program.pipe(Effect.provide(live));
 * ```
 */
export const layer = <A, E, R>(
	surreal: Layer.Layer<A | Surreal, E, R>,
): Layer.Layer<A | Surreal | SurrealClient, E, R> =>
	Layer.provideMerge(clientLayer, surreal);

/** Use with db.transactionWith(kitTransaction, body). The explicit signature preserves
 * Kit's scope and capability failures when TypeScript infers the error of the generic opener.
 */
export const kitTransaction: TransactionOpener<
	TransactionFailure | StatementScopeError | StatementUnsupported
> = withScopedTransaction;
export {
	type HandoffIssue,
	handoffSchema,
	SchemaHandoffError,
} from "./handoff";
