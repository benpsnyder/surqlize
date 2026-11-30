/**
 * `table.withFetch()`: a select fetches the relations its table names, through
 * the Promise API and `surqlize/effect`, and `.fetch()` / `.withoutFetch()`
 * add to them or drop them.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ManagedRuntime } from "effect";
import { BoundQuery, RecordId, Surreal } from "surrealdb";
import { orm, t, table } from "../../src";
import { orm as effectOrm } from "../../src/effect";
import {
	connectSurreal,
	useFreshDatabase as freshDatabase,
	onEngine,
	surrealLayer,
} from "../helpers/db";
import { withTestDb } from "./setup";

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

const SETUP = /* surql */ `
	CREATE organization:acme SET name = "Acme";
	CREATE user:ada SET name = "Ada", org = organization:acme;
	CREATE category:news SET label = "News";
	CREATE comment:one SET content = "Hello", author = user:ada, category = category:news;
`;

const ada = {
	id: new RecordId("user", "ada"),
	name: "Ada",
	org: { id: new RecordId("organization", "acme"), name: "Acme" },
};

describe("table.withFetch() on the Promise API", () => {
	const getTestDb = withTestDb({
		setup: async ({ surreal }) => {
			await surreal.query(SETUP);
		},
	});
	const db = () =>
		orm(getTestDb().surreal, organization, user, category, comment);

	test("a select fetches the table's relations, nested ones included", async () => {
		const [row] = await db().select("comment");
		expect(row?.author).toEqual(ada);
		expect(row?.author.org.name).toBe("Acme");
		// Not named by the table: a link.
		expect(row?.category).toEqual(new RecordId("category", "news"));
	});

	test("a select by record id fetches them too", async () => {
		const row = await db().select(new RecordId("comment", "one")).only();
		expect(row?.author.name).toBe("Ada");
	});

	test(".fetch() adds to the table's relations", async () => {
		const [row] = await db().select("comment").fetch("category");
		expect(row?.author.org.name).toBe("Acme");
		expect(row?.category).toEqual({
			id: new RecordId("category", "news"),
			label: "News",
		});
	});

	test(".withoutFetch() drops them, and .fetch() after it fetches again", async () => {
		const [plain] = await db().select("comment").withoutFetch();
		expect(plain?.author).toEqual(new RecordId("user", "ada"));

		const [some] = await db()
			.select("comment")
			.withoutFetch()
			.fetch("category");
		expect(some?.author).toEqual(new RecordId("user", "ada"));
		expect(some?.category).toEqual({
			id: new RecordId("category", "news"),
			label: "News",
		});
	});

	test(".where() filters on the stored link, and composes with the fetch", async () => {
		const rows = await db()
			.select("comment")
			.where((row) => row.author.eq(new RecordId("user", "ada")))
			.orderBy("content")
			.limit(5);
		expect(rows.map((row) => row.author.name)).toEqual(["Ada"]);
	});

	test("a projection gives what it projects", async () => {
		const rows = await db()
			.select("comment")
			.return((row) => ({ content: row.content }));
		expect(rows).toEqual([{ content: "Hello" }]);

		const authors = await db()
			.select("comment")
			.return((row) => ({ author: row.author }));
		expect(authors).toEqual([{ author: ada }]);
	});

	test("writes keep taking a record id", async () => {
		const [created] = await db()
			.create("comment", "two")
			.set({ content: "Again", author: new RecordId("user", "ada") });
		expect(created?.author).toEqual(new RecordId("user", "ada"));
		const row = await db().select(new RecordId("comment", "two")).only();
		expect(row?.author).toEqual(ada);
		await db().delete(new RecordId("comment", "two"));
	});

	test("a live query fetches them too", async () => {
		const sub = await db().live("comment");
		const received = new Promise<unknown>((resolve) => {
			const off = sub.subscribe((message) => {
				if (message.action !== "CREATE") return;
				off();
				resolve(message.value);
			});
		});
		await db()
			.create("comment", "live")
			.set({ content: "Live", author: new RecordId("user", "ada") });
		const value = (await received) as { author: typeof ada };
		expect(value.author).toEqual(ada);
		await sub.kill();
		await db().delete(new RecordId("comment", "live"));
	}, 15_000);

	test("a table without withFetch() fetches nothing", async () => {
		const [row] = await db().select("user");
		expect(row?.org).toEqual(new RecordId("organization", "acme"));
	});
});

describe("table.withFetch() on surqlize/effect", () => {
	const db = effectOrm(organization, user, category, comment);
	const makeRuntime = (namespace: string, database: string) =>
		ManagedRuntime.make(surrealLayer({ namespace, database }));
	let runtime: ReturnType<typeof makeRuntime>;
	let cleanup: () => Promise<void>;

	beforeAll(async () => {
		if (onEngine) {
			runtime = makeRuntime("with_fetch", "with_fetch");
			cleanup = () => runtime.dispose();
		} else {
			const admin = await connectSurreal();
			const { namespace, database } = await freshDatabase(admin, "with_fetch");
			runtime = makeRuntime(namespace, database);
			cleanup = async () => {
				await runtime.dispose();
				await admin.query(`REMOVE NAMESPACE ${namespace}`);
				await admin.close();
			};
		}
		await runtime.runPromise(
			Surreal.use((surreal) => surreal.query(new BoundQuery(SETUP))),
		);
	});

	afterAll(() => cleanup());

	test("a select fetches the table's relations", async () => {
		const rows = await runtime.runPromise(db.execute(db.select("comment")));
		expect(rows[0]?.author).toEqual(ada);
	});

	test(".fetch() adds to them and .withoutFetch() drops them", async () => {
		const [both] = await runtime.runPromise(
			db.execute(db.select("comment").fetch("category")),
		);
		expect(both?.author.org.name).toBe("Acme");
		expect(both?.category).toEqual({
			id: new RecordId("category", "news"),
			label: "News",
		});
		const [plain] = await runtime.runPromise(
			db.execute(db.select("comment").withoutFetch()),
		);
		expect(plain?.author).toEqual(new RecordId("user", "ada"));
	});
});
