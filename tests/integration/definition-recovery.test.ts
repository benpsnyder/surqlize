import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { RecordId } from "surrealdb";
import { orm, t, table } from "../../src";
import { Migrator } from "../../src/migrate";
import { introspect } from "../../src/migrator/introspect";
import { applied, migrate, plan, rollback } from "../../src/migrator/migrate";
import {
	access,
	analyzer,
	config,
	param,
	sequence,
	storedFunction,
} from "../../src/schema/ddl/entities";
import { withTestDb } from "./setup";

describe("Reversing changed definitions", () => {
	const fixture = withTestDb({ perTest: true });
	const counter = () => sequence("invoice_no", { batch: 1, start: 10 });
	const issue = async () => {
		const [n] = await fixture().surreal.query(
			"RETURN sequence::nextval('invoice_no')",
			{ decoder: Schema.Tuple([Schema.Number]) },
		);
		return n;
	};
	test("a no-op, a failed migration and an unrelated rollback preserve issued numbers", async () => {
		const { surreal } = fixture();
		const first = [counter(), param("limit_x", { value: "1" })];
		await migrate(surreal, first);
		const values = [await issue()];
		expect(await migrate(surreal, first)).toBeNull();
		values.push(await issue());
		await expect(
			migrate(surreal, [
				...first,
				storedFunction("bad", { body: "RETURN 1 + ;" }),
			]),
		).rejects.toThrow();
		values.push(await issue());
		await migrate(surreal, [counter(), param("limit_x", { value: "2" })]);
		await surreal.runEffect(Migrator.rollback());
		values.push(await issue());
		expect(values).toEqual([10, 11, 12, 13]);
		expect((await plan(surreal, first)).up).toEqual([]);
		expect(await applied(surreal)).toHaveLength(1);
	});

	test("planning cannot reset, remove or rename an existing sequence", async () => {
		const { surreal } = fixture();
		const keep = sequence("keep");
		await migrate(surreal, [keep, counter()]);
		expect(await issue()).toBe(10);
		for (const next of [
			[keep, sequence("invoice_no", { batch: 2, start: 10 })],
			[keep, sequence("invoice_no", { batch: 1, start: 2 })],
			[keep, sequence("renamed", { previousNames: ["invoice_no"] })],
		])
			await expect(plan(surreal, next)).rejects.toThrow(/sequence.*counter/i);
		await expect(
			migrate(surreal, [keep], { removeMissing: true }),
		).rejects.toThrow(/sequence.*counter/i);
		expect(await issue()).toBe(11);
		expect((await plan(surreal, [keep, counter()])).up).toEqual([]);
	});
	test("rollback stops before touching any definition if it would drop a counter", async () => {
		const { surreal } = fixture();
		await migrate(surreal, [counter(), param("limit_x", { value: "1" })]);
		expect(await issue()).toBe(10);
		await expect(rollback(surreal)).rejects.toThrow(/sequence.*counter/i);
		expect(await issue()).toBe(11);
		expect((await introspect(surreal)).entities.param.limit_x).toBeDefined();
		expect(await applied(surreal)).toHaveLength(1);
	});

	const definitions = (revised: boolean) => {
		const grant = revised ? "NONE" : "FULL";
		return [
			table("entry", { n: t.int() })
				.permissions(revised ? "FOR create FULL" : "FOR select FULL")
				.event("changed", {
					on: "UPDATE",
					body: revised ? "RETURN 2" : "RETURN 1",
				}),
			analyzer("word", { tokenizers: [revised ? "CLASS" : "BLANK"] }),
			storedFunction("probe", { body: "RETURN 1", permissions: grant }),
			config("API", { permissions: grant }),
			config("GRAPHQL", { tables: revised ? "NONE" : "AUTO" }),
			access("grant_x", {
				type: "BEARER",
				for: "USER",
				duration: { grant: revised ? "2h" : "1h" },
			}),
		];
	};
	async function catalog() {
		const { tables, entities } = await introspect(fixture().surreal);
		return {
			definition: tables.entry?.definition,
			events: tables.entry?.events,
			entities,
		};
	}
	test("restore in-place changes, actual grants, config keywords and rows", async () => {
		const { surreal } = fixture();
		const before = definitions(false),
			next = definitions(true);
		await migrate(surreal, before);
		await surreal.query("CREATE entry:one SET n=42");
		const prior = await catalog();
		const changes = await plan(surreal, next);
		expect(
			changes.up.some((s) => s.startsWith("DEFINE FUNCTION OVERWRITE")),
		).toBe(true);
		expect(changes.up).toContain(
			"DEFINE CONFIG OVERWRITE API PERMISSIONS NONE;",
		);
		await migrate(surreal, next, {}, changes);
		expect((await plan(surreal, next)).up).toEqual([]);
		await rollback(surreal);
		expect(await catalog()).toEqual(prior);
		expect((await plan(surreal, before)).up).toEqual([]);
		expect(await surreal.query("SELECT VALUE n FROM ONLY entry:one")).toEqual([
			42,
		]);
	});
	test("field permissions do not acquire a fourth operation", async () => {
		const { surreal } = fixture();
		const schema = [
			table("entry", {
				n: t.int().permissions("FOR create, update, select NONE"),
			}),
		];
		await migrate(surreal, schema);
		expect((await plan(surreal, schema)).up).toEqual([]);
	});
	test("a same-batch lookup keeps the id and a sorted projection exposes no aliases", async () => {
		const { surreal } = fixture();
		const item = table("entry", { n: t.int(), label: t.string() });
		const db = orm(surreal, item);
		await surreal.query(
			"DEFINE TABLE entry SCHEMALESS; CREATE entry:first SET n=1, label='a';",
		);
		const id = new RecordId("entry", "second");
		const [created, byId, byKey] = await db.batch(
			db.create("entry", "second").content({ n: 2, label: "b" }),
			db.select(id),
			db.select("entry", "second"),
		);
		expect([created[0]?.id, byId[0]?.id, byKey[0]?.id]).toEqual([id, id, id]);
		const visible = await db
			.select("entry")
			.orderBy("n", "DESC")
			.return((row) => ({ only: row.label }));
		expect(visible).toEqual([{ only: "b" }, { only: "a" }]);
	});
});
