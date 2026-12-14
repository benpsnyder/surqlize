import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { orm, t, table } from "surqlize";
import { RecordId, Surreal, Table, ThrownError } from "surrealdb";

assert.equal(
	JSON.parse(
		readFileSync(
			new URL("./node_modules/surqlize/package.json", import.meta.url),
			"utf8",
		),
	).version,
	"0.1.0",
);
assert.equal(
	JSON.parse(
		readFileSync(
			new URL("./node_modules/surrealdb/package.json", import.meta.url),
			"utf8",
		),
	).version,
	"2.2.2",
);
const url = process.env.SURREAL_URL;
assert(url && /^ws:\/\/127\.0\.0\.1:[0-9]+\/rpc$/u.test(url));
const person = table("person", {
	name: t.string(),
	age: t.number(),
	city: t.string(),
});
const client = new Surreal();
try {
	await client.connect(url);
	await client.signin({ username: "root", password: "root" });
	await client.use({ namespace: "app", database: "main" });
	const db = orm(client, person);
	const id = new RecordId("person", "prior");
	if (process.argv.includes("--seed")) {
		const changed = Promise.withResolvers();
		const live = await client.live(new Table("person"));
		const unsubscribe = live.subscribe((message) => {
			if (message.recordId?.equals(id)) changed.resolve(message.action);
		});
		try {
			await db
				.create("person", "prior")
				.content({ name: "Previous", city: "Leeds", age: 12 });
			assert.equal(await changed.promise, "CREATE");
		} finally {
			unsubscribe();
			await live.kill();
		}
		const cancel = await db.transaction();
		try {
			await cancel.update("person", "prior").set({ city: "Uncommitted" });
		} finally {
			await cancel.cancel();
		}
		const request = client
			.query("RETURN 1")
			.requestTimeout(5000)
			.signal(AbortSignal.timeout(5000));
		assert.deepEqual(await request, [1]);
		await assert.rejects(
			async () => await client.query("THROW 'legacy failure'"),
			ThrownError,
		);
	}
	const rows = await db.select("person", "prior");
	assert.equal(rows.length, 1);
	assert(rows[0]);
	assert(rows[0].id.equals(id));
	assert.equal(rows[0].name, "Previous");
	assert.equal(rows[0].city, "Leeds");
	assert.equal(rows[0].age, process.argv.includes("--seed") ? 12 : 14);
	console.log("Legacy reader verified the populated row", rows[0].age);
} finally {
	await client.close();
}
