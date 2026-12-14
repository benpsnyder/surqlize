import { describe, expect, test } from "bun:test";
import { BoundQuery, Database, GeometryPoint, Namespace } from "surrealdb";
import { fn, geo, orm, TypeParseError, t, table } from "../../src";
import { withTestDb } from "./setup";

const location = table("location", {
	point: t.point(),
});

describe("User-defined function integration tests", () => {
	const getTestDb = withTestDb({ perTest: true });

	describe("db.run()", () => {
		test("runs on the selected session even when the parent defines the same name", async () => {
			const { db, surreal } = getTestDb();
			const origin = fn("origin", [], t.string());
			await surreal.query('DEFINE FUNCTION fn::origin() { RETURN "parent"; };');
			const child = await surreal.fork();
			const name = `session_${crypto.randomUUID().replaceAll("-", "")}`;
			try {
				await child.query(`DEFINE NAMESPACE ${name}`);
				await child.use({ namespace: Namespace(name) });
				await child.query(`DEFINE DATABASE ${name}`);
				await child.use({
					namespace: Namespace(name),
					database: Database(name),
				});
				await child.query('DEFINE FUNCTION fn::origin() { RETURN "child"; };');
				expect(
					await orm(child).validated().withSignal(undefined).run(origin),
				).toBe("child");
				expect(await db.run(origin)).toBe("parent");
			} finally {
				await child.close();
				await surreal.query(`REMOVE NAMESPACE IF EXISTS ${name}`);
			}
		});

		test("runs a function with a single argument", async () => {
			const { db, surreal } = getTestDb();

			// Define the function in SurrealDB
			await surreal.query(`
				DEFINE FUNCTION fn::greet($name: string) {
					RETURN "Hello, " + $name;
				};
			`);

			const greet = fn("greet", [t.string()], t.string());
			const result = await db.run(greet, ["world"]);

			expect(result).toBe("Hello, world");
		});

		test("runs a function with multiple arguments", async () => {
			const { db, surreal } = getTestDb();

			await surreal.query(`
				DEFINE FUNCTION fn::add($a: number, $b: number) {
					RETURN $a + $b;
				};
			`);

			const add = fn("add", [t.number(), t.number()], t.number());
			const result = await db.run(add, [3, 7]);

			expect(result).toBe(10);
		});

		test("runs a function with no arguments", async () => {
			const { db, surreal } = getTestDb();

			await surreal.query(`
				DEFINE FUNCTION fn::get_pi() {
					RETURN 3.14;
				};
			`);

			const getPi = fn("get_pi", [], t.number());
			const result = await db.run(getPi);

			expect(result).toBe(3.14);
		});

		test("runs a function that returns an object", async () => {
			const { db, surreal } = getTestDb();

			await surreal.query(`
				DEFINE FUNCTION fn::make_pair($key: string, $val: string) {
					RETURN { key: $key, val: $val };
				};
			`);

			const makePair = fn(
				"make_pair",
				[t.string(), t.string()],
				t.object({ key: t.string(), val: t.string() }),
			);

			const result = await db.run(makePair, ["name", "Alice"]);

			expect(result.key).toBe("name");
			expect(result.val).toBe("Alice");
		});
	});

	describe("fn() in queries", () => {
		test("uses a function in a return projection", async () => {
			const { db, surreal } = getTestDb();

			await surreal.query(`
				DEFINE FUNCTION fn::shout($text: string) {
					RETURN string::uppercase($text);
				};

				CREATE user:alice SET
					name = { first: "Alice", last: "Smith" },
					age = 30,
					email = "alice@example.com",
					created = time::now(),
					updated = time::now();
			`);

			const shout = fn("shout", [t.string()], t.string());

			const result = await db
				.select("user")
				.return((u) => ({
					loud_email: shout(u, u.email),
				}))
				.execute();

			expect(result).toHaveLength(1);
			expect(result[0]!.loud_email).toBe("ALICE@EXAMPLE.COM");
		});

		test("uses a function in a WHERE clause to filter results", async () => {
			const { db, surreal } = getTestDb();

			await surreal.query(`
				DEFINE FUNCTION fn::is_adult($age: number) {
					RETURN $age >= 18;
				};

				CREATE user:alice SET
					name = { first: "Alice", last: "Smith" },
					age = 30,
					email = "alice@example.com",
					created = time::now(),
					updated = time::now();

				CREATE user:bob SET
					name = { first: "Bob", last: "Jones" },
					age = 12,
					email = "bob@example.com",
					created = time::now(),
					updated = time::now();

				CREATE user:charlie SET
					name = { first: "Charlie", last: "Brown" },
					age = 25,
					email = "charlie@example.com",
					created = time::now(),
					updated = time::now();
			`);

			const isAdult = fn("is_adult", [t.number()], t.bool());

			const result = await db
				.select("user")
				.where((u) => isAdult(u, u.age))
				.execute();

			expect(result).toHaveLength(2);
			const names = result.map((r) => r.name.first).sort();
			expect(names).toEqual(["Alice", "Charlie"]);
		});
	});

	describe("geo.distance()", () => {
		test("executes native and coordinate tuple point distances", async () => {
			const { surreal } = getTestDb();
			const db = orm(surreal, location);
			const origin = new GeometryPoint([12.5, 41.9]);

			await db.create("location", "rome").set({ point: origin }).execute();

			const result = await db
				.select("location")
				.return((loc) => ({
					native: geo.distance(loc.point, origin),
					tuple: geo.distance(loc.point, [12.5, 41.95]),
				}))
				.execute();

			expect(result).toHaveLength(1);
			expect(result[0]!.native).toBe(0);
			expect(result[0]!.tuple).toBeGreaterThan(5000);
			expect(result[0]!.tuple).toBeLessThan(6000);
		});
	});

	describe("function calls in transactions", () => {
		test("a bound query sees staged writes and rolls back the function's write", async () => {
			const { db, surreal } = getTestDb();
			await surreal.query(`
				DEFINE TABLE marker SCHEMALESS;
				DEFINE FUNCTION fn::copy_marker($label: string) {
					LET $stagedName = (SELECT VALUE label FROM ONLY marker:source);
					CREATE marker:target SET label = $label + $stagedName;
					RETURN $stagedName;
				};
			`);
			const observer = await surreal.fork();
			try {
				const cancel = new Error("cancel copy");
				await expect(
					db.transaction(async (tx) => {
						await tx.surreal.query("CREATE marker:source SET label = 'staged'");
						const call = new BoundQuery("RETURN fn::copy_marker($label)", {
							label: "copy:",
						});
						expect(await tx.surreal.query(call)).toEqual(["staged"]);
						expect(
							await tx.surreal.query(
								"SELECT VALUE label FROM ONLY marker:target",
							),
						).toEqual(["copy:staged"]);
						expect(await observer.query("SELECT * FROM marker")).toEqual([[]]);
						throw cancel;
					}),
				).rejects.toBe(cancel);
				expect(await observer.query("SELECT * FROM marker")).toEqual([[]]);
			} finally {
				await observer.close();
			}
		});
	});

	describe("db.run() error handling", () => {
		test("throws TypeParseError when return type does not match schema", async () => {
			const { db, surreal } = getTestDb();

			// Function returns a string, but we declare the schema as t.number()
			await surreal.query(`
				DEFINE FUNCTION fn::returns_string() {
					RETURN "i am a string";
				};
			`);

			const wrongType = fn("returns_string", [], t.number());

			try {
				await db.run(wrongType);
				// Should not reach here
				expect(true).toBe(false);
			} catch (err) {
				expect(err).toBeInstanceOf(TypeParseError);
			}
		});
	});
});
