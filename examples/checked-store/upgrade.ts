import assert from "node:assert/strict";
import { Redacted } from "effect";
import { orm } from "surqlize";
import { orm as effectOrm } from "surqlize/effect";
import { fromTable, kitTransaction } from "surqlize/surrealkit";
import {
	Database,
	isWebSocketUrl,
	Namespace,
	SurrealThrownError,
	SurrealTimeoutError,
} from "surrealdb";
import { SurrealClient } from "surrealdb/promise";
import { PersonTable } from "./build/generated/index.ts";

const url = process.env.SURREAL_URL;
if (
	!url ||
	!isWebSocketUrl(url) ||
	!/^ws:\/\/127\.0\.0\.1:[0-9]+\/rpc$/u.test(url)
)
	throw new Error("Use the disposable upgrade runner");
const client = await SurrealClient.connect(url, {
	namespace: Namespace("app"),
	database: Database("main"),
	auth: () => ({ username: "root", password: Redacted.make("root") }),
});
try {
	const person = fromTable(PersonTable);
	const promise = orm(client, person);
	const db = effectOrm(person);
	const prior = () => promise.select("person", "prior").only();
	assert.equal((await prior())?.age, 12);
	const ac = new AbortController();
	ac.abort(new Error("Do not start the query"));
	await assert.rejects(
		client.query("RETURN 1", { signal: ac.signal }),
		(reason) => reason === ac.signal.reason,
	);
	assert.deepEqual(
		await client.query("RETURN 1", { requestTimeout: 5000 }),
		[1],
	);
	await assert.rejects(
		client.query("SLEEP 500ms", { requestTimeout: 20 }),
		SurrealTimeoutError,
	);
	await assert.rejects(
		client.query("THROW 'upgrade failure'"),
		SurrealThrownError,
	);

	const stream = await promise.live("person");
	let off: () => void = () => {};
	const observed = new Promise<number>((resolve) => {
		off = stream.subscribe((message) => {
			if (
				message.action !== "KILLED" &&
				message.recordId.id === "prior" &&
				message.value.age === 14
			)
				resolve(message.value.age);
		});
	});
	try {
		await promise.transaction(async (tx) => {
			await tx.update("person", "prior").set({ age: 13 });
		});
		assert.equal((await prior())?.age, 13);
		await client.runEffect(
			db.transactionWith(kitTransaction, (tx) =>
				tx.run(db.update("person", "prior").set({ age: 14 })),
			),
		);
		assert.equal(await observed, 14);
		const row = await client.runEffect(
			db.execute(db.select("person", "prior").only()),
		);
		assert.equal(row?.age, 14);
		assert.equal(row?.name, "Previous");
	} finally {
		off();
		await stream.kill();
	}
	console.log(
		"Both APIs read and advanced the legacy row. The listener saw the committed result.",
	);
} finally {
	await client.close();
}
