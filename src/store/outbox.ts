import { Deferred, Effect, Exit, Stream, SubscriptionRef } from "effect";
import {
	deliveryOf,
	isSurrealError,
	isTransactionConflict,
	SurrealDecodeError,
} from "surrealdb";
import { QueryDecodeError } from "../query/statement";
import { decode, encode } from "./codec";
import { sameId } from "./identity";
import {
	advance,
	checkResolution,
	claim,
	type Envelope,
	fresh,
	issueFor,
	type OutboxIssue,
	type OutboxResolution,
	type OutboxScope,
	type Phase,
	replace,
	restore,
} from "./outbox-recovery";
import type { OutboxStorage } from "./outbox-storage";
import { setNow } from "./state";

export {
	indexedDbStorage,
	memoryStorage,
	type OutboxStorage,
} from "./outbox-storage";

/** One write waiting to be sent. */
export type OutboxOp = {
	table: string;
	/** The id part of the record id, such as `"a1"` in `task:a1`. */
	id: unknown;
	kind: "create" | "update" | "delete";
	/** The fields to write; none for a delete. */
	data?: Record<string, unknown>;
};

/** What {@link Outbox} needs from the store that owns it. */
export type OutboxDeps = {
	storage: OutboxStorage;
	outboxScope: OutboxScope;
	/** A generated merge can remove fields or patch a nested object that CREATE requires. */
	canFold?(table: string): boolean;
	/**
	 * Send a write to the database: the stored record, if there is one. An
	 * Effect, or a Promise that resolves to it.
	 */
	send(op: OutboxOp): Effect.Effect<unknown, unknown> | PromiseLike<unknown>;
	/** Called with the result of a write the database accepted, before it leaves the outbox. */
	acknowledge(op: OutboxOp, row: unknown): void;
	/** Re-validate a raw database readback and bind the resulting model. */
	readback?(op: OutboxOp, row: unknown): unknown;
	/** Whether an error means the write was refused, so that retrying cannot help. */
	isPermanent(error: unknown): boolean;
	/** Whether the connection is up. Without a signal, assumed to be. */
	isOnline(): boolean;
	/** Called once a write has been queued and stored, before it is sent. */
	onWrite?(): void;
	/** The first and the longest wait before sending again after a failed attempt. */
	retry: { minMs: number; maxMs: number };
};

type Waiter = Deferred.Deferred<unknown, unknown>;
type Entry = {
	seq: number;
	row: Envelope;
	payload: string;
	view: OutboxOp;
	waiters: Waiter[];
	saving?: Promise<void>;
	// Only a locally admitted edit can follow another pending write. A
	// committed follower still owns its onWrite callback, but no second save.
	behind?: Entry | "committed";
	busy: boolean;
};

function write(row: Envelope, seq: number, payload = encode(row)): Entry {
	return {
		seq,
		row,
		payload,
		view: decode(encode(row.operation)) as OutboxOp,
		waiters: [],
		busy: false,
	};
}

function mayRetry(error: unknown): boolean {
	const cause =
		error instanceof DOMException && error.name === "TimeoutError"
			? error.cause
			: error;
	return (
		isTransactionConflict(cause) ||
		(isSurrealError(cause) && deliveryOf(cause) === "never-sent")
	);
}

// A notification is outside the storage transaction. Keep an observer
// exception out of the chain that decides which edits became durable.
function notify(listener: () => void) {
	try {
		listener();
	} catch (error) {
		try {
			if (typeof globalThis.reportError === "function")
				globalThis.reportError(error);
			else console.error("Surqlize outbox observer failed");
		} catch {
			// An unavailable host error reporter cannot undo a committed write.
		}
	}
}

const sameRecord = (op: OutboxOp, other: OutboxOp) =>
	op.table === other.table && sameId(op.id, other.id);

// Two stores sharing a memory adapter need the same refresh and ordering
// checks as two tabs. A private queue can still fold unsent edits cheaply.
const owners = new WeakMap<OutboxStorage, { shared: boolean }>();

/** Writes are persisted before dispatch. Uncertain outcomes block the same
 * record until reconciliation, even after a restart. */
export class Outbox {
	#entries: Entry[] = [];
	#counter = 0;
	readonly #state = Effect.runSync(
		SubscriptionRef.make<readonly OutboxOp[]>(Object.freeze([])),
	);
	readonly #listeners = new Set<() => void>();
	readonly #closed = Deferred.makeUnsafe<void>();
	readonly #scope: OutboxScope;
	readonly #owners: { shared: boolean };
	#running: Promise<void> | undefined;
	#folding: Promise<void> | undefined;
	#again = false;
	#generation = 0;
	#disposed = false;
	#loaded = false;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#attempt = 0;
	readonly ready: Promise<void>;

	constructor(private readonly deps: OutboxDeps) {
		if (
			!deps.outboxScope?.key.trim() ||
			typeof deps.outboxScope.current !== "function"
		)
			throw new Error(
				"A stable outboxScope key and current owner are required",
			);
		this.#scope = { ...deps.outboxScope };
		const existing = owners.get(deps.storage);
		this.#owners = existing ?? { shared: deps.storage.withClaim !== undefined };
		if (existing && deps.storage.append && deps.storage.compareAndSwap)
			existing.shared = true;
		owners.set(deps.storage, this.#owners);
		this.ready = this.#load();
	}

	#current(): boolean {
		return this.#scope.current() === this.#scope.key;
	}

	getSnapshot = (): readonly OutboxOp[] =>
		!this.#disposed && this.#current()
			? SubscriptionRef.getUnsafe(this.#state)
			: empty;

	get changes(): Stream.Stream<readonly OutboxOp[]> {
		return SubscriptionRef.changes(this.#state).pipe(
			Stream.map((rows) => (!this.#disposed && this.#current() ? rows : empty)),
			Stream.interruptWhen(Deferred.await(this.#closed)),
		);
	}

	subscribe = (listener: () => void): (() => void) => {
		if (this.#disposed) return () => {};
		const lease = () => listener();
		this.#listeners.add(lease);
		return () => {
			this.#listeners.delete(lease);
		};
	};

	forTable(table: string): OutboxOp[] {
		return this.getSnapshot().filter((op) => op.table === table);
	}

	/** A snapshot for independent readback. The revision is a one-use decision. */
	unresolved = (): readonly OutboxIssue[] =>
		!this.#disposed && this.#current()
			? this.#entries.flatMap((entry) => {
					const issue =
						entry.busy || entry.saving !== undefined
							? undefined
							: issueFor(entry.row);
					return issue ? [issue] : [];
				})
			: [];

	/** Resolve only the observed revision. Applications must establish non-delivery
	 * independently before choosing to send an operation again. */
	resolve = async (
		issue: OutboxIssue,
		result: OutboxResolution,
	): Promise<void> => {
		await this.ready;
		const entry = this.#entries.find(
			(e) => e.row.operationId === issue.operationId,
		);
		if (
			!entry ||
			entry.busy ||
			entry.saving !== undefined ||
			entry.row.revision !== issue.revision ||
			!issueFor(entry.row)
		)
			throw new Error("Stale outbox resolution");
		entry.busy = true;
		try {
			const changed = await claim(
				this.deps.storage,
				entry.row.operationId,
				async () => {
					if (!this.#current() || this.#disposed)
						throw new Error("Outbox scope changed");
					checkResolution(entry.row, result);
					if (result.decision === "not-applied")
						await this.#transition(entry, "retry");
					else if (result.decision === "applied") {
						const decoded = this.deps.readback
							? this.deps.readback(entry.row.operation, result.row)
							: result.row;
						checkResolution(entry.row, { decision: "applied", row: decoded });
						await this.#finish(entry, Exit.succeed(decoded));
					} else
						await this.#finish(
							entry,
							Exit.fail(new Error("Outbox write discarded")),
						);
					return true;
				},
			);
			if (!changed) throw new Error("Outbox operation is still active");
		} finally {
			entry.busy = false;
			this.#changed();
		}
		await this.flush();
	};

	enqueue(op: OutboxOp): Promise<unknown> {
		return Effect.runPromise(this.enqueueEffect(op));
	}

	enqueueEffect(op: OutboxOp): Effect.Effect<unknown, unknown> {
		let copy: OutboxOp;
		try {
			copy = decode(encode(op)) as OutboxOp;
		} catch (error) {
			return Effect.fail(error);
		}
		if (!this.#loaded)
			return Effect.andThen(
				Effect.tryPromise({ try: () => this.ready, catch: (error) => error }),
				() => this.#append(copy),
			);
		return this.#append(copy);
	}

	#append(op: OutboxOp) {
		if (this.#disposed || !this.#current())
			return Effect.fail(new Error("Outbox scope changed"));
		const waiter = Deferred.makeUnsafe<unknown, unknown>();
		const previous = this.#mergeTarget(op);
		const target = this.#owners.shared ? undefined : previous;
		const tail = this.#owners.shared ? previous : undefined;
		const entry = target ?? write(fresh(op, this.#scope.key), ++this.#counter);
		if (target)
			entry.view = { ...entry.view, data: { ...entry.view.data, ...op.data } };
		else this.#entries.push(entry);
		if (tail) entry.behind = tail;
		entry.waiters.push(waiter);
		const save = this.#save(entry, op, !!target, tail).then(
			(folded) => {
				if (this.#folding === save) this.#folding = undefined;
				if (entry.saving === save) delete entry.saving;
				if (folded) this.#changed();
				else this.#generation++;
				if (!this.#disposed && this.deps.onWrite)
					notify(() => {
						if (this.#current()) this.deps.onWrite?.();
					});
				void this.flush();
			},
			(error) => {
				if (this.#folding === save) this.#folding = undefined;
				entry.waiters = entry.waiters.filter((w) => w !== waiter);
				if (!target) this.#entries = this.#entries.filter((e) => e !== entry);
				if (entry.saving === save) {
					delete entry.saving;
					entry.view = decode(encode(entry.row.operation)) as OutboxOp;
				}
				this.#changed();
				Deferred.doneUnsafe(waiter, Exit.fail(error));
				void this.flush();
			},
		);
		if (tail || this.#folding !== undefined) this.#folding = save;
		entry.saving = save;
		this.#changed();
		return Deferred.await(waiter);
	}

	async #save(
		entry: Entry,
		op: OutboxOp,
		merge: boolean,
		tail: Entry | undefined,
	) {
		const storage = this.deps.storage;
		// While a fold waits for its predecessor, a later local append must
		// not acquire an earlier position. A failed save settles only its own
		// waiter, so subsequent writes can still be appended independently.
		const pending = this.#folding ?? tail?.saving;
		if (pending !== undefined) await pending;
		const behind = entry.behind;
		delete entry.behind;
		if (behind === "committed") return;
		if (tail) {
			const folded = await this.#tryFold(entry, tail);
			if (folded !== undefined) return folded;
		}
		if (!merge) {
			if (storage.append) entry.seq = await storage.append(entry.payload);
			else await storage.put(entry.seq, entry.payload);
			return;
		}
		if (entry.saving !== undefined) await entry.saving;
		if (!this.#entries.includes(entry))
			throw new Error("Earlier write was not stored");
		const previous = entry.row.operation;
		const next = { ...previous, data: { ...previous.data, ...op.data } };
		await this.#transition(entry, "ready", next);
	}

	async #tryFold(entry: Entry, tail: Entry) {
		const storage = this.deps.storage;
		if (
			!storage.appendOrReplace ||
			tail.busy ||
			!this.#entries.includes(tail) ||
			tail.row.phase !== "ready"
		)
			return;
		const { edits, folded } = this.#replacement(entry, tail);
		const append = storage.appendOrReplace.bind(storage);
		const result = await claim(storage, tail.row.operationId, () =>
			this.#disposed || !this.#current()
				? Promise.resolve(undefined)
				: append(entry.payload, {
						seq: tail.seq,
						expected: tail.payload,
						replacement: folded.payload,
					}),
		);
		if (result) {
			// On a tail mismatch storage appended just the first, unmerged
			// edit. Leave the others queued to compare against that new tail.
			if (result.replaced) this.#committedEdits(tail, edits, folded);
			else entry.seq = result.seq;
			return result.replaced;
		}
	}

	// The first edit takes its usual place. Only admit followers already
	// waiting behind it in this queue. Check every intermediate payload:
	// a larger edit must not spend the preceding caller's quota, and a
	// smaller one must not hide an oversized intermediate write.
	#replacement(first: Entry, tail: Entry) {
		const previous = tail.row.operation;
		const edits = [first];
		const operation = {
			...previous,
			data: { ...previous.data, ...first.row.operation.data },
		};
		const row = advance(tail.row, "ready", operation);
		let payload = encode(row);
		if (this.deps.storage.groupPendingEdits) {
			const encoder = new TextEncoder();
			const size = encoder.encode(payload).length;
			const fields = Object.keys(operation.data).length;
			let index = this.#entries.indexOf(first);
			while (edits.length < 32) {
				const next = this.#entries[++index];
				if (!next || next.behind !== edits.at(-1)) break;
				const data = { ...operation.data, ...next.row.operation.data };
				if (Object.keys(data).length !== fields) break;
				const candidate = encode({ ...row, operation: { ...operation, data } });
				if (
					candidate.length !== payload.length ||
					encoder.encode(candidate).length !== size
				)
					break;
				operation.data = data;
				payload = candidate;
				edits.push(next);
			}
		}
		return { edits, folded: write(row, tail.seq, payload) };
	}

	#committedEdits(tail: Entry, edits: Entry[], folded: Entry) {
		// Keep the last entry: the next save may already refer to it.
		// Transfer waiters only after the transaction commits. If it aborts,
		// the initiating edit fails and its followers retain their own saves.
		const last = edits[edits.length - 1]!;
		const retired = new Set([tail, ...edits]);
		retired.delete(last);
		last.seq = folded.seq;
		last.row = folded.row;
		last.payload = folded.payload;
		last.view = folded.view;
		const waiters = tail.waiters;
		for (const edit of edits) {
			for (const waiter of edit.waiters) waiters.push(waiter);
			if (edit.behind) edit.behind = "committed";
		}
		last.waiters = waiters;
		this.#entries = this.#entries.filter((e) => !retired.has(e));
	}

	#mergeTarget(op: OutboxOp) {
		// In shared storage only a consecutive edit to this owner's unsent
		// tail is eligible. The database verifies the actual last position.
		if (
			op.kind !== "update" ||
			(this.#owners.shared &&
				(!this.deps.storage.appendOrReplace ||
					!this.deps.storage.append ||
					!this.deps.storage.withClaim ||
					!this.deps.storage.compareAndSwap)) ||
			this.deps.canFold?.(op.table) === false
		)
			return;
		const entry = this.#owners.shared
			? this.#entries.at(-1)
			: this.#entries.findLast((e) => sameRecord(e.row.operation, op));
		if (
			this.#owners.shared &&
			(!entry?.waiters.length || !sameRecord(entry.row.operation, op))
		)
			return;
		return entry &&
			!entry.busy &&
			entry.row.phase === "ready" &&
			entry.row.operation.kind !== "delete"
			? entry
			: undefined;
	}

	async #load() {
		await this.#refresh();
		this.#loaded = true;
		this.#changed();
		void this.flush();
	}

	async #read() {
		const { storage } = this.deps;
		const rows = await storage.load();
		const saved = new Map<string, Entry>();
		const positions = new Set<number>();
		for (const { seq, payload } of rows) {
			if (this.#disposed) break;
			if (!Number.isSafeInteger(seq) || seq < 1 || positions.has(seq))
				throw new Error("Invalid outbox sequence");
			positions.add(seq);
			this.#counter = Math.max(this.#counter, seq);
			const row = restore(payload, this.#scope);
			if (!row) continue;
			if (saved.has(row.operationId))
				throw new Error("Duplicate outbox operation");
			let value = payload;
			if (row.phase === "legacy" && encode(row) !== payload) {
				value = encode(row);
				await replace(storage, seq, payload, value);
			}
			saved.set(row.operationId, write(row, seq, value));
		}
		return saved;
	}
	async #refresh() {
		const generation = this.#generation;
		const saved = await this.#read();
		if (this.#disposed) return false;
		// A concurrent append or resolution invalidates this entire view. A later
		// pass will see both the new durable position and its predecessors.
		if (generation !== this.#generation) {
			this.#again = true;
			return false;
		}
		const entries: Entry[] = [];
		for (const local of this.#entries) {
			const next = saved.get(local.row.operationId);
			saved.delete(local.row.operationId);
			if (
				local.saving !== undefined ||
				local.busy ||
				local.payload === next?.payload
			)
				entries.push(local);
			else if (next) entries.push({ ...next, waiters: local.waiters });
			else
				for (const waiter of local.waiters)
					Deferred.doneUnsafe(
						waiter,
						Exit.fail(
							new Error(
								"Another owner settled the outbox write. Check its result.",
							),
						),
					);
		}
		entries.push(...saved.values());
		entries.sort((a, b) => a.seq - b.seq);
		const changed =
			entries.length !== this.#entries.length ||
			entries.some((entry, i) => entry !== this.#entries[i]);
		this.#entries = entries;
		if (changed) this.#changed();
		return true;
	}

	#changed() {
		if (this.#disposed) return;
		this.#generation++;
		setNow(this.#state, Object.freeze(this.#entries.map((e) => e.view)));
		for (const listener of [...this.#listeners]) {
			if (this.#disposed) break;
			notify(listener);
		}
	}

	#online() {
		return !this.#disposed && this.#current() && this.deps.isOnline();
	}

	/** Refresh shared storage and drain eligible writes. */
	flush = (): Promise<void> => {
		if (!this.#loaded || this.#disposed) return Promise.resolve();
		if (this.#running !== undefined) {
			this.#again = true;
			return this.#running;
		}
		this.#running = this.#drain()
			.catch(() => this.#scheduleRetry())
			.finally(() => {
				this.#running = undefined;
				if (this.#again) void this.flush();
			});
		return this.#running;
	};

	get flushEffect(): Effect.Effect<void> {
		return Effect.promise(this.flush);
	}

	async #drain() {
		this.#again = false;
		if (!this.#online() || this.#folding !== undefined) return;
		clearTimeout(this.#timer);
		this.#timer = undefined;
		if (this.#owners.shared && !(await this.#refresh())) return;
		const held: OutboxOp[] = [];
		for (const entry of [...this.#entries]) {
			if (
				!this.#online() ||
				this.#folding !== undefined ||
				entry.saving !== undefined
			)
				break;
			const op = entry.row.operation;
			if (
				entry.busy ||
				(entry.row.phase !== "ready" && entry.row.phase !== "retry") ||
				held.some((other) => sameRecord(op, other))
			) {
				held.push(op);
				continue;
			}
			if (!(await this.#trySend(entry))) held.push(op);
		}
	}

	async #trySend(entry: Entry) {
		entry.busy = true;
		try {
			const sent = await claim(this.deps.storage, entry.row.operationId, () =>
				this.#send(entry),
			);
			if (sent === undefined) this.#scheduleRetry();
			return sent;
		} finally {
			entry.busy = false;
			if (this.#entries.includes(entry) && issueFor(entry.row)) this.#changed();
		}
	}

	async #transition(
		entry: Entry,
		phase: Phase,
		operation = entry.row.operation,
	) {
		const row = advance(entry.row, phase, operation);
		const payload = encode(row);
		await replace(this.deps.storage, entry.seq, entry.payload, payload);
		entry.row = row;
		entry.payload = payload;
		this.#generation++;
	}

	async #send(entry: Entry) {
		await this.#transition(entry, "sending");
		if (!this.#online()) {
			await this.#transition(entry, "retry");
			return false;
		}
		let row: unknown;
		try {
			const result = this.deps.send(entry.row.operation);
			row = await (Effect.isEffect(result)
				? Effect.runPromise(result as Effect.Effect<unknown, unknown>)
				: result);
		} catch (error) {
			if (
				error instanceof SurrealDecodeError ||
				error instanceof QueryDecodeError
			)
				await this.#transition(entry, "invalid-result");
			else if (this.deps.isPermanent(error))
				return this.#finish(entry, Exit.fail(error));
			else if (mayRetry(error)) {
				await this.#transition(entry, "retry");
				this.#scheduleRetry();
			} else await this.#transition(entry, "outcome-unknown");
			return false;
		}
		this.#attempt = 0;
		return this.#finish(entry, Exit.succeed(row));
	}

	async #finish(entry: Entry, outcome: Exit.Exit<unknown, unknown>) {
		// Never clear the optimistic row or publish success before durable removal.
		// A failed removal after a known answer still cannot authorize a replay.
		if (
			entry.row.phase !== "cleanup" &&
			(entry.row.phase === "sending" || Exit.isSuccess(outcome))
		)
			await this.#transition(entry, "cleanup");
		await replace(this.deps.storage, entry.seq, entry.payload, undefined);
		this.#entries = this.#entries.filter((e) => e !== entry);
		if (!this.#current())
			outcome = Exit.fail(
				new Error("Outbox scope changed before acknowledgement"),
			);
		if (Exit.isSuccess(outcome)) {
			try {
				this.deps.acknowledge(entry.row.operation, outcome.value);
			} catch (error) {
				outcome = Exit.fail(error);
			}
		}
		this.#changed();
		for (const waiter of entry.waiters) Deferred.doneUnsafe(waiter, outcome);
		return true;
	}

	#scheduleRetry() {
		if (this.#disposed || this.#timer) return;
		const { minMs, maxMs } = this.deps.retry;
		this.#timer = setTimeout(
			() => {
				this.#timer = undefined;
				void this.flush();
			},
			Math.min(maxMs, minMs * 2 ** this.#attempt++),
		);
	}

	dispose() {
		if (this.#disposed) return;
		this.#disposed = true;
		clearTimeout(this.#timer);
		this.#timer = undefined;
		// Retire the observable view only. A send already accepted for
		// dispatch must still settle its waiter and finish durable cleanup.
		Deferred.doneUnsafe(this.#closed, Exit.void);
		setNow(this.#state, empty);
		for (const listener of this.#listeners) notify(listener);
		this.#listeners.clear();
	}
}

const empty: readonly OutboxOp[] = Object.freeze([]);
