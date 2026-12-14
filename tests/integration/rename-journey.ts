import { expect } from "bun:test";
import type { QueryConnection } from "../../src";
import { type DiffOptions, diff } from "../../src/migrator/diff";
import type { ExistingRows } from "../../src/migrator/existing-rows";
import { introspect } from "../../src/migrator/introspect";
import { applied, migrate, plan } from "../../src/migrator/migrate";
import type { DefinableSchema } from "../../src/schema/ddl/define";
import type { TestSurreal } from "../helpers/db";

export function rename(
	table: string,
	from: string,
	to: string,
	phase: ExistingRows["phase"],
) {
	return {
		existingRows: { kind: "rename-string", table, from, to, phase },
	} satisfies DiffOptions;
}

/** Preview and confirm each separate transaction. A new index build must read a committed copy. */
export async function carry(
	client: TestSurreal,
	target: DefinableSchema,
	from: string,
	to: string,
) {
	const indexed = Object.keys(target.ddl.indexes ?? {}).length > 0;
	const phases: ExistingRows["phase"][] = indexed
		? ["copy", "repoint", "retire"]
		: ["copy", "retire"];
	const history = await applied(client);
	const observer = await client.fork();
	try {
		const values = (field: string) =>
			observer.query(
				`SELECT id, ${field} AS label FROM ${target.tb} ORDER BY id;`,
			);
		const original = await values(from);

		for (const [i, phase] of phases.entries()) {
			const options = rename(target.tb, from, to, phase);
			const rendered = diff([target], await introspect(client), options);
			const preview = await plan(client, [target], options);
			expect(preview.up).toEqual(rendered.up);
			expect(preview.down).toEqual(rendered.down);
			expect(preview.hasChanges).toBe(true);
			const entry = await migrate(client, [target], options, preview);
			expect(entry?.up).toEqual(preview.display);
			await rewritten(observer, target.tb);
			expect(await values(to)).toEqual(original);
			if (phase !== "retire") expect(await values(from)).toEqual(original);

			expect(await applied(client)).toHaveLength(history.length + i + 1);
			expect((await plan(client, [target], options)).up).toEqual([]);
		}
		expect((await plan(client, [target], { removeMissing: true })).up).toEqual(
			[],
		);
	} finally {
		await observer.close();
	}
}

/** Wait on the server's background rewrite report, never on a guessed
 * duration. This is an observation only and cannot resubmit a mutation. */
export async function rewritten(observer: QueryConnection, table: string) {
	const deadline = performance.now() + 2000;
	do {
		const [progress] = await observer.query(
			`RETURN (INFO FOR TABLE ${table}).migrations.progress`,
		);
		if (progress === undefined) return;
		await Bun.sleep(10);
	} while (performance.now() < deadline);
	return expect.unreachable("Server is still rewriting rows");
}
