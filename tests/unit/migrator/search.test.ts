import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Table } from "surrealdb";
import type { Send } from "../../../src/migrator/errors";
import { introspectWith } from "../../../src/migrator/introspect";
import { checkSearch } from "../../../src/migrator/search";

const next = "DEFINE ANALYZER `next` TOKENIZERS BLANK;";
const fresh =
	"DEFINE INDEX OVERWRITE ⟨search updates⟩ ON TABLE ⟨post archive⟩ FIELDS body FULLTEXT ANALYZER next BM25(1.2,0.75);";
const previous =
	"DEFINE INDEX words ON `post archive` FIELDS body FULLTEXT ANALYZER `before` BM25(1.2,0.75);";

function fixture(release?: string, answer: unknown = ["populated"]) {
	const requests: unknown[] = [];
	const send: Send = (text, bindings) => {
		if (text === "INFO FOR DB;")
			return Effect.succeed([
				{ tables: { "post archive": "DEFINE TABLE ⟨post archive⟩" } },
			]);
		if (text.startsWith("INFO FOR TABLE "))
			return Effect.succeed([{ indexes: { words: previous } }]);
		expect(text).toBe("SELECT VALUE id FROM $target LIMIT 1;");
		requests.push(bindings?.target);
		return Effect.succeed([answer]);
	};
	const check = (forward: string[], inverse: string[] = []) =>
		Effect.runPromise(
			Effect.gen(function* () {
				const schema = yield* introspectWith(send);
				yield* checkSearch(
					send,
					forward,
					inverse,
					Effect.succeed(release),
					schema,
				);
			}),
		);
	return { check, requests };
}

describe("full-text migration preflight", () => {
	for (const version of ["surrealdb-3.3.5", "4.0.2-unverified", undefined]) {
		test(`checks both directions on ${version ?? "a query-only port"}`, async () => {
			const { check, requests } = fixture(version);
			await expect(check([next, fresh])).rejects.toThrow("Stage the analyzer");
			await expect(check([], [next, fresh])).rejects.toThrow(
				"Stage the analyzer",
			);
			expect(requests).toEqual([
				new Table("post archive"),
				new Table("post archive"),
			]);
		});
	}
	test("an existing populated index needs a new analyzer name even on 4.x", async () => {
		const { check } = fixture("surrealdb-4.0.2");
		await expect(
			check([
				"DEFINE ANALYZER OVERWRITE before TOKENIZERS BLANK FILTERS LOWERCASE;",
			]),
		).rejects.toThrow("Stage the analyzer");
	});
	test("a standalone switch between committed analyzers is safe from 3.1.6", async () => {
		await expect(fixture("surrealdb-3.0.5").check([fresh])).rejects.toThrow(
			"Stage the analyzer",
		);
		const { check, requests } = fixture("surrealdb-3.1.6+20260813.cfbaec4");
		await check([fresh]);
		expect(requests).toEqual([]);
	});
	test("a fresh analyzer and matching index are visible together on 4.x", async () => {
		const { check, requests } = fixture("surrealdb-4.0.2");
		await check([next, fresh]);
		expect(requests).toEqual([]);
	});
	test("an empty result admits the switch, a malformed result refuses it", async () => {
		await fixture("3.3.5", []).check([next, fresh]);
		await expect(fixture("3.3.5", {}).check([next, fresh])).rejects.toThrow(
			"Stage the analyzer",
		);
	});
	test("a comment cannot turn a normal index into an analyzer dependency", async () => {
		const { check, requests } = fixture("3.3.5");
		await check([
			next,
			"DEFINE INDEX words ON `post archive` FIELDS body COMMENT 'FULLTEXT ANALYZER next';",
		]);
		expect(requests).toEqual([]);
	});
});
