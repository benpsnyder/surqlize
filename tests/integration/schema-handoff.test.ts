import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { introspect, migrate } from "../../src/migrate";
import { handoffSchema } from "../../src/surrealkit";
import owned from "../fixtures/surrealkit/handoff/owned";
import { setupTestDb } from "../helpers/db";

const read = (file: string) =>
	readFileSync(
		new URL(`../fixtures/surrealkit/handoff/${file}`, import.meta.url),
		"utf8",
	);

test("Kit source and its one-way ORM handoff agree on separate clean databases", async () => {
	const generated = await Effect.runPromise(
		handoffSchema(JSON.parse(read("fixture.v2.json"))),
	);
	expect(generated).toBe(read("owned.ts"));
	const left = await setupTestDb();
	try {
		const right = await setupTestDb();
		try {
			await left.surreal.query(read("simple.surql"));
			expect(await migrate(right.surreal, owned)).not.toBeNull();
			expect(await migrate(right.surreal, owned)).toBeNull();
			expect(await introspect(right.surreal)).toEqual(
				await introspect(left.surreal),
			);
			for (const { surreal } of [left, right]) {
				await surreal.query(
					"CREATE reading:sample SET city = 'York', active = true, at_time = d'2026-01-01T00:00:00Z', points = 2",
				);
				expect(await surreal.query("SELECT city, points FROM reading")).toEqual(
					[[{ city: "York", points: 2 }]],
				);
				await expect(
					surreal.query("UPDATE reading:sample SET points = 'wrong'"),
				).rejects.toThrow();
			}
		} finally {
			await right.cleanup();
		}
	} finally {
		await left.cleanup();
	}
});
