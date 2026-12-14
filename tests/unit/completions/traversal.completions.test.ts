import { describe } from "bun:test";
import { completionTests } from "./harness";

const SCHEMA = `
import { ANY, edge, orm, t, table } from "./src";
import { RecordId } from "surrealdb";
import type { testClient } from "./tests/unit/client";

const user = table("user", { name: t.string(), age: t.number() });
const post = table("post", { title: t.string() });
const tag = table("tag", { label: t.string() });
const topic = table("topic", { name: t.string() });
const authored = edge("user", "authored", "post", { created: t.date() });
const tagged = edge("post", "tagged", "tag", {});
// A polymorphic edge: in ∈ {post, user}, out ∈ {tag, topic}.
const mentioned = edge(["post", "user"], "mentioned", ["tag", "topic"], {});

declare const client: Awaited<ReturnType<typeof testClient>>;
const db = orm(client, user, post, tag, topic, authored, tagged, mentioned);
void [db, ANY, RecordId];
`;

const check = completionTests(SCHEMA);

describe("graph traversal autocomplete", () => {
	check(
		"out from a record suggests its outgoing edges",
		`db.value(new RecordId("user", "x")).out("|")`,
		(suggestions) => {
			suggestions.toSuggest("authored").notToSuggest("tagged", "post", "user");
		},
	);

	check(
		"out from a different table suggests that table's edges",
		`db.value(new RecordId("post", "x")).out("|")`,
		(suggestions) => {
			suggestions.toSuggest("tagged").notToSuggest("authored");
		},
	);

	check(
		"out after an edge step suggests the edge's target table",
		`db.value(new RecordId("user", "x")).out("authored").out("|")`,
		(suggestions) => {
			suggestions.toSuggest("post").notToSuggest("authored", "tagged");
		},
	);

	check(
		"multi-hop traversal narrows at each step",
		`db.value(new RecordId("user", "x")).out("authored").out("post").out("|")`,
		(suggestions) => {
			suggestions.toSuggest("tagged").notToSuggest("authored");
		},
	);

	check(
		"in suggests incoming edges",
		`db.value(new RecordId("post", "x")).in("|")`,
		(suggestions) => {
			suggestions.toSuggest("authored").notToSuggest("tagged");
		},
	);

	check(
		"both suggests outgoing and incoming edges",
		`db.value(new RecordId("post", "x")).both("|")`,
		(suggestions) => {
			suggestions.toSuggest("authored", "tagged");
		},
	);

	check(
		"the injected segment factory suggests reachable edges",
		`db.value(new RecordId("user", "x")).out((g) => g("|"))`,
		(suggestions) => {
			// The factory `g` passed into the callback is bound to the current step,
			// so it suggests only the reachable out-edges — not every table, the way
			// the old ORM-bound `g.with(db)` helper did.
			suggestions.toSuggest("authored").notToSuggest("tagged", "post", "user");
		},
	);

	check(
		"row-level traversal in a projection suggests edges",
		`db.select("user").return((u) => ({ p: u.id.out("|") }))`,
		(suggestions) => {
			suggestions.toSuggest("authored");
		},
	);

	check(
		"a multi-source edge is reachable from each of its source tables",
		[
			`db.value(new RecordId("post", "x")).out("|")`,
			`db.value(new RecordId("user", "x")).out("|")`,
		],
		(suggestions) => {
			// `mentioned` has in ∈ {post, user}, so out() from either suggests it.
			suggestions.toSuggest("mentioned");
		},
	);

	check(
		"a multi-source edge is NOT reachable from a non-source table",
		`db.value(new RecordId("tag", "x")).out("|")`,
		(suggestions) => {
			// `tag` is not in {post, user}, so it must not offer `mentioned` — this is
			// what proves `From` inferred as the union and was not widened to `string`
			// (a widened `From` would suggest the edge from every table).
			suggestions.notToSuggest("mentioned", "authored", "tagged");
		},
	);

	check(
		"a multi-target edge lands on each of its target tables",
		`db.value(new RecordId("post", "x")).out("mentioned").out("|")`,
		(suggestions) => {
			// out("mentioned") lands on the edge; stepping out suggests both targets.
			suggestions.toSuggest("tag", "topic");
		},
	);

	check(
		"a multi-target edge is an incoming edge for each target table",
		[
			`db.value(new RecordId("tag", "x")).in("|")`,
			`db.value(new RecordId("topic", "x")).in("|")`,
		],
		(suggestions) => {
			suggestions.toSuggest("mentioned");
		},
	);
});
