/**
 * The edge of the Promise API: where an operation of the core (`./core.ts`)
 * becomes the Promise that `await query` settles.
 *
 * On a client or a session it runs with their `runEffect`, on that client's
 * own connection or that session: the SDK bounds it by the call's signal,
 * which interrupts it, and rejects with the instance it failed with. A
 * transaction's handle runs no Effect, so there the core sends through the
 * handle's own calls, and the operation runs on the default runtime, its
 * signal interrupting it as well. Either way the Promise rejects as alpha.1's
 * did: with what a build or a decode threw, a {@link DuplicateSurrealError}
 * for a duplicated `surrealdb` install, and a `TimeoutError` when the limit
 * `requestTimeout()` gave ran out.
 *
 * @module
 */
import { Cause, Effect, Exit, Option } from "effect";
import type { Surreal } from "surrealdb";
import type { CallOptions } from "surrealdb/promise";
import { type AnyStatement, onSurreal, type Port, unwrapped } from "./core.ts";
import {
	callOptions,
	duplicateInstall,
	type RequestOptions,
	type SurrealHandle,
	sessionOf,
	timedOut,
} from "./request.ts";

/** A client or a session of `surrealdb/promise`: it runs an Effect on its own connection. */
interface RunsEffects {
	readonly runEffect: <A, E>(
		program: Effect.Effect<A, E, Surreal>,
		options?: CallOptions,
	) => PromiseLike<A>;
}

const runsEffects = (handle: object): handle is RunsEffects =>
	"runEffect" in handle && typeof handle.runEffect === "function";

/** A call of a Promise handle, as an Effect that fails with what it rejected with. */
const fromPromise = <A>(
	call: () => PromiseLike<A>,
): Effect.Effect<A, unknown> =>
	Effect.tryPromise({ try: () => Promise.resolve(call()), catch: (e) => e });

/**
 * The port of a handle that runs no Effect, such as a transaction's: each
 * call goes through the handle, with the call's signal and request timeout.
 */
const promisePort = (
	handle: SurrealHandle,
	call: CallOptions,
): Port<unknown, never> => ({
	query: (text, bindings) =>
		fromPromise(() =>
			handle.query(text, {
				...(bindings === undefined ? {} : { bindings }),
				...call,
			}),
		),
	batch: (query) =>
		Effect.flatMap(
			Effect.try({
				try: () => sessionOf(handle, "batch()"),
				catch: (e) => e,
			}),
			(session) => fromPromise(() => session.transaction([query], call)),
		),
	run: (name, args) => fromPromise(() => handle.run(name, args, call)),
	api: (path, request) =>
		fromPromise(() => handle.api().invoke(path, { ...call, ...request })),
	execute: <A>(statement: AnyStatement<A>, args: readonly unknown[]) =>
		fromPromise(
			// The handle's `execute` types its answer from the statement's own
			// hooks, which a port names only as `A`.
			() =>
				handle.execute(
					statement as never,
					args as never,
					call,
				) as PromiseLike<A>,
		),
});

/** The reason a Promise rejects with, read from how the operation ended. */
const rejection = (
	cause: Cause.Cause<unknown>,
	signal: AbortSignal | undefined,
): unknown => {
	const failure = Cause.findErrorOption(cause);
	if (Option.isSome(failure)) return failure.value;
	if (signal?.aborted === true) return signal.reason;
	for (const reason of cause.reasons) {
		if (Cause.isDieReason(reason)) return reason.defect;
	}
	return new DOMException("The call was interrupted.", "AbortError");
};

/** What the Promise API rejects with for `error`, as alpha.1 did. */
const facadeFailure = (error: unknown, call: CallOptions): unknown => {
	const failure = unwrapped(error);
	return timedOut(call, duplicateInstall(failure) ?? failure);
};

/**
 * Run `operation`, an operation of the core, on `handle` as `request` asks:
 * the Promise API's one edge.
 */
export function runFacade<A>(
	handle: SurrealHandle,
	request: RequestOptions,
	operation: (port: Port<unknown, never>) => Effect.Effect<A, unknown>,
): Promise<A> {
	const call = callOptions(request);
	const fail = (error: unknown): never => {
		throw facadeFailure(error, call);
	};
	if (runsEffects(handle)) {
		const { signal } = call;
		return Promise.resolve(
			handle.runEffect(
				onSurreal(operation),
				signal === undefined ? undefined : { signal },
			),
		).then(undefined, fail);
	}
	const { signal } = call;
	return Effect.runPromiseExit(
		operation(promisePort(handle, call)),
		signal === undefined ? undefined : { signal },
	).then((exit) =>
		Exit.isSuccess(exit) ? exit.value : fail(rejection(exit.cause, signal)),
	);
}
