import { Effect, Schema, Layer, SchemaAST } from 'effect';
import { TableDescriptor, EdgeDescriptor, StoreDescriptor } from 'effect-surrealkit';
import { SurrealClient, StatementScopeError, StatementUnsupported } from 'effect-surrealkit/client';
export { SurrealClient } from 'effect-surrealkit/client';
import { RecordId, DateTime, Duration, Uuid, Decimal, Surreal, TransactionFailure } from 'surrealdb';
import { i as AnyType, j as AbstractType, k as OptionType, N as NullType, R as RecordType, l as StringType, m as NumberType, n as BoolType, o as BigIntType, D as DurationType, U as UuidType, p as DecimalType, q as BytesType, r as ArrayType, s as ObjectTypeInner, t as ObjectType, u as UnionType, v as DescriptorCodecs, C as Computed, H as HasDefault, w as DescriptorKey, E as ExternalSchema, x as EdgeSchema, y as TableSchema, d as TransactionOpener } from '../classes-ianP5QQa.cjs';
import * as effect_Cause from 'effect/Cause';
import * as effect_Types from 'effect/Types';
import { DocumentError } from 'effect-surrealkit/emitter';
import 'surrealdb/promise';

interface HandoffIssue {
    readonly pointer: string;
    readonly reason: string;
    readonly span?: {
        readonly start: number;
        readonly end: number;
    };
}
declare const SchemaHandoffError_base: new <A extends Record<string, any> = {}>(args: effect_Types.VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P]; }>) => effect_Cause.YieldableError & {
    readonly _tag: "SchemaHandoffError";
} & Readonly<A>;
declare class SchemaHandoffError extends SchemaHandoffError_base<{
    readonly issues: readonly HandoffIssue[];
    readonly message: string;
}> {
}
/** Validate the complete document and return a standalone ORM schema module.
 * No SQL, inferred expression or user-supplied source fragments are copied. */
declare const handoffSchema: (input: unknown, source?: string) => Effect.Effect<string, DocumentError | SchemaHandoffError>;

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

/**
 * `B`, a surqlize type, holding the values of `T`: the type a generated
 * schema decodes to, brands and literal unions included. `B` gives the
 * operators and functions of the field; `T` is what a row holds and what a
 * write takes.
 */
type Holding<B extends AbstractType, T> = B & {
    readonly infer: T;
    readonly accept: T;
};
type IsUnion<T, U = T> = T extends unknown ? [U] extends [T] ? false : true : never;
/** A plain object of a generated row: not a value class of the SDK. */
type PlainObject<T> = T extends RecordId | DateTime | Duration | Uuid | Decimal | Uint8Array | ReadonlySet<unknown> | ReadonlyMap<unknown, unknown> | readonly unknown[] | Date ? false : T extends object ? true : false;
/** The surqlize type of a value that is neither NONE nor NULL. */
type Defined<T> = [T] extends [RecordId<infer Tb>] ? Holding<RecordType<Tb>, T> : [T] extends [string] ? Holding<StringType, T> : [T] extends [number] ? Holding<NumberType, T> : [T] extends [boolean] ? Holding<BoolType, T> : [T] extends [bigint] ? Holding<BigIntType, T> : [T] extends [DateTime] ? Holding<AnyType, T> : [T] extends [Duration] ? Holding<DurationType, T> : [T] extends [Uuid] ? Holding<UuidType, T> : [T] extends [Decimal] ? Holding<DecimalType, T> : [T] extends [Uint8Array] ? Holding<BytesType, T> : [T] extends [ReadonlyArray<infer E>] ? FieldOf<E> extends infer X extends AbstractType ? Holding<ArrayType<X>, T> : never : IsUnion<T> extends true ? Holding<AnyType, T> : PlainObject<T> extends true ? ObjectFields<T> extends infer O extends ObjectTypeInner ? Holding<ObjectType<O>, T> : never : Holding<AnyType, T>;
type ObjectFields<T> = {
    -readonly [K in keyof T]-?: FieldOf<T[K]>;
};
/**
 * The surqlize field type of a value a generated schema decodes to. It mirrors
 * {@link fieldOf}, which builds the same type from the schema at runtime.
 */
type FieldOf<T> = [T] extends [never] ? AnyType : unknown extends T ? AnyType : undefined extends T ? FieldOf<Exclude<T, undefined>> extends infer X extends AbstractType ? OptionType<X> : never : null extends T ? [Exclude<T, null>] extends [never] ? NullType : Defined<Exclude<T, null>> extends infer X extends AbstractType ? Holding<UnionType<[NullType, X]>, T> : never : Defined<T>;
type Presences<D extends TableDescriptor> = D["presence"];
/** A field the database fills on create: required on select, optional on create. */
type DefaultedOnCreate<D extends TableDescriptor, K> = K extends keyof Presences<D> ? Presences<D>[K]["select"] extends "required" ? Presences<D>[K]["create"] extends "optional" | "removable" ? true : false : false : false;
/** A field no write sets: excluded from create, merge and content. */
type ReadOnly<D extends TableDescriptor, K> = K extends keyof Presences<D> ? K extends "id" | "in" | "out" ? false : Presences<D>[K]["create"] extends "excluded" ? Presences<D>[K]["merge"] extends "excluded" ? true : false : false : false;
type Visibility = DescriptorCodecs["visibility"];
type ReadSchema<D extends TableDescriptor, V extends Visibility> = NonNullable<D[V]>;
type Row<D extends TableDescriptor, V extends Visibility> = ReadSchema<D, V>["Type"];
type Field<D extends TableDescriptor, Value, K> = FieldOf<Value> extends infer X extends AbstractType ? ReadOnly<D, K> extends true ? Computed<X> : DefaultedOnCreate<D, K> extends true ? X & HasDefault : X : never;
/** A schemaless row has a string index, but the descriptor still lists its declared fields. */
type FieldName<D extends TableDescriptor, V extends Visibility> = (string extends keyof Row<D, V> ? keyof D["presence"] : string) & keyof Row<D, V> & string;
type FieldsOf<D extends TableDescriptor, V extends Visibility = "select"> = {
    readonly [K in FieldName<D, V>]-?: Field<D, Row<D, V>[K], K> & (K extends "id" ? KeyField<D, V> : unknown);
};
type EncodedKey<D extends TableDescriptor> = D["id"] extends {
    readonly "~type.parameters": readonly [infer Key extends Schema.Top];
} ? Key["Encoded"] : never;
type NamedParts<Names extends readonly string[], Values> = {
    readonly [I in Extract<keyof Names, `${number}`> as Names[I] & string]: I extends keyof Values ? Values[I] : Values extends readonly (infer Elem)[] ? Elem : never;
};
type NamedKey<D extends TableDescriptor> = D extends {
    readonly idParts: infer N extends readonly string[];
} ? NamedParts<N, Extract<EncodedKey<D>, readonly unknown[]>> : never;
/** Positional or named input accepted by the generated table's key codec. */
type KeyInput<D extends TableDescriptor> = EncodedKey<D> | NamedKey<D>;
type KeyField<D extends TableDescriptor, V extends Visibility> = DescriptorKey<EncodedKey<D>, NamedKey<D>, D extends {
    readonly idParts: infer N extends readonly string[];
} ? N : readonly [], D & {
    readonly read: ReadSchema<D, V>;
    readonly visibility: V;
}>;
type EdgeTables<S extends readonly Schema.Top[]> = S[number]["Type"] extends RecordId<infer Tb> ? Tb : string;
/** The surqlize table of a generated table descriptor. */
type TableOf<D extends TableDescriptor, V extends Visibility = "select"> = ExternalSchema & (D extends {
    readonly type: "relation";
    readonly edge: infer E extends EdgeDescriptor;
} ? EdgeSchema<EdgeTables<E["in"]>, D["name"], EdgeTables<E["out"]>, FieldsOf<D, V>> : TableSchema<D["name"], FieldsOf<D, V>, unknown>);
/** The surqlize tables of a generated store, by name: a schema map for `orm()`. */
type TablesOf<S extends StoreDescriptor, V extends Visibility = "select"> = {
    -readonly [K in keyof S["tables"]]: TableOf<S["tables"][K], V>;
};
/**
 * The surqlize type of a generated schema's AST. It mirrors {@link FieldOf}:
 * a record id is a `record<…>`, so links resolve to their table for
 * traversals and `withFetch()`; a struct is an object of its fields; an array
 * an array; a value that may be NONE an `option`; and each leaf takes the
 * generated schema as its own.
 */
declare function fieldOf(ast: SchemaAST.AST): AbstractType;
type ReadOptions<V extends Visibility> = {
    readonly visibility: V;
    /** The connected server's version, as returned by the SDK. */
    readonly serverVersion: string;
};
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
declare function fromTable<const D extends TableDescriptor>(descriptor: D): TableOf<D>;
declare function fromTable<const D extends TableDescriptor, const V extends Visibility>(descriptor: D, options: ReadOptions<V>): TableOf<D, V>;
/**
 * The surqlize tables of a generated store, by name, for `orm()`.
 *
 * @example
 * ```ts
 * import { store } from "./generated/index.js";
 * const db = orm(fromStore(store));
 * ```
 */
declare function fromStore<const S extends StoreDescriptor>(store: S): TablesOf<S>;
declare function fromStore<const S extends StoreDescriptor, const V extends Visibility>(store: S, options: ReadOptions<V>): TablesOf<S, V>;
/**
 * effect-surrealkit's client over the `Surreal` service: its
 * `SurrealClient`, from the SDK's `Surreal`. surqlize's Effect ORM needs
 * `Surreal` itself, so this is the one layer the two need beside the SDK's.
 */
declare const clientLayer: Layer.Layer<SurrealClient, never, Surreal>;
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
declare const layer: <A, E, R>(surreal: Layer.Layer<A | Surreal, E, R>) => Layer.Layer<A | Surreal | SurrealClient, E, R>;
/** Use with db.transactionWith(kitTransaction, body). The explicit signature preserves
 * Kit's scope and capability failures when TypeScript infers the error of the generic opener.
 */
declare const kitTransaction: TransactionOpener<TransactionFailure | StatementScopeError | StatementUnsupported>;

export { EdgeSchema, type FieldOf, type FieldsOf, type HandoffIssue, type Holding, type KeyInput, SchemaHandoffError, type TableOf, TableSchema, type TablesOf, clientLayer, fieldOf, fromStore, fromTable, handoffSchema, kitTransaction, layer };
