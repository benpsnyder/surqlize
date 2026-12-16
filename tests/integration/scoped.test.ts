import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import {
	runOnTransaction,
	withScopedTransaction,
} from "effect-surrealkit/client";
import { make } from "effect-surrealkit/statement";
import { Surreal, SurrealAlreadyExistsError } from "surrealdb";
import { type HydrationInput, orm, t, table } from "../../src";
import { orm as effectOrm } from "../../src/effect";
import { kitTransaction } from "../../src/surrealkit";
import { withTestDb } from "./setup";

const item = table("item", { n: t.number() });
class Item extends item.model() {
	static hydrate(data: HydrationInput<typeof item.schema>) {
		return Object.assign(new Item(), data);
	}
}
const items = item.attach(Item);
const increment = make({
	name: "increment",
	sql: "UPDATE ONLY item:one SET n += 1 RETURN VALUE n",
	params: {},
	result: Schema.Number,
	writes: true,
});
describe("scoped protocol execution", () => {
	const get = withTestDb({
		perTest: true,
		setup: async ({ surreal }) => {
			await surreal.query("CREATE item:one SET n=0");
		},
	});
	test("an ORM duplicate key preserves the SDK error and rolls back the Kit write", async () => {
		const { surreal } = get();
		const db = orm(surreal, items);
		await expect(
			db.transactionWith(kitTransaction, async (tx) => {
				expect(await tx.execute(increment, {})).toBe(1);
				await tx.run(db.create("item", "one").set({ n: 2 }));
			}),
		).rejects.toBeInstanceOf(SurrealAlreadyExistsError);
		expect((await db.select("item", "one"))[0]?.n).toBe(0);
	});

	for (const [reverse, rollback] of [
		[false, false],
		[false, true],
		[true, false],
		[true, true],
	] as const) {
		test(`Kit opens over Promise, ${reverse ? "ORM" : "Kit"} first, ${rollback ? "rollback" : "commit"}`, async () => {
			const { surreal } = get();
			const parent = orm(surreal, items);

			const marker = { _tag: "Stop" } as const;
			const expected = reverse ? 11 : 10;
			let held: Item | undefined;
			const promise = parent.transactionWith(kitTransaction, async (tx) => {
				if (!reverse) expect(await tx.execute(increment, {})).toBe(1);
				await tx.run(parent.update("item", "one").set({ n: 10 }));
				if (reverse) expect(await tx.execute(increment, {})).toBe(11);
				[held] = await tx.run(parent.select("item"));
				expect(held!.n).toBe(expected);
				expect(Object.is(held!.$orm, parent)).toBe(false);
				if (rollback) throw marker;
			});
			if (rollback) await expect(promise).rejects.toBe(marker);
			else await promise;
			if (rollback) expect(() => held!.$orm).toThrow("completed or cancelled");
			else expect(Object.is(held!.$orm, parent)).toBe(true);
			expect((await parent.select("item"))[0]?.n).toBe(rollback ? 0 : expected);
		});

		test(`Kit opens over Effect, ${reverse ? "ORM" : "Kit"} first, ${rollback ? "rollback" : "commit"}`, async () => {
			const { surreal } = get();
			const parent = orm(surreal, items);
			const db = effectOrm(items);
			const marker = { _tag: "Stop" } as const;
			const expected = reverse ? 11 : 10;
			let held: Item | undefined;
			const effect = surreal.runEffect(
				db.transactionWith(kitTransaction, (tx) =>
					Effect.gen(function* () {
						const add = tx.execute(increment, {});
						const set = tx.run(db.update("item", "one").set({ n: 10 }));
						const number = reverse
							? yield* Effect.andThen(set, add)
							: yield* Effect.tap(add, () => set);
						expect(number).toBe(reverse ? 11 : 1);
						[held] = yield* tx.run(db.select("item"));
						expect(held!.n).toBe(expected);
						expect(Object.is(held!.$orm, db.builders)).toBe(false);
						if (rollback) return yield* Effect.fail(marker);
					}),
				),
			);
			if (rollback) await expect(effect).rejects.toBe(marker);
			else await effect;
			if (rollback) expect(() => held!.$orm).toThrow("completed or cancelled");
			else expect(Object.is(held!.$orm, db.builders)).toBe(true);
			expect((await parent.select("item"))[0]?.n).toBe(rollback ? 0 : expected);
		});
	}
	test("root-prepared models fail before execution on either opener, plain projections still work", async () => {
		const { surreal } = get();
		const db = orm(surreal, items);
		const guarded = db
			.update("item", "one")
			.set({ n: 23 })
			.prepare()
			.statement();
		const plain = db
			.select("item")
			.return((a) => ({ value: a.n }))
			.statement();
		await expect(
			surreal.withTransaction(async (tx) => {
				expect(await tx.execute(plain, [])).toEqual([{ value: 0 }]);
				await tx.execute(guarded, []);
			}),
		).rejects.toMatchObject({ _tag: "QueryDecodeError" });
		await expect(
			surreal.runEffect(
				Surreal.use((db) =>
					db.withTransaction((tx) => runOnTransaction(tx, guarded)),
				),
			),
		).rejects.toMatchObject({ _tag: "QueryDecodeError" });
		await expect(
			surreal.runEffect(withScopedTransaction((tx) => tx.execute(guarded))),
		).rejects.toMatchObject({ _tag: "QueryDecodeError" });
		await db.transaction(async (tx) => {
			const [row] = await tx.execute(tx.select("item").statement());
			expect(Object.is(row!.$orm, tx)).toBe(true);
			expect(await tx.execute(increment, {})).toBe(1);
		});
		expect((await db.execute(db.select("item").statement()))[0]?.n).toBe(1);
	});
	test("a model statement stays with its original owner, including while both handles are open", async () => {
		const { surreal } = get();
		const parent = orm(surreal, items);
		const source = await parent.transaction();
		try {
			const statement = source.select("item").prepare().statement();
			await expect(
				parent.transactionWith(kitTransaction, (tx) => tx.execute(statement)),
			).rejects.toMatchObject({ _tag: "QueryDecodeError" });
			const [row] = await source.execute(statement);
			expect(Object.is(row!.$orm, source)).toBe(true);
		} finally {
			await source.cancel();
		}
	});

	test("a direct SDK transaction cannot hydrate models without an owning ORM lifecycle", async () => {
		const { surreal } = get();
		const db = effectOrm(items);
		await expect(
			surreal.runEffect(
				Surreal.use((client) =>
					client.withTransaction((tx) => db.execute(db.select("item"), tx)),
				),
			),
		).rejects.toMatchObject({ _tag: "OrmError" });
	});

	test("a closed scoped executor refuses late calls before binding", async () => {
		const { surreal } = get();
		const db = orm(surreal, items);
		let late: (() => Promise<number>) | undefined;
		await db.transactionWith(kitTransaction, async (tx) => {
			late = () => tx.execute(increment, {});
		});
		await expect(late!()).rejects.toMatchObject({ _tag: "SurrealUsageError" });
		expect((await db.select("item"))[0]?.n).toBe(0);
	});

	test("a query from a different ORM cannot be silently rebound", async () => {
		const { surreal } = get();
		const parent = orm(surreal, items);
		const other = orm(surreal, items);
		await expect(
			parent.transactionWith(kitTransaction, (tx) =>
				tx.run(other.select("item")),
			),
		).rejects.toMatchObject({ _tag: "OrmError" });
	});
});
