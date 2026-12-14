import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { isVersionSupported } from "surrealdb";
import { t, table } from "../../src";
import { Migrator } from "../../src/migrate";
import { diff } from "../../src/migrator/diff";
import { introspect } from "../../src/migrator/introspect";
import {
	type AppliedMigration,
	applied,
	migrate,
	plan,
	rollback,
} from "../../src/migrator/migrate";
import {
	access,
	analyzer,
	param,
	sequence,
	storedFunction,
} from "../../src/schema/ddl/entities";
import { withTestDb } from "./setup";

describe("Database-level definitions", () => {
	const db = withTestDb({ perTest: true });

	test("creates each kind, and converges", async () => {
		const defs = [
			analyzer("eng", {
				tokenizers: ["BLANK", "CLASS"],
				filters: ["LOWERCASE", "ASCII"],
			}),
			param("lim", { value: "50" }),
			storedFunction("greet", {
				args: [["n", "string"]],
				returns: "string",
				body: "RETURN $n",
			}),
			sequence("order_no", { start: 100 }),
		];

		const result = await migrate(db().surreal, defs);
		expect(result?.up).toHaveLength(4);

		// The property that matters: nothing left to do on a second run
		expect((await plan(db().surreal, defs)).up).toEqual([]);
	});

	test("a sequence always states BATCH and START", async () => {
		// SurrealDB fills both in, so omitting them never converges
		const defs = [sequence("s")];
		const result = await migrate(db().surreal, defs);

		expect(result?.up[0]).toContain("BATCH 1000 START 0");
		expect((await plan(db().surreal, defs)).up).toEqual([]);
	});

	test("a function is matched by its bare name", async () => {
		// The statement says `fn::greet` but INFO FOR DB keys it as `greet`
		const defs = [storedFunction("fn::greet", { body: "RETURN 1" })];

		await migrate(db().surreal, defs);
		expect((await plan(db().surreal, defs)).up).toEqual([]);
	});

	test("changing a definition redefines it", async () => {
		await migrate(db().surreal, [param("lim", { value: "50" })]);

		const up = (await plan(db().surreal, [param("lim", { value: "100" })])).up;
		expect(up).toHaveLength(1);
		expect(up[0]).toContain("OVERWRITE");
		expect(up[0]).toContain("VALUE 100");
	});

	test("renaming redefines under the new name and drops the old", async () => {
		await migrate(db().surreal, [param("old", { value: "1" })]);

		const up = (
			await plan(db().surreal, [
				param("fresh", { value: "1", previousNames: ["old"] }),
			])
		).up;

		expect(up).toEqual(["DEFINE PARAM $fresh VALUE 1;", "REMOVE PARAM $old;"]);
	});

	test("undeclared definitions are left alone unless asked", async () => {
		await migrate(db().surreal, [param("keep", { value: "1" })]);

		expect((await plan(db().surreal, [])).up).toEqual([]);

		const current = await introspect(db().surreal);
		const { up } = diff([param("other", { value: "2" })], current, {
			removeMissing: true,
		});
		expect(up).toContain("REMOVE PARAM $keep;");
	});

	test("an analyzer can be used by a full-text index", async () => {
		const defs = [
			analyzer("eng", { tokenizers: ["BLANK"], filters: ["LOWERCASE"] }),
			table("post", { body: t.string() }).index("body_ft", {
				fields: ["body"],
				fulltext: { analyzer: "eng" },
			}),
		];

		// The analyzer has to exist before the index that names it
		await migrate(db().surreal, defs);
		expect((await plan(db().surreal, defs)).up).toEqual([]);
	});

	describe("an analyzer that an index uses", () => {
		// The server refuses to remove an analyzer while an index names it, so the
		// index has to move first.
		const tokenizers = ["BLANK"];
		const posts = (using: string) =>
			table("post", { body: t.string() }).index("body_ft", {
				fields: ["body"],
				fulltext: { analyzer: using },
			});

		/** The analyzer names the database has. */
		async function analyzers(): Promise<string[]> {
			const [info] = await db().surreal.query("INFO FOR DB;", {
				decoder: Schema.Tuple([
					Schema.Struct({
						analyzers: Schema.Record(Schema.String, Schema.String),
					}),
				]),
			});
			return Object.keys(info.analyzers).sort();
		}

		test("is renamed once the index has moved to the new name", async () => {
			await migrate(db().surreal, [
				analyzer("before", { tokenizers }),
				posts("before"),
			]);

			const defs = [
				analyzer("after", { tokenizers, previousNames: ["before"] }),
				posts("after"),
			];
			await migrate(db().surreal, defs);

			expect(await analyzers()).toEqual(["after"]);
			expect((await plan(db().surreal, defs)).up).toEqual([]);
		});

		test("is removed once the index has moved to another", async () => {
			await migrate(db().surreal, [
				analyzer("keep", { tokenizers }),
				analyzer("drop", { tokenizers }),
				posts("drop"),
			]);

			const defs = [analyzer("keep", { tokenizers }), posts("keep")];
			await migrate(db().surreal, defs, { removeMissing: true });

			expect(await analyzers()).toEqual(["keep"]);
			expect(
				(await plan(db().surreal, defs, { removeMissing: true })).up,
			).toEqual([]);
		});

		test("is removed once the index is gone", async () => {
			await migrate(db().surreal, [
				analyzer("keep", { tokenizers }),
				analyzer("drop", { tokenizers }),
				posts("drop"),
			]);

			const defs = [
				analyzer("keep", { tokenizers }),
				table("post", { body: t.string() }),
			];
			await migrate(db().surreal, defs, { removeMissing: true });

			expect(await analyzers()).toEqual(["keep"]);
		});

		test("is removed once the table that holds the index is gone", async () => {
			await migrate(db().surreal, [
				analyzer("keep", { tokenizers }),
				analyzer("drop", { tokenizers }),
				posts("drop"),
			]);

			await migrate(db().surreal, [analyzer("keep", { tokenizers })], {
				removeMissing: true,
			});

			expect(await analyzers()).toEqual(["keep"]);
		});

		const stageError = {
			_tag: "OrmError",
			message: expect.stringMatching(
				/Stage the analyzer and full-text index separately/,
			),
		};
		const populate =
			'CREATE post:first SET body = "foo bar"; CREATE post:second SET body = "bar baz"; CREATE post:third SET body = "MiXeD term";';
		// Existing mixed-case tokens expose a partially rebuilt index even when
		// a failed switch restored the previous analyzer in the catalog.
		const search = ["foo", "FOO", "MiXeD", "mixed"]
			.map((term) => `SELECT VALUE body FROM post WHERE body @@ "${term}";`)
			.join("\n");
		const options = { removeMissing: true };
		const indexed = (using: string) =>
			table("post", { body: t.string() }).index("body_search", {
				fields: ["body"],
				fulltext: { analyzer: using },
				previousNames: ["body_ft"],
			});

		function stages(version: string) {
			const old = analyzer("before", { tokenizers });
			const fresh = analyzer("after", { tokenizers, filters: ["LOWERCASE"] });
			const before = {
				defs: [old, posts("before")],
				names: ["before"],
				upper: [],
			};
			const direct = {
				defs: [
					analyzer("after", {
						tokenizers,
						filters: ["LOWERCASE"],
						previousNames: ["before"],
					}),
					posts("after"),
				],
				names: ["after"],
				upper: ["foo bar"],
			};
			if (isVersionSupported(version, "4.0.0"))
				return { before, direct, changes: [direct] };
			// A 3.x index builder reads committed analyzers. Keep both available
			// during the switch so the inverse can use the old definition, too.
			// In 3.0 a failed OVERWRITE can also change the old search results.
			const index = !isVersionSupported(version, "3.1.6")
				? indexed("after")
				: posts("after");
			const names = ["after", "before"];
			const prepare = { defs: [old, fresh, posts("before")], names, upper: [] };
			const move = { defs: [old, fresh, index], names, upper: direct.upper };
			const retire = {
				defs: [fresh, index],
				names: direct.names,
				upper: direct.upper,
			};
			return { before, direct, changes: [prepare, move, retire] };
		}

		async function roundTrip(delta: number) {
			const client = db().surreal;
			const { before, direct, changes } = stages(await client.version());
			type Stage = typeof direct;
			const now = Date.UTC(2027, 0, 1);
			const apply = (stage: Stage, step: number) =>
				client.runEffect(
					TestClock.setTime(now + step * delta).pipe(
						Effect.andThen(Migrator.migrate(stage.defs, options)),
						Effect.provide(TestClock.layer()),
					),
				);
			const first = await apply(before, 0);
			expect(first?.appliedAt).toBe(new Date(now).toISOString());
			await client.query(populate);
			const observer = await client.fork();
			try {
				const read = () =>
					observer.query(
						"INFO FOR TABLE post; SELECT * FROM post ORDER BY id;",
					);
				const populated = await read();
				const check = async (stage: Stage, count: number) => {
					expect(await observer.query(search)).toEqual([
						["foo bar"],
						stage.upper,
						["MiXeD term"],
						stage.upper.length ? ["MiXeD term"] : [],
					]);
					expect((await read())[1]).toEqual(populated[1]);
					expect(await analyzers()).toEqual(stage.names);
					expect((await plan(observer, stage.defs, options)).up).toEqual([]);
					expect(await applied(observer)).toHaveLength(count);
				};
				if (changes.length > 1) {
					const history = () =>
						observer.query("SELECT * FROM _migrations ORDER BY id;");
					const records = await history();
					await expect(apply(direct, 1)).rejects.toMatchObject(stageError);
					await expect(
						migrate(client, direct.defs, options),
					).rejects.toMatchObject(stageError);
					await check(before, 1);
					expect(await history()).toEqual(records);
					expect(await read()).toEqual(populated);
				}
				const cycle = async () => {
					let previous: Stage = before;
					const undo: {
						entry: AppliedMigration;
						previous: Stage;
						step: number;
					}[] = [];
					for (const [index, stage] of changes.entries()) {
						const step = index + 1;
						const entry = await apply(stage, step);
						if (!entry) return expect.unreachable("Expected a migration");
						expect(entry.appliedAt).toBe(
							new Date(now + step * delta).toISOString(),
						);
						expect(entry.ordinal).toBe(step + 1);
						await check(stage, step + 1);
						undo.push({ entry, previous, step });
						previous = stage;
					}
					for (const item of undo.reverse()) {
						expect((await rollback(client))?.id).toEqual(item.entry.id);
						await check(item.previous, item.step);
					}
					expect(await read()).toEqual(populated);
				};
				await cycle();
				await cycle();
			} finally {
				await observer.close();
			}
		}

		for (const delta of [0, -1]) {
			test(`a populated in-place index change rolls back in application order (clock delta ${delta} ms)`, () =>
				roundTrip(delta));
		}

		test("a populated index still answers after the switch fails late", async () => {
			const client = db().surreal;
			const version = await client.version();
			const old = analyzer("before", { tokenizers });
			const fresh = analyzer("after", { tokenizers, filters: ["LOWERCASE"] });
			const latest = [old, fresh, posts("after")];
			const early = !isVersionSupported(version, "3.1.6");
			const declared = early ? [old, fresh, indexed("after")] : latest;
			await migrate(client, [old, fresh, posts("before")]);
			await client.query(populate);
			const observer = await client.fork();
			try {
				const snapshot = () =>
					observer.query(
						"INFO FOR TABLE post; SELECT * FROM post ORDER BY id; SELECT * FROM _migrations ORDER BY id;",
					);
				const before = await snapshot();
				if (early)
					await expect(migrate(client, latest, options)).rejects.toMatchObject(
						stageError,
					);
				const { up } = await plan(observer, declared, options);
				expect(up[0]).toStartWith("DEFINE INDEX ");
				if (early) expect(up[1]).toStartWith("REMOVE INDEX ");
				await expect(
					client.query(
						`BEGIN TRANSACTION; ${up.join("\n")} REMOVE TABLE deliberately_missing; COMMIT TRANSACTION;`,
					),
				).rejects.toThrow(/deliberately_missing/);
				expect(await observer.query(search)).toEqual([
					["foo bar"],
					[],
					["MiXeD term"],
					[],
				]);
				expect(await snapshot()).toEqual(before);
			} finally {
				await observer.close();
			}
		});

		for (const operation of ["rename", "remove"]) {
			test(`populating after an empty ${operation} checks the inverse before any DDL`, async () => {
				const client = db().surreal;
				const { before } = stages(await client.version());
				await migrate(client, before.defs);
				const next =
					operation === "remove"
						? [
								analyzer("keep", { tokenizers }),
								table("post", { body: t.string() }),
							]
						: [
								analyzer("after", { tokenizers, previousNames: ["before"] }),
								indexed("after"),
							];
				await migrate(client, next, options);
				await client.query(populate);
				const observer = await client.fork();
				try {
					const snapshot = () =>
						observer.query(
							"INFO FOR TABLE post; SELECT * FROM post ORDER BY id; SELECT * FROM _migrations ORDER BY id;",
						);
					const populated = await snapshot();
					if (isVersionSupported(await client.version(), "4.0.0")) {
						await rollback(client);
						expect(
							await observer.query(
								'SELECT VALUE body FROM post WHERE body @@ "foo"',
							),
						).toEqual([["foo bar"]]);
						expect((await snapshot())[1]).toEqual(populated[1]);
						expect((await plan(observer, before.defs, options)).up).toEqual([]);
					} else {
						await expect(rollback(client)).rejects.toMatchObject(stageError);
						await expect(
							client.runEffect(Migrator.rollback()),
						).rejects.toMatchObject(stageError);
						if (operation === "rename")
							expect(
								await observer.query(
									'SELECT VALUE body FROM post WHERE body @@ "foo"',
								),
							).toEqual([["foo bar"]]);
						expect(await snapshot()).toEqual(populated);
						expect((await plan(observer, next, options)).up).toEqual([]);
					}
				} finally {
					await observer.close();
				}
			});
		}

		test("rolls a rename back to the old name and its index", async () => {
			const before = [
				analyzer("before", { tokenizers }),
				table("post", { body: t.string() }).index("body_ft", {
					fields: ["body"],
					fulltext: { analyzer: "before" },
				}),
			];
			await migrate(db().surreal, before);
			await migrate(db().surreal, [
				analyzer("after", { tokenizers, previousNames: ["before"] }),
				table("post", { body: t.string() }).index("body_search", {
					fields: ["body"],
					fulltext: { analyzer: "after" },
					previousNames: ["body_ft"],
				}),
			]);

			await rollback(db().surreal);

			expect(await analyzers()).toEqual(["before"]);
			expect((await plan(db().surreal, before)).up).toEqual([]);
		});

		test("rolls a removal back to the analyzer and its index", async () => {
			const before = [
				analyzer("keep", { tokenizers }),
				analyzer("drop", { tokenizers }),
				posts("drop"),
			];
			await migrate(db().surreal, before);
			await migrate(
				db().surreal,
				[analyzer("keep", { tokenizers }), table("post", { body: t.string() })],
				{ removeMissing: true },
			);

			await rollback(db().surreal);

			expect(await analyzers()).toEqual(["drop", "keep"]);
			expect((await plan(db().surreal, before)).up).toEqual([]);
		});
	});

	test("an access method is created but never re-applied", async () => {
		// SurrealDB reports the signing key as '[REDACTED]', so the stored form can
		// never match the declared one. Re-applying it would rotate the key on
		// every run.
		const defs = [
			access("account", {
				signin: "SELECT * FROM user",
				duration: { token: "15m", session: "12h" },
			}),
		];

		const result = await migrate(db().surreal, defs);
		expect(result?.up[0]).toContain("DEFINE ACCESS account");

		expect((await plan(db().surreal, defs)).up).toEqual([]);
	});

	test("a record access verifying a key set with a block AUTHENTICATE converges", async () => {
		// `?? THROW …` is stored as `?? (THROW …)`, so it is written that way here.
		const defs = [
			access("user_access", {
				jwt: { url: "http://127.0.0.1:1/jwks" },
				authenticate: `
					LET $current = (SELECT userId, expiresAt FROM ONLY type::record('auth_session', $token.sid));
					IF $current = NONE OR $current.expiresAt <= time::now() { THROW "No active session" };
					RETURN (SELECT * FROM ONLY type::record('user', $current.userId)) ?? (THROW "No active session");
				`,
				duration: { session: "1h" },
			}),
		];

		const result = await migrate(db().surreal, defs);
		expect(result?.up[0]).toContain(
			"TYPE RECORD WITH JWT URL 'http://127.0.0.1:1/jwks' AUTHENTICATE {",
		);
		expect((await plan(db().surreal, defs)).up).toEqual([]);
		expect((await db().surreal.runEffect(Migrator.plan(defs))).hasChanges).toBe(
			false,
		);

		const changed = [
			access("user_access", {
				jwt: { url: "http://127.0.0.1:1/jwks" },
				authenticate: "$auth",
				duration: { session: "1h" },
			}),
		];
		expect((await plan(db().surreal, changed)).up).toHaveLength(1);
		expect(
			(await db().surreal.runEffect(Migrator.plan(changed))).up,
		).toHaveLength(1);
	});
});
