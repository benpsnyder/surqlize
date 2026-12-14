import { describe } from "bun:test";
import { completionTests } from "./harness";

const SCHEMA = `
import { edge, orm, t, table } from "./src";
import { RecordId } from "surrealdb";
import type { testClient } from "./tests/unit/client";

const user = table("user", { name: t.string() });
const post = table("post", { title: t.string() });
const authored = edge("user", "authored", "post", {});

declare const client: Awaited<ReturnType<typeof testClient>>;
const db = orm(client, user, post, authored);
void [db, RecordId];
`;

const check = completionTests(SCHEMA);

describe("table-name autocomplete on query builders", () => {
	const tables = ["user", "post", "authored"];

	check("select suggests every table", `db.select("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check("create suggests every table", `db.create("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check("insert suggests every table", `db.insert("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check("update suggests every table", `db.update("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check("delete suggests every table", `db.delete("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check("upsert suggests every table", `db.upsert("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check("live suggests every table", `db.live("|")`, (suggestions) => {
		suggestions.toSuggestExactly(...tables);
	});

	check(
		"relate suggests the edge name",
		`db.relate("|", new RecordId("user", "a"), new RecordId("post", "b"))`,
		(suggestions) => {
			suggestions.toSuggest("authored");
		},
	);
});
