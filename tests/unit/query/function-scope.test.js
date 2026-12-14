import { expect, spyOn, test } from "bun:test";
import { Effect, Layer } from "effect";
import { deliveryOf, Surreal, SurrealUsageError } from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { layer, TestTransport } from "surrealdb/testing";
import { fn, orm, t } from "../../../src";

// Deliberately untyped calls exercise the previous JavaScript API.
test("native calls cannot leave the transaction, including through captured handles", async () => {
	const client = await SurrealClient.connect(
		Layer.provideMerge(
			Surreal.layer(),
			layer({
				script: { run: () => Effect.succeed(7) },
			}),
		),
	);
	const controls = await client.runEffect(Effect.service(TestTransport));
	const methods = async () =>
		(await client.runEffect(controls.received)).map(({ call }) => call.method);
	const number = fn("number", [], t.number());
	const db = orm(client);
	const parse = spyOn(number.schema.returns, "parse");
	async function refused(tx, reason) {
		for (const target of [
			tx,
			tx.validated().withSignal(undefined),
			tx.surreal,
		]) {
			const error = await target
				.run(target === tx.surreal ? "fn::number" : number, [])
				.catch((cause) => cause);
			expect(error).toBeInstanceOf(SurrealUsageError);
			expect(error.reason).toBe(reason);
			expect(deliveryOf(error)).toBe("never-sent");
		}
	}
	try {
		expect(await db.run(number)).toBe(7);
		const committed = await db.transaction(async (tx) => {
			await refused(tx, "function-in-transaction");
			await expect(tx.validated().run(number, ["extra"])).rejects.toMatchObject(
				{
					reason: "function-in-transaction",
				},
			);
			return tx;
		});
		await refused(committed, "transaction-ended");
		const manual = await db.transaction();
		await refused(manual, "function-in-transaction");
		await manual.cancel();
		await refused(manual, "transaction-ended");
		let original;
		await db
			.transaction(async (tx) => {
				try {
					await tx.run(number);
				} catch (error) {
					original = error;
					throw error;
				}
			})
			.catch((error) => expect(error).toBe(original));
		expect(original).toBeInstanceOf(SurrealUsageError);
		const abort = new AbortController();
		const reason = new Error("stop the transaction");
		const opened = Promise.withResolvers();
		const hold = Promise.withResolvers();
		const interrupted = db.withSignal(abort.signal).transaction(async (tx) => {
			opened.resolve(tx);
			await hold.promise;
		});
		const captured = await opened.promise;
		try {
			abort.abort(reason);
			await expect(interrupted).rejects.toBe(reason);
			await refused(captured, "transaction-ended");
		} finally {
			hold.resolve();
		}
		expect(parse).toHaveBeenCalledTimes(1);
		expect(await methods()).toEqual([
			"run",
			"begin",
			"commit",
			"begin",
			"cancel",
			"begin",
			"cancel",
			"begin",
			"cancel",
		]);
	} finally {
		parse.mockRestore();
		await client.close();
	}
});

// A legacy transaction may still have a run method. It must stay unreachable.
test("a Promise-only adapter does not dispatch through the legacy transaction or parent", async () => {
	const calls = [];
	const run = async () => {
		calls.push("run");
		return 1;
	};
	const legacy = Object.freeze({ run });
	const db = orm({
		run,
		withTransaction: async (body) => body(legacy, new AbortController().signal),
	});
	const value = fn("value", [], t.number());
	expect(await db.run(value)).toBe(1);
	const tx = await db.transaction();
	await expect(tx.run(value)).rejects.toMatchObject({
		reason: "function-in-transaction",
	});
	await expect(tx.surreal.run("fn::value")).rejects.toMatchObject({
		reason: "function-in-transaction",
	});
	await tx.cancel();
	await expect(tx.run(value)).rejects.toMatchObject({
		reason: "transaction-ended",
	});
	expect(calls).toEqual(["run"]);
});
