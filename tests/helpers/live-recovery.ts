import { expect } from "bun:test";
import { type LiveSignal, QueryStore } from "../../src";

/** Same quiet GAP, two readers and one unmount/remount for every UI adapter. */
export async function recoverBinding(
	bind: (store: QueryStore<string>) => {
		snapshot: () => unknown;
		unmount: () => void;
	},
	settle: (work: () => void) => Promise<void> = async (work) => {
		await work();
		await Bun.sleep(10);
	},
) {
	let registrations = 0,
		stops = 0,
		reads = 0;
	let signal: (event: LiveSignal) => void = () => {};
	const gate = Promise.withResolvers<void>();
	const store = new QueryStore<string>({
		mode: "refetch",
		debounceMs: 1,
		idleMs: 15,
		keyOf: () => "",
		keyOfId: String,
		live: async (_, notify) => {
			registrations++;
			signal = notify;
			return () => {
				stops++;
			};
		},
		fetch: async () => {
			if (++reads === 1) return ["before"];
			await gate.promise;
			return ["after", "again"];
		},
	});
	const first = bind(store);
	await settle(() => {});
	expect(first.snapshot()).toMatchObject({ data: ["before"], stale: false });
	first.unmount();
	const next = bind(store);
	await settle(() => {
		signal({ reason: "gap" });
		signal({ reason: "gap" });
	});
	expect(next.snapshot()).toMatchObject({
		data: ["before"],
		stale: true,
		reason: "gap",
	});
	await settle(() => gate.resolve());
	expect(next.snapshot()).toMatchObject({
		data: ["after", "again"],
		stale: false,
	});
	next.unmount();
	await Bun.sleep(30);
	expect({ registrations, stops, reads }).toEqual({
		registrations: 1,
		stops: 1,
		reads: 2,
	});
	const previous = next.snapshot();
	signal({ reason: "ended" });
	expect(next.snapshot()).toBe(previous);
}
