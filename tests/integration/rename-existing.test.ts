import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { t, table } from "../../src";
import { Migrator } from "../../src/migrate";
import {
	type Send,
	sendThrough,
	serverVersion,
} from "../../src/migrator/errors";
import {
	applied,
	migrate,
	migrateWith,
	plan,
	rollback,
} from "../../src/migrator/migrate";
import { atLeast, serverVersion as version } from "../helpers/db";
import { carry, rename, rewritten } from "./rename-journey";
import { withTestDb } from "./setup";

const modern = atLeast(await version(), 4, 0);
const from = table("account", { username: t.string() });
const to = table("account", { displayName: t.string().was("username") });
const opts = (phase: "copy" | "retire" | "repoint") =>
	rename("account", "username", "displayName", phase);
const copy = opts("copy"),
	retire = opts("retire");
describe("Reviewed existing-row rename", () => {
	const db = withTestDb({ perTest: true });
	const setup = async () => {
		const c = db().surreal;
		await migrate(c, [from]);
		await c.query(
			"CREATE account:1 SET username='Alice'; CREATE account:2 SET username='Bob';",
		);
		return c;
	};
	test("only a supported, reviewed migration may write", async () => {
		const c = await setup();
		if (!modern) {
			await expect(plan(c, [to], copy)).rejects.toThrow("4.x SCHEMAFULL");
			await migrate(c, [to]);
			expect(
				await c.query(
					"SELECT VALUE displayName FROM account ORDER BY displayName",
				),
			).toEqual([["Alice", "Bob"]]);
			await rollback(c);
			expect(
				await c.query("SELECT VALUE username FROM account ORDER BY username"),
			).toEqual([["Alice", "Bob"]]);
			return;
		}
		await expect(
			Effect.runPromise(
				migrateWith(sendThrough(c), [to], copy, undefined, serverVersion(c)),
			),
		).rejects.toThrow("reviewed preview");
		await expect(plan(c, [to], retire)).rejects.toThrow("copy the values");
		expect(await applied(c)).toHaveLength(1);
		const preview = await plan(c, [to], copy);
		expect(preview.up[2]).toBe(
			'DEFINE FIELD displayName ON account TYPE string PERMISSIONS FULL MIGRATE EXISTING ROWS AS rename_displayName_2 USING "";',
		);
		expect(preview.up[3]).toBe(
			"UPDATE account SET displayName = username RETURN NONE;",
		);
		expect(preview.up[4]).toContain("username != displayName");
		await expect(
			Effect.runPromise(migrateWith(sendThrough(c), [to], copy, preview)),
		).rejects.toThrow("4.x server");
		expect(
			(await c.runEffect(Migrator.migrate([to], copy, preview)))?.ordinal,
		).toBe(2);
	});
	if (modern) {
		test("a lost answer cannot rerun either committed phase", async () => {
			const c = await setup();
			const observer = await c.fork();
			try {
				for (const options of [copy, retire]) {
					const preview = await plan(c, [to], options);
					const send = sendThrough(c);
					let dispatches = 0;
					const drop: Send = (sql, bindings) => {
						if (!sql.startsWith("BEGIN TRANSACTION;"))
							return send(sql, bindings);
						dispatches++;
						return send(sql, bindings).pipe(Effect.as([]));
					};
					await expect(
						Effect.runPromise(
							migrateWith(drop, [to], options, preview, serverVersion(c)),
						),
					).rejects.toThrow("acknowledgement");
					await expect(
						Effect.runPromise(
							migrateWith(drop, [to], options, preview, serverVersion(c)),
						),
					).rejects.toThrow("preview changed");
					const fresh = await plan(observer, [to], options);
					expect(fresh.up).toEqual([]);
					expect(await migrate(observer, [to], options, fresh)).toBeNull();
					expect(dispatches).toBe(1);
					await rewritten(observer, "account");
				}
				expect(await applied(observer)).toHaveLength(3);
				expect(
					await observer.query(
						"SELECT VALUE displayName FROM account ORDER BY displayName",
					),
				).toEqual([["Alice", "Bob"]]);
			} finally {
				await observer.close();
			}
		});
		test("a concurrent edit blocks retirement and copy undo", async () => {
			const c = await setup();
			await migrate(c, [to], copy, await plan(c, [to], copy));
			await rewritten(c, "account");
			const pending = await plan(c, [to], retire);
			const observer = await c.fork();
			try {
				await observer.query("UPDATE account:1 SET displayName='Other'");
				const prior = await observer.query(
					"SELECT * FROM account ORDER BY id; SELECT * FROM _migrations ORDER BY id",
				);
				await expect(migrate(c, [to], retire, pending)).rejects.toThrow(
					"Rename would lose data",
				);
				await expect(rollback(c)).rejects.toThrow("Rename would lose data");
				expect(
					await observer.query(
						"SELECT * FROM account ORDER BY id; SELECT * FROM _migrations ORDER BY id",
					),
				).toEqual(prior);
			} finally {
				await observer.close();
			}
		});
		test("refuses hidden defaults, loss of grants, type conversion or unclaimed fields", async () => {
			const c = await setup();
			for (const field of [
				t.int().was("username"),
				t.string().default("fallback").was("username"),
				t.option(t.string()).was("username"),
				t.string().permissions("NONE").was("username"),
			]) {
				await expect(
					plan(c, [table("account", { displayName: field })], copy),
				).rejects.toThrow("required string");
			}
			await c.query(
				'DEFINE FIELD displayName ON account TYPE string MIGRATE EXISTING ROWS AS unexpected USING "other"',
			);
			await expect(plan(c, [to], copy)).rejects.toThrow(
				"matching approved step",
			);
			await expect(plan(c, [to], retire)).rejects.toThrow(
				"matching approved step",
			);
			expect(await applied(c)).toHaveLength(1);
		});
		test("NULL and NONE require an authored conversion", async () => {
			const c = db().surreal;
			await c.query(
				"DEFINE TABLE account TYPE NORMAL SCHEMAFULL; DEFINE FIELD username ON account TYPE string | none | null; CREATE account:1; CREATE account:2 SET username=NULL;",
			);
			const prior = await c.query("SELECT * FROM account ORDER BY id");
			await expect(plan(c, [to], copy)).rejects.toThrow(
				"unsupported stored type",
			);
			expect(await c.query("SELECT * FROM account ORDER BY id")).toEqual(prior);
		});
		test("an existing default cannot be silently discarded", async () => {
			const c = db().surreal;
			await migrate(c, [
				table("account", { username: t.string().default("kept") }),
			]);
			await c.query("CREATE account:one");
			await expect(plan(c, [to], copy)).rejects.toThrow(
				"unsupported stored type",
			);
			expect(await c.query("SELECT VALUE username FROM account")).toEqual([
				["kept"],
			]);
		});

		test("a catalog edit after planning invalidates the approval", async () => {
			const c = await setup();
			const preview = await plan(c, [to], copy);
			await c.query(
				"DEFINE INDEX foreign_index ON TABLE account FIELDS username UNIQUE;",
			);
			await expect(migrate(c, [to], copy, preview)).rejects.toThrow(
				"declare the existing unique index",
			);
			expect(await applied(c)).toHaveLength(1);
			expect(
				await c.query("SELECT VALUE username FROM account ORDER BY username"),
			).toEqual([["Alice", "Bob"]]);
		});

		test("indexed rename and undo preserve permissions, row identity and uniqueness twice", async () => {
			const c = db().surreal;
			const old = table("account", {
				username: t.string().permissions("FOR select FULL"),
			})
				.index("by_name", { fields: ["username"], unique: true })
				.permissions("FOR select FULL");
			const next = table("account", {
				displayName: t.string().permissions("FOR select FULL").was("username"),
			})
				.index("by_name", { fields: ["displayName"], unique: true })
				.permissions("FOR select FULL");
			await migrate(c, [old]);
			await c.query(
				"CREATE account:1 SET username='Alice'; CREATE account:2 SET username='Bob';",
			);
			const observer = await c.fork();
			try {
				const read = () =>
					observer.query(
						"SELECT * FROM account ORDER BY id; RETURN (INFO FOR TABLE account).fields; RETURN (INFO FOR TABLE account).indexes; RETURN (INFO FOR DB).tables.account",
					);
				const original = await read();
				for (let i = 0; i < 2; i++) {
					await carry(c, next, "username", "displayName");
					expect(
						await observer.query(
							"SELECT VALUE displayName FROM account ORDER BY displayName",
						),
					).toEqual([["Alice", "Bob"]]);
					await expect(
						observer.query("CREATE account:duplicate SET displayName='Alice'"),
					).rejects.toThrow("already contains");
					for (const ordinal of [4, 3, 2]) {
						expect((await rollback(c))?.ordinal).toBe(ordinal);
						await rewritten(observer, "account");
					}
					expect(await read()).toEqual(original);
					await expect(
						observer.query("CREATE account:duplicate SET username='Bob'"),
					).rejects.toThrow("already contains");
					expect(
						(await plan(observer, [old], { removeMissing: true })).up,
					).toEqual([]);
					expect(await applied(observer)).toHaveLength(1);
				}
			} finally {
				await observer.close();
			}
		});
	}
});
