import { describe } from "bun:test";
import { completionTests } from "./harness";

const SCHEMA = `
import { orm, t, table } from "./src";
import type { testClient } from "./tests/unit/client";

const designer = table("designer", { displayName: t.string() });
const product = table("product", {
	designer: t.record("designer"),
	createdAt: t.date(),
});
const user = table("user", {
	name: t.object({ first: t.string(), last: t.string() }),
	age: t.number(),
	favourite: t.record("product"),
	carts: t.array(t.object({ total: t.number(), label: t.string() })),
	coupons: t.option(t.array(t.string())),
});
const post = table("post", { title: t.string() });

declare const client: Awaited<ReturnType<typeof testClient>>;
const db = orm(client, designer, product, user, post);
void [db];
`;

const check = completionTests(SCHEMA);

describe("field-name autocomplete", () => {
	check(
		"a projection row exposes the table's fields",
		`db.select("user").return((row) => ({ x: row.| }))`,
		(suggestions) => {
			suggestions.toSuggest("name", "age").notToSuggest("title");
		},
	);

	check(
		"a nested object field exposes its subfields",
		`db.select("user").return((row) => ({ x: row.name.| }))`,
		(suggestions) => {
			suggestions.toSuggest("first", "last").notToSuggest("age");
		},
	);

	check(
		"a where callback row exposes the table's fields",
		`db.select("user").where((row) => row.|)`,
		(suggestions) => {
			suggestions.toSuggest("name", "age");
		},
	);

	check(
		"groupBy suggests field names",
		`db.select("user").groupBy("|")`,
		(suggestions) => {
			suggestions.toSuggest("name", "age");
		},
	);

	check(
		"orderBy suggests field names",
		`db.select("user").orderBy("|")`,
		(suggestions) => {
			suggestions.toSuggest("name", "age");
		},
	);

	check(
		"insert fields() suggests field names",
		`db.insert("user").fields(["|"])`,
		(suggestions) => {
			suggestions.toSuggest("name", "age");
		},
	);

	check(
		"update unset() suggests field names",
		`db.update("user").unset(["|"])`,
		(suggestions) => {
			suggestions.toSuggest("name", "age");
		},
	);

	// ─── #37 — record-link field access ──────────────────────────────────────

	check(
		"a record-link field exposes the linked table's fields",
		`db.select("user").where((row) => row.favourite.|)`,
		(suggestions) => {
			suggestions
				.toSuggest("designer", "createdAt")
				.notToSuggest("name", "age");
		},
	);

	check(
		"chained record links expose the deeper table's fields",
		`db.select("user").where((row) => row.favourite.designer.|)`,
		(suggestions) => {
			suggestions.toSuggest("displayName");
		},
	);

	// ─── #36 — array element access ──────────────────────────────────────────

	check(
		"an array field offers element accessors",
		`db.select("user").where((row) => row.carts.|)`,
		(suggestions) => {
			suggestions.toSuggest("at", "len");
		},
	);

	check(
		"a bracket-indexed array element exposes its object fields",
		`db.select("user").where((row) => row.carts[0].|)`,
		(suggestions) => {
			suggestions.toSuggest("total", "label").notToSuggest("name");
		},
	);

	check(
		"an .at(index) array element exposes its object fields",
		`db.select("user").where((row) => row.carts.at(0).|)`,
		(suggestions) => {
			suggestions.toSuggest("total", "label");
		},
	);

	// ─── #39 — row.extend({ … }) ─────────────────────────────────────────────

	check(
		"the projection row offers .extend",
		`db.select("user").return((row) => row.|)`,
		(suggestions) => {
			suggestions.toSuggest("extend");
		},
	);

	check(
		"fields stay suggestable inside an extend({ … }) computed value",
		`db.select("user").return((row) => row.extend({ x: row.| }))`,
		(suggestions) => {
			suggestions.toSuggest("name", "age");
		},
	);

	// ─── option<T> accessors ─────────────────────────────────────────────────

	check(
		"an option field offers unwrap / unwrapOr / isNone / isSome",
		`db.select("user").where((row) => row.coupons.|)`,
		(suggestions) => {
			suggestions.toSuggest("unwrap", "unwrapOr", "isNone", "isSome");
		},
	);

	check(
		"unwrap() exposes the inner array's methods",
		`db.select("user").where((row) => row.coupons.unwrap().|)`,
		(suggestions) => {
			suggestions.toSuggest("at", "len");
		},
	);
});
