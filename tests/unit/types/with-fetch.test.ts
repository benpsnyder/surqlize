import { describe, expect, test } from "bun:test";
import type { Effect } from "effect";
import { orm, t, table } from "surqlize";
import { orm as effectOrm } from "surqlize/effect";
import type { RecordId } from "surrealdb";
import { testClient } from "../client";

const client = await testClient();

/**
 * Compile-time assertions for `table.withFetch()`: a select's row has the
 * table's relations fetched, `.fetch()` adds to them, `.withoutFetch()` drops
 * them, and writes keep taking record ids. `tsc` fails on any mismatch; each
 * test checks the SurrealQL alongside.
 */

type Equal<A, B> =
	(<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2
		? true
		: false;
const assertType = <T extends true>() => undefined as unknown as T;

const organization = table("organization", { name: t.string() });
const user = table("user", {
	name: t.string(),
	org: t.record("organization"),
});
const category = table("category", { label: t.string() });
const comment = table("comment", {
	content: t.string(),
	author: t.record("user"),
	category: t.option(t.record("category")),
}).withFetch("author", "author.org");

const db = orm(client, organization, user, category, comment);

type Ada = {
	id: RecordId<"user">;
	name: string;
	org: { id: RecordId<"organization">; name: string };
};

describe("withFetch() row types", () => {
	test("a select's row has the table's relations fetched", () => {
		const query = db.select("comment");
		type Row = (typeof query)["entry"]["infer"];
		assertType<Equal<Row["author"], Ada>>();
		assertType<Equal<Row["category"], RecordId<"category"> | undefined>>();
		assertType<Equal<Row["content"], string>>();
		// @ts-expect-error the author is fetched, not a record id
		const id: RecordId<"user"> = {} as Row["author"];
		void id;

		expect(query.toString()).toContain("FETCH author, author.org");
	});

	test("the result of a select by record id is fetched too", () => {
		const query = db.select("comment", "one").only();
		type Row = NonNullable<Awaited<typeof query>>;
		assertType<Equal<Row["author"], Ada>>();
	});

	test(".fetch() adds to the table's relations", () => {
		const query = db.select("comment").fetch("category");
		type Row = (typeof query)["entry"]["infer"];
		assertType<Equal<Row["author"], Ada>>();
		assertType<
			Equal<
				Row["category"],
				{ id: RecordId<"category">; label: string } | undefined
			>
		>();

		expect(query.toString()).toContain("FETCH author, author.org, category");
	});

	test(".withoutFetch() drops them, and a later .fetch() fetches again", () => {
		const plain = db.select("comment").withoutFetch();
		type Plain = (typeof plain)["entry"]["infer"];
		assertType<Equal<Plain["author"], RecordId<"user">>>();
		expect(plain.toString()).not.toContain("FETCH");

		const some = db.select("comment").withoutFetch().fetch("category");
		type Some = (typeof some)["entry"]["infer"];
		assertType<Equal<Some["author"], RecordId<"user">>>();
		assertType<
			Equal<
				Some["category"],
				{ id: RecordId<"category">; label: string } | undefined
			>
		>();
		expect(some.toString()).toContain("FETCH category");
		expect(some.toString()).not.toContain("author");
	});

	test(".withoutFetch() after .return() or .split() is refused", () => {
		expect(() =>
			db
				.select("comment")
				.return((row) => ({ content: row.content }))
				.withoutFetch(),
		).toThrow("withoutFetch() must come before return() and split()");
	});

	test("a projection gives what it projects", () => {
		const query = db
			.select("comment")
			.return((row) => ({ content: row.content, author: row.author }));
		type Row = (typeof query)["entry"]["infer"];
		assertType<Equal<Row, { content: string; author: Ada }>>();
	});

	test(".where() sees the stored link", () => {
		const query = db
			.select("comment")
			.where((row) => row.author.eq({} as RecordId<"user">));
		expect(query.toString()).toMatch(/WHERE .*author = .* FETCH author/);
	});

	test("writes keep taking a record id", () => {
		const query = db.create("comment").set({
			content: "Hello",
			author: {} as RecordId<"user">,
		});
		expect(query.toString()).toContain("CREATE");
		expect(query.toString()).not.toContain("FETCH");
		db.create("comment").set({
			content: "Hello",
			// @ts-expect-error a write takes the author's record id
			author: { name: "Ada" },
		});
	});

	test("a live query's value has them fetched", () => {
		const live = db.live("comment");
		type Value = (typeof live)["entry"]["infer"];
		assertType<Equal<Value["author"], Ada>>();
		const more = db.live("comment").fetch("category");
		type More = (typeof more)["entry"]["infer"];
		assertType<Equal<More["author"], Ada>>();
		expect(more.toString()).toContain("FETCH author, author.org, category");
	});

	test("a table without withFetch() is as it was", () => {
		const query = db.select("user");
		type Row = (typeof query)["entry"]["infer"];
		assertType<Equal<Row["org"], RecordId<"organization">>>();
		assertType<Equal<(typeof query)["entry"], (typeof user)["schema"]>>();
		expect(query.toString()).not.toContain("FETCH");
	});

	test("the mark survives the table's other modifiers", () => {
		const commented = comment
			.comment("a comment")
			.computed("loud", t.string(), (row) => row.content);
		const other = orm(client, organization, user, category, commented);
		const query = other.select("comment");
		type Row = (typeof query)["entry"]["infer"];
		assertType<Equal<Row["author"], Ada>>();
		expect(query.toString()).toContain("FETCH author, author.org");
	});

	test("surqlize/effect types the select's success the same way", () => {
		const edb = effectOrm(organization, user, category, comment);
		const effect = edb.execute(edb.select("comment"));
		type Rows = Effect.Success<typeof effect>;
		assertType<Equal<Rows[number]["author"], Ada>>();
	});
});
