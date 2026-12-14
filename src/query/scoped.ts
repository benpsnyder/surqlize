import { Effect, Exit } from "effect";
import type {
	Bindings,
	Capability,
	Classifier,
	Execute,
	ExecuteFailure,
	Statement,
	Surreal,
	Transaction,
	TransactionOptions,
	ValueOf,
} from "surrealdb";
import { isTransactionHandle } from "surrealdb";
import { OrmError } from "../error";
import {
	commitModelTransactionLifecycle,
	createModelTransactionLifecycle,
	hasModel,
	invalidateModelTransactionLifecycle,
	type ModelRuntimeContext,
	type ModelTransactionLifecycle,
	registerModelContext,
	registerTransactionModel,
} from "../schema/model";
import { __ctx, __type } from "../utils/workable";
import {
	type AnyQuery,
	build,
	type OrmFailure,
	type TransactionRegion,
} from "./core";
import type { PlainWork } from "./request";
import { modelOwner, type QueryStatement } from "./statement";

type Builders = ModelTransactionLifecycle["parent"];
const views = new WeakMap<object, { parent: Builders; view: Builders }>();
export function queryOn<Q extends AnyQuery>(query: Q, handle: object): Q {
	const attempt = views.get(handle);
	if (!attempt) {
		if (isTransactionHandle(handle) && hasModel(query[__type]))
			throw new OrmError(
				"A model query requires the ORM to observe the transaction outcome",
			);
		return query;
	}
	const { view, parent } = attempt;
	if (query[__ctx].orm !== parent && query[__ctx].orm !== view)
		throw new OrmError("The query belongs to another ORM or transaction");
	const copy = query.clone();
	copy[__ctx] = { ...query[__ctx], orm: view };
	return copy;
}

export function modelAttempts<A, E, R>(
	parent: Builders,
	open: (start: (handle: object) => Builders) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
	return Effect.suspend(() => {
		let current: ModelTransactionLifecycle | undefined;
		const start = (handle: object) => {
			if (current) invalidateModelTransactionLifecycle(current);
			const models = createModelTransactionLifecycle(parent);
			current = models;
			const view = Object.assign(parent.validated(parent.validation), {
				[registerModelContext]: (context: ModelRuntimeContext) =>
					registerTransactionModel(models, context),
			});
			views.set(handle, { parent, view });
			return view;
		};
		return open(start).pipe(
			Effect.onExit((exit) =>
				Effect.sync(() => {
					if (!current) return;
					if (Exit.isSuccess(exit)) commitModelTransactionLifecycle(current);
					else invalidateModelTransactionLifecycle(current);
				}),
			),
		);
	});
}

interface ScopedExecute<in out Region> extends Execute<Transaction<Region>> {}
interface Executor<in out Region> {
	readonly execute: ScopedExecute<Region>;
}
type ScopeBody<A, E, R> = <Region extends TransactionRegion>(
	tx: Executor<Region>,
) => Effect.Effect<A, E, R | Transaction<Region>>;
type Requirements<R> =
	| Exclude<R, Transaction<TransactionRegion>>
	| Surreal
	| Capability.Transactions;
/** An interactive transaction opener, such as Kit's withScopedTransaction. */
export type TransactionOpener<F> = <A, E, R>(
	body: ScopeBody<A, E, R>,
	options?: TransactionOptions,
) => Effect.Effect<A, E | F, Requirements<R>>;
type QueryError =
	| ExecuteFailure<
			ReturnType<QueryStatement<unknown>["bind"]>,
			ReturnType<QueryStatement<unknown>["decode"]>,
			QueryStatement<unknown>["classify"]
	  >
	| OrmFailure;
export interface ScopedQueries<in out Region> extends Executor<Region> {
	readonly run: <Q extends AnyQuery>(
		query: Q,
	) => Effect.Effect<Q["type"], QueryError, Transaction<Region>>;
}
export interface PromiseScopedQueries {
	readonly execute: <
		Args extends readonly unknown[],
		B extends PlainWork<Bindings>,
		O extends PlainWork<unknown>,
		F extends Classifier,
	>(
		statement: Statement<Args, B, O, F>,
		...args: NoInfer<Args>
	) => Promise<ValueOf<O>>;
	readonly run: <Q extends AnyQuery>(query: Q) => Promise<Q["type"]>;
}
export type ScopedBody<A, E, R> = <Region extends TransactionRegion>(
	tx: ScopedQueries<Region>,
) => Effect.Effect<A, E, R | Transaction<Region>>;
export function scopedTransaction<A, E, R, F>(
	parent: Builders,
	open: TransactionOpener<F>,
	body: ScopedBody<A, E, R>,
	options?: TransactionOptions,
): Effect.Effect<A, E | F, Requirements<R>> {
	return modelAttempts(parent, (start) =>
		open<A, E, R>((tx) => {
			const view = start(tx);
			// A provisional model must not send its helpers on the parent's session.
			Object.defineProperty(view, "surreal", {
				get() {
					throw new OrmError(
						"Run a provisional model's query through the current transaction",
					);
				},
			});
			return body({
				execute: tx.execute,
				run: <Q extends AnyQuery>(query: Q) =>
					Effect.flatMap(
						build(() => queryOn(query, tx).statement()),
						(stmt) =>
							tx.execute(stmt).pipe(Effect.provideService(modelOwner, view)),
					),
			});
		}, options),
	);
}
