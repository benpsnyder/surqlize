import { describe, expect, test } from "bun:test";
import { RecordId } from "surrealdb";
import { type SurrealConnection, t, table } from "../../../src";
import {
	type AppliedMigration,
	applied,
	checksum,
	historyChecksum,
	migrate,
	plan,
	rollback,
} from "../../../src/migrator/migrate";
import { access } from "../../../src/schema/ddl/entities";

/**
 * Applying, recording and reversing a migration.
 *
 * `migrate` takes a session rather than reaching for one, so these run against
 * a stub that records what it was asked to do. No module mocking is involved —
 * the seam is the argument.
 */

/** A recorded call to `query`. */
interface Call {
	sql: string;
	bindings?: Record<string, unknown>;
}

/** A session that records its queries and replies from a scripted table. */
function session(replies: Record<string, unknown> = {}) {
	const calls: Call[] = [];

	const surreal = {
		query: async (
			sql: string,
			options?: { bindings?: Record<string, unknown> },
		) => {
			calls.push({ sql, bindings: options?.bindings });

			if (sql.startsWith("BEGIN TRANSACTION;")) {
				const box = options?.bindings;
				const written = box?.migration;
				return [
					written && typeof written === "object"
						? { id: new RecordId("_migrations", "new"), ...written }
						: box?.head,
					undefined,
				];
			}
			for (const [match, reply] of Object.entries(replies)) {
				if (sql.includes(match)) return reply;
			}
			if (sql.startsWith("SELECT * FROM")) return [[]];
			// INFO FOR DB and INFO FOR TABLE both come back as a single result
			return [{}];
		},
	} as unknown as SurrealConnection;

	return { surreal, calls, sql: () => calls.map((c) => c.sql) };
}

/** A migrations table holding `history`. */
function withHistory(history: AppliedMigration[]) {
	const rows = history.some((entry) => entry.ordinal !== undefined)
		? [
				...history,
				{
					id: new RecordId("_migrations", "__surqlize_head"),
					count: history.length,
					revision: "test",
				},
			]
		: history;
	return session({ "SELECT * FROM": [rows] });
}

/** One recorded migration, with a valid checksum unless told otherwise. */
function migration(
	overrides: Partial<AppliedMigration> = {},
): AppliedMigration {
	const up = overrides.up ?? ["DEFINE TABLE a TYPE NORMAL SCHEMAFULL;"];

	return {
		id: new RecordId("_migrations", "one"),
		appliedAt: "2026-01-01T00:00:00.000Z",
		up,
		down: ["REMOVE TABLE a;"],
		checksum: checksum(up),
		...overrides,
	};
}

const user = table("user", { name: t.string() });

describe("plan", () => {
	test("reports the statements without running any of them", async () => {
		const { surreal, sql } = session();
		const pending = await plan(surreal, [user]);

		expect(pending.hasChanges).toBe(true);
		expect(pending.up.some((s) => s.startsWith("DEFINE TABLE user"))).toBe(
			true,
		);
		expect(sql().some((s) => s.startsWith("DEFINE TABLE user"))).toBe(false);
	});

	test("reports no changes when the database already matches", async () => {
		const { surreal } = session({
			"INFO FOR DB": [
				{ tables: { user: "DEFINE TABLE user TYPE NORMAL SCHEMAFULL" } },
			],
			"INFO FOR TABLE": [
				{
					fields: {
						name: "DEFINE FIELD name ON user TYPE string PERMISSIONS FULL",
					},
					indexes: {},
					events: {},
				},
			],
		});

		const pending = await plan(surreal, [user]);

		expect(pending.hasChanges).toBe(false);
		expect(pending.up).toEqual([]);
	});
});

describe("migrate", () => {
	test("creates the history table before applying anything", async () => {
		const { surreal, sql } = session();
		await migrate(surreal, [user]);

		const ensure = sql().findIndex((s) => s.includes("IF NOT EXISTS"));
		const apply = sql().findIndex((s) => s.includes("DEFINE TABLE user"));

		expect(ensure).toBeGreaterThanOrEqual(0);
		expect(ensure).toBeLessThan(apply);
	});

	test("applies every statement in one query", async () => {
		// One query so SurrealDB applies them together
		const { surreal, sql } = session();
		const pending = await plan(surreal, [user]);

		await migrate(surreal, [user]);

		const writes = sql().filter((text) =>
			text.includes("CREATE ONLY _migrations"),
		);
		expect(writes).toHaveLength(1);
		expect(writes[0]).toStartWith("BEGIN TRANSACTION;");
		expect(writes[0]).toContain(pending.up.join("\n"));
		expect(writes[0]).toEndWith("COMMIT TRANSACTION;");
	});

	test("records what it ran, with a checksum over the up statements", async () => {
		const { surreal, calls } = session();
		await migrate(surreal, [user]);

		const recorded = calls.find((c) =>
			c.sql.includes("CREATE ONLY _migrations"),
		);
		const written = recorded?.bindings?.migration as AppliedMigration;

		expect(written.up.length).toBeGreaterThan(0);
		expect(written.down.length).toBeGreaterThan(0);
		expect(written.checksum).toBe(checksum(written.up));
		expect(written.appliedAt).toBeString();
	});

	test("does nothing and records nothing when there is nothing to do", async () => {
		const { surreal, sql } = session({
			"INFO FOR DB": [
				{ tables: { user: "DEFINE TABLE user TYPE NORMAL SCHEMAFULL" } },
			],
			"INFO FOR TABLE": [
				{
					fields: {
						name: "DEFINE FIELD name ON user TYPE string PERMISSIONS FULL",
					},
					indexes: {},
					events: {},
				},
			],
		});

		expect(await migrate(surreal, [user])).toBeNull();
		expect(sql().some((s) => s.includes("CREATE ONLY _migrations"))).toBe(
			false,
		);
	});
});

describe("rollback", () => {
	for (const statement of [
		"REMOVE SEQUENCE invoice_no;",
		"DEFINE SEQUENCE invoice_no BATCH 1 START 10;",
	]) {
		test(`a legacy inverse cannot reset a sequence through ${statement}`, async () => {
			const last = migration({ down: ["REMOVE TABLE other;", statement] });
			const { surreal, sql } = withHistory([last]);
			await expect(rollback(surreal)).rejects.toThrow(/sequence.*counter/i);
			expect(sql().some((line) => line.includes("REMOVE TABLE other"))).toBe(
				false,
			);
		});
	}

	test("runs the down statements of the most recent migration", async () => {
		const older = migration({
			id: new RecordId("_migrations", "first"),
			down: ["REMOVE TABLE older;"],
		});
		const newer = migration({
			id: new RecordId("_migrations", "second"),
			appliedAt: "2026-01-01T00:00:00.001Z",
			down: ["REMOVE TABLE newer;"],
		});
		const numbered = { ...newer, ordinal: 1 };
		const { surreal, sql } = withHistory([
			older,
			{ ...numbered, historyChecksum: historyChecksum(numbered) },
		]);

		const undone = await rollback(surreal);

		expect(undone?.id).toEqual(newer.id);
		expect(sql().join("\n")).toContain("REMOVE TABLE newer;");
		expect(sql().join("\n")).not.toContain("REMOVE TABLE older;");
	});

	test("refuses ambiguous legacy timestamps and duplicate ordinals before undo", async () => {
		for (const ordinal of [undefined, 1]) {
			const entry = migration({ ordinal });
			const position =
				ordinal === undefined
					? {}
					: { ordinal, historyChecksum: historyChecksum(entry) };
			const { surreal, sql } = withHistory([
				{
					...migration({ id: new RecordId("_migrations", "first") }),
					...position,
				},
				{
					...migration({ id: new RecordId("_migrations", "second") }),
					...position,
				},
			]);
			await expect(rollback(surreal)).rejects.toThrow(
				"Cannot determine migration order",
			);
			expect(sql().some((s) => /(REMOVE |DELETE ONLY)/.test(s))).toBe(false);
		}
	});

	test("legacy time alone cannot authorize destructive rollback", async () => {
		const { surreal, sql } = withHistory([
			migration(),
			migration({
				id: new RecordId("_migrations", "later"),
				appliedAt: "2026-01-02T00:00:00.000Z",
			}),
		]);
		expect(await applied(surreal)).toHaveLength(2);
		await expect(rollback(surreal)).rejects.toThrow(
			"Cannot determine migration order",
		);
		expect(sql().some((query) => query.startsWith("BEGIN"))).toBe(false);
	});

	test("refuses changes to the inverse, position or time before sending DDL", async () => {
		const original = migration({ ordinal: 1 });
		const history = { ...original, historyChecksum: historyChecksum(original) };
		for (const edit of [
			{ down: [] },
			{ ordinal: 2 },
			{ appliedAt: "2027-02-03T00:00:00.000Z" },
		]) {
			const { surreal, sql } = withHistory([{ ...history, ...edit }]);
			await expect(rollback(surreal)).rejects.toThrow(
				"modified since it was applied",
			);
			await expect(migrate(surreal, [user])).rejects.toThrow(
				"modified since it was applied",
			);
			expect(sql().some((query) => query.startsWith("BEGIN"))).toBe(false);
		}
	});

	test("changing a plan or rollback target invalidates the preview", async () => {
		const { surreal, sql } = withHistory([migration()]);
		const preview = await plan(surreal, [user]);
		await expect(
			migrate(surreal, [table("other", { i: t.int() })], {}, preview),
		).rejects.toThrow("preview changed");
		await expect(rollback(surreal, migration({ down: [] }))).rejects.toThrow(
			"preview changed",
		);
		expect(sql().some((query) => query.startsWith("BEGIN"))).toBe(false);
	});

	test("deletes the record it reversed", async () => {
		const { surreal, calls } = withHistory([
			migration({ id: new RecordId("_migrations", "first") }),
		]);
		await rollback(surreal);

		const deletion = calls.find((c) => c.sql.includes("DELETE ONLY $target"));

		expect(deletion?.bindings?.target).toEqual(
			new RecordId("_migrations", "first"),
		);
	});

	test("returns null when there is no history", async () => {
		const { surreal, sql } = withHistory([]);

		expect(await rollback(surreal)).toBeNull();
		expect(sql().some((s) => s.includes("DELETE ONLY"))).toBe(false);
	});

	test("refuses a migration whose record has been edited", async () => {
		// An edited `up` means the recorded `down` no longer undoes it
		const tampered = migration({ checksum: "deadbeef" });
		const { surreal } = withHistory([tampered]);

		await expect(rollback(surreal)).rejects.toThrow(
			/modified since it was applied/,
		);
	});

	test("reverses nothing when the check fails", async () => {
		const { surreal, sql } = withHistory([migration({ checksum: "deadbeef" })]);

		await rollback(surreal).catch(() => null);

		expect(sql().some((s) => s.includes("REMOVE "))).toBe(false);
		expect(sql().some((s) => s.includes("DELETE ONLY"))).toBe(false);
	});

	test("still clears the record when a migration had nothing to undo", async () => {
		const { surreal, calls } = withHistory([migration({ down: [] })]);

		await rollback(surreal);

		expect(calls.some((c) => c.sql.includes("DELETE ONLY $target"))).toBe(true);
	});
});

describe("Access methods and their signing keys", () => {
	const KEY = "hunter2-signing-key";

	/** What SurrealDB reports for a keyed access: the keys are hidden. */
	const stored =
		"DEFINE ACCESS jw ON DATABASE TYPE JWT ALGORITHM HS512 KEY '[REDACTED]' WITH ISSUER KEY '[REDACTED]' DURATION FOR TOKEN 1h, FOR SESSION NONE";

	const keyed = access("jw", { type: "JWT", key: KEY, issuerKey: KEY });
	const bearer = access("grants", { type: "BEARER", for: "USER" });

	/** A session whose database holds the keyed access `jw`. */
	function holding() {
		return session({ "INFO FOR DB": [{ accesses: { jw: stored } }] });
	}

	test("the key reaches the database, and never the history", async () => {
		const { surreal, calls } = session();
		await migrate(surreal, [keyed]);

		const executed = calls.find((c) => c.sql.includes("DEFINE ACCESS jw"));
		expect(executed?.sql).toContain(KEY);

		const recorded = calls.find((c) =>
			c.sql.includes("CREATE ONLY _migrations"),
		);
		expect(JSON.stringify(recorded?.bindings)).not.toContain(KEY);
	});

	test("the checksum covers what is recorded, so a rollback can recompute it", async () => {
		const { surreal, calls } = session();
		await migrate(surreal, [keyed]);

		const recorded = calls.find((c) =>
			c.sql.includes("CREATE ONLY _migrations"),
		);
		const written = recorded?.bindings?.migration as AppliedMigration;

		expect(written.up.join("\n")).toContain("DEFINE ACCESS jw");
		expect(written.checksum).toBe(checksum(written.up));

		const { surreal: later } = withHistory([
			{
				...written,
				id: new RecordId("_migrations", "first"),
			} as AppliedMigration,
		]);
		await expect(rollback(later)).resolves.toBeDefined();
	});

	test("plan shows the display form beside the statements that will run", async () => {
		const { surreal } = session();
		const pending = await plan(surreal, [keyed]);

		expect(pending.up.join("\n")).toContain(KEY);
		expect(pending.display.join("\n")).not.toContain(KEY);
	});

	test("refuses to roll back a migration that removed one, naming it", async () => {
		const { surreal, calls } = holding();
		await migrate(surreal, [bearer], { removeMissing: true });

		const recorded = calls.find((c) =>
			c.sql.includes("CREATE ONLY _migrations"),
		);
		const written = recorded?.bindings?.migration as AppliedMigration;
		const { surreal: later, sql } = withHistory([
			{
				...written,
				id: new RecordId("_migrations", "first"),
			} as AppliedMigration,
		]);

		await expect(rollback(later)).rejects.toThrow(/jw/);
		expect(sql().some((s) => s.includes("DEFINE ACCESS"))).toBe(false);
		expect(sql().some((s) => s.includes("DELETE ONLY"))).toBe(false);
	});

	test("refuses a migration written before the fix, whatever its age", async () => {
		// Written by the older code: the key in `up`, and the stored text, with
		// its hidden keys, as the way back
		const up = [
			`DEFINE ACCESS jw ON DATABASE TYPE JWT ALGORITHM HS512 KEY '${KEY}';`,
		];
		const old = migration({
			up,
			down: [`${stored};`],
			checksum: checksum(up),
		});
		const { surreal, sql } = withHistory([old]);

		await expect(rollback(surreal)).rejects.toThrow(/jw/);
		expect(sql().some((s) => s.includes("DEFINE ACCESS"))).toBe(false);
		expect(sql().some((s) => s.includes("DELETE ONLY"))).toBe(false);
	});

	test("names an access whose escaped name holds a space in full", async () => {
		const spaced = stored.replace("ACCESS jw", "ACCESS `my access`");
		const { surreal } = withHistory([migration({ down: [`${spaced};`] })]);

		await expect(rollback(surreal)).rejects.toThrow(
			"restore the access method `my access`, and",
		);
	});

	test("still rolls back an old migration that only created one", async () => {
		// Its `up` holds the key, and that is for the user to rotate. Its `down`
		// restores nothing, so there is nothing to refuse.
		const up = [`DEFINE ACCESS jw ON DATABASE TYPE JWT KEY '${KEY}';`];
		const old = migration({
			up,
			down: ["REMOVE ACCESS jw ON DATABASE;"],
			checksum: checksum(up),
		});
		const { surreal, sql } = withHistory([old]);

		await rollback(surreal);

		expect(sql().join("\n")).toContain("REMOVE ACCESS jw ON DATABASE;");
	});

	test("rolls back the removal of an access that hides nothing", async () => {
		const storedBearer =
			"DEFINE ACCESS gone ON DATABASE TYPE BEARER FOR USER DURATION FOR GRANT 4w2d, FOR TOKEN 1h, FOR SESSION NONE";
		const { surreal, calls } = session({
			"INFO FOR DB": [{ accesses: { gone: storedBearer } }],
		});
		await migrate(surreal, [bearer], { removeMissing: true });

		const recorded = calls.find((c) =>
			c.sql.includes("CREATE ONLY _migrations"),
		);
		const written = recorded?.bindings?.migration as AppliedMigration;
		const { surreal: later, sql } = withHistory([
			{
				...written,
				id: new RecordId("_migrations", "first"),
			} as AppliedMigration,
		]);

		await rollback(later);

		expect(sql().join("\n")).toContain(`${storedBearer};`);
	});
});

describe("applied", () => {
	test("returns the history oldest first", async () => {
		const { surreal, sql } = withHistory([
			migration({ id: new RecordId("_migrations", "first") }),
		]);

		expect(await applied(surreal)).toHaveLength(1);
		expect(
			sql().some((s) => s.includes("ORDER BY ordinal ASC, appliedAt ASC")),
		).toBe(true);
	});

	test("returns nothing rather than failing on a fresh database", async () => {
		const { surreal } = session({ "SELECT * FROM": [undefined] });

		expect(await applied(surreal)).toEqual([]);
	});
});

describe("checksum", () => {
	test("is stable for the same statements", () => {
		expect(checksum(["A;", "B;"])).toBe(checksum(["A;", "B;"]));
	});

	test("changes when a statement changes", () => {
		expect(checksum(["A;"])).not.toBe(checksum(["A2;"]));
	});

	test("depends on the order the statements ran in", () => {
		expect(checksum(["A;", "B;"])).not.toBe(checksum(["B;", "A;"]));
	});

	test("is a fixed-width hex digest", () => {
		expect(checksum(["A;"])).toMatch(/^[0-9a-f]{8}$/);
	});

	test("needs no crypto import, so it works in a browser", () => {
		expect(checksum([])).toMatch(/^[0-9a-f]{8}$/);
	});
});
