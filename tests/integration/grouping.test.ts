import { describe, expect, test } from "bun:test";
import { count, math, orm, t, table, type_ } from "../../src";
import { seedTestData } from "../helpers/db";
import { withTestDb } from "./setup";

const article = table("article", {
	title: t.string(),
	author: t.string(),
	tags: t.array(t.string()),
	rating: t.number(),
});

// The seeded user table (see seedTestData), so the README's user examples run.
const user = table("user", {
	name: t.object({ first: t.string(), last: t.string() }),
	age: t.number(),
	email: t.string(),
	created: t.date(),
	updated: t.date(),
});

describe("GROUP BY, GROUP ALL and SPLIT with return()", () => {
	const getTestDb = withTestDb({
		setup: async ({ surreal }) => {
			await seedTestData(surreal);
			await surreal.query(`
				CREATE article:1 SET title = "A", author = "ann", tags = ["x", "y"], rating = 4;
				CREATE article:2 SET title = "B", author = "ann", tags = ["y"], rating = 2;
				CREATE article:3 SET title = "C", author = "bob", tags = ["z"], rating = 5;
			`);
		},
	});

	describe("GROUP ALL", () => {
		test("aggregate projections (README example) execute", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			// The README example, against the seeded user table (ages 30, 25, 35).
			const [stats] = await db
				.select("user")
				.groupAll()
				.return((user) => ({
					total: count(user),
					adults: count(user, user.age.gte(18)),
					avgAge: math.mean(user.age),
					totalAge: math.sum(user.age),
					maxAge: math.max(user.age),
				}))
				.execute();

			expect(stats).toEqual({
				total: 3,
				adults: 3,
				avgAge: 30,
				totalAge: 90,
				maxAge: 35,
			});
		});

		test("a single aggregate returns a scalar", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const counts = await db
				.select("article")
				.groupAll()
				.return((a) => count(a))
				.execute();
			expect(counts).toEqual([3]);
		});

		test("a filtered single aggregate returns a scalar", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const means = await db
				.select("article")
				.where((a) => a.author.eq("ann"))
				.groupAll()
				.return((a) => math.mean(a.rating))
				.execute();
			expect(means).toEqual([3]);
		});
	});

	describe("GROUP BY", () => {
		test("groups with aggregates", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const rows = await db
				.select("article")
				.groupBy("author")
				.return((a) => ({
					author: a.author,
					posts: count(a),
					avgRating: math.mean(a.rating),
				}))
				.execute();

			const byAuthor = Object.fromEntries(rows.map((r) => [r.author, r]));
			expect(byAuthor.ann).toEqual({ author: "ann", posts: 2, avgRating: 3 });
			expect(byAuthor.bob).toEqual({ author: "bob", posts: 1, avgRating: 5 });
		});

		test("a grouped key can be selected under an alias", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const rows = await db
				.select("article")
				.groupBy("author")
				.return((a) => ({ writer: a.author, posts: count(a) }))
				.execute();

			const byWriter = Object.fromEntries(rows.map((r) => [r.writer, r.posts]));
			expect(byWriter).toEqual({ ann: 2, bob: 1 });
		});

		test("groups with a WHERE clause", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const rows = await db
				.select("article")
				.where((a) => a.rating.gte(3))
				.groupBy("author")
				.return((a) => ({ author: a.author, posts: count(a) }))
				.execute();
			expect(rows).toEqual([
				{ author: "ann", posts: 1 },
				{ author: "bob", posts: 1 },
			]);
		});
	});

	describe("SPLIT", () => {
		test("splits an array field into one row per element", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const rows = await db
				.select("article")
				.split("tags")
				.return((a) => ({ tag: a.tags, title: a.title }))
				.execute();

			const pairs = rows.map((r) => `${r.tag}:${r.title}`).sort();
			expect(pairs).toEqual(["x:A", "y:A", "y:B", "z:C"]);
		});

		test("splits with no projection, each row holding one element", async () => {
			const { surreal } = getTestDb();
			const articles = orm(surreal, article, user);
			const rows = await articles.select("article").split("tags").execute();

			// The field is typed as its element, so it parses as a string.
			expect(rows.map((r) => r.tags).sort()).toEqual(["x", "y", "y", "z"]);
		});

		test("splits after a WHERE clause", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const rows = await db
				.select("article")
				.where((a) => a.rating.gte(4))
				.split("tags")
				.return((a) => ({ tag: a.tags }))
				.execute();

			expect(rows.map((r) => r.tag).sort()).toEqual(["x", "y", "z"]);
		});

		test("orders split rows by an expression, sorting through a hoisted alias that is dropped from the rows", async () => {
			const { surreal } = getTestDb();
			const articles = orm(surreal, article, user);
			const rows = await articles
				.select("article")
				.split("tags")
				.orderBy((a) => type_.float(a.rating), "ASC")
				.execute();

			// Ratings are 4, 4, 2 and 5 across the split rows: B first, then A twice, then C.
			expect(rows.map((r) => r.title)).toEqual(["B", "A", "A", "C"]);
			expect(rows.every((r) => !("__order_0" in r))).toBe(true);
		});

		test("a prepared split filters whole arrays and orders elements before paging", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, article, user);
			const query = db
				.select("article")
				.split("tags")
				.where((a) => a.tags.contains("x"))
				.orderBy("tags", "DESC")
				.return((a) => ({ tag: a.tags, title: a.title }));
			const prepared = query.prepare();
			const [rows] = await surreal.query(prepared, {
				decoder: prepared.decoder,
			});
			expect(rows).toEqual([
				{ tag: "y", title: "A" },
				{ tag: "x", title: "A" },
			]);
			expect(await db.execute(query.limit(1).start(1).statement())).toEqual([
				{ tag: "x", title: "A" },
			]);
		});

		test("empty arrays contribute no elements and equal sort keys keep all occurrences", async () => {
			const { surreal } = getTestDb();
			const note = table("split_note", {
				title: t.string(),
				tags: t.array(t.string()),
				rating: t.number(),
				__order_0: t.string(),
			});
			await surreal.query(
				`
				CREATE split_note:1 SET title = "A", tags = ["y", "", "y"], rating = 2, __order_0 = "stored";
				CREATE split_note:2 SET title = "B", tags = [], rating = 1, __order_0 = "stored";
				CREATE split_note:3 SET title = "C", tags = ["x"], rating = 2, __order_0 = "stored";
			`,
			);
			const db = orm(surreal, note);
			const query = db
				.select("split_note")
				.split("tags")
				.orderBy((a) => type_.float(a.rating), "ASC")
				.orderBy("title", "DESC")
				.orderBy("tags", "ASC");
			const selected = query.return((a) => ({ tag: a.tags, name: a.title }));
			const expected = [
				{ name: "C", tag: "x" },
				{ name: "A", tag: "" },
				{ name: "A", tag: "y" },
				{ name: "A", tag: "y" },
			];
			const [raw] = await surreal.query(selected.prepare());
			expect(raw).toEqual(expected);
			expect(await selected.execute()).toEqual(expected);
			const all = await query.execute();
			expect(all.map((r) => r.tags)).toEqual(["x", "", "y", "y"]);
			expect(all.every((r) => r.__order_0 === "stored")).toBe(true);
			expect(
				await query
					.return((a) => ({ __order_0_: a.tags }))
					.limit(1)
					.only()
					.execute(),
			).toEqual({ __order_0_: "x" });
			expect(
				await db
					.select("split_note")
					.where((a) => a.title.eq("B"))
					.split("tags")
					.return((a) => a.tags)
					.execute(),
			).toEqual([]);
		});

		test("two split fields produce the product under their final aliases", async () => {
			const { surreal } = getTestDb();
			const item = table("item", {
				tags: t.array(t.string()),
				scores: t.array(t.number()),
			});
			await surreal.query(
				`
				CREATE item:1 SET tags = ["a", "b"], scores = [2,1];
				CREATE item:2 SET tags = [], scores = [3];
				CREATE item:3 SET tags = ["c"], scores = [];
			`,
			);
			const db = orm(surreal, item);
			const rows = await db
				.select("item")
				.split("tags", "scores")
				.orderBy("tags")
				.orderBy("scores")
				.return((a) => ({ label: a.tags, score: a.scores }))
				.execute();
			expect(rows).toEqual([
				{ label: "a", score: 1 },
				{ label: "a", score: 2 },
				{ label: "b", score: 1 },
				{ label: "b", score: 2 },
			]);
		});
	});
});
