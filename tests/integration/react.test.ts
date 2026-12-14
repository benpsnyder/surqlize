import { describe, expect, test } from "bun:test";
import { act, createElement, StrictMode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { createStore, memoryStorage, orm, t, table } from "../../src";
import { StoreProvider, usePending, useQuery, useStore } from "../../src/react";
import { outboxScope } from "../helpers/outbox";
import { withTestDb } from "./setup";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const warn = console.error;
console.error = (...args: unknown[]) => {
	if (String(args[0]).includes("react-test-renderer is deprecated")) return;
	warn(...args);
};

const task = table("task", {
	title: t.string(),
	done: t.bool(),
	priority: t.number(),
});

describe("React bindings (integration)", () => {
	const getTestDb = withTestDb({
		perTest: true,
		setup: async ({ surreal }) => {
			await surreal.query("DEFINE TABLE task SCHEMALESS");
		},
	});

	test("a component follows a query, shows its own writes at once, and settles on the database's", async () => {
		const { surreal } = getTestDb();
		await surreal.query(
			'CREATE task:a SET title = "A", done = false, priority = 1',
		);

		// The outbox publishes the optimistic change before storing it, then sends
		// it once put resolves. Keep that boundary open until React has rendered.
		const storage = memoryStorage();
		const release = Promise.withResolvers<void>();
		const store = createStore(orm(surreal, task), {
			idleMs: 20,
			debounceMs: 10,
			outboxScope,
			storage: {
				...storage,
				async append(payload) {
					const seq = await storage.append!(payload);
					await release.promise;
					return seq;
				},
			},
		});

		const rendered: string[] = [];
		let renderer: ReactTestRenderer | undefined;
		let write: (() => { committed: Promise<unknown> }) | undefined;

		const List = () => {
			const shared = useStore<typeof store.db>();
			const open = useQuery(
				shared.query("task", (q) => q.where({ done: false })),
			);
			const pending = usePending(store);
			write = () =>
				shared.table("task").create({ title: "B", done: false, priority: 2 });
			rendered.push(
				`${
					open.status === "success"
						? open.data
								.map((r) => r.title)
								.sort()
								.join()
						: open.status
				}|${pending.length}`,
			);
			return null;
		};

		// Observe the actual query independently: React flushes its own updates
		// when act returns, so waiting inside act for a render would deadlock.
		async function waitForPriority(priority: number) {
			const query = store.query("task", (q) => q.where({ done: false }));
			const ready = Promise.withResolvers<void>();
			const check = () => {
				const snapshot = query.getSnapshot();
				if (snapshot.status === "error") ready.reject(snapshot.error);
				if (
					snapshot.status === "success" &&
					snapshot.data.some(
						(row) => row.title === "A" && row.priority === priority,
					)
				)
					ready.resolve();
			};
			const stop = query.subscribe(check);
			const timer = setTimeout(
				() => ready.reject(new Error(`Missing task A at priority ${priority}`)),
				3_000,
			);
			try {
				check();
				await ready.promise;
			} finally {
				clearTimeout(timer);
				stop();
			}
		}

		try {
			await act(async () => {
				renderer = create(
					createElement(
						StrictMode,
						null,
						createElement(StoreProvider, { store }, createElement(List)),
					),
				);
			});
			await act(() => waitForPriority(1));
			expect(rendered.at(-1)).toBe("A|0");

			const { committed } = await act(async () => {
				if (!write) throw new Error("List did not mount");
				return write();
			});
			const first = rendered.findIndex((r) => r.startsWith("A,B|"));
			expect(first).toBeGreaterThan(-1);
			expect(rendered[first]).toBe("A,B|1");
			expect(rendered.at(-1)).toBe("A,B|1");

			await act(async () => {
				release.resolve();
				await committed;
			});
			expect(rendered.at(-1)).toBe("A,B|0");

			// A subsequent database change must reach the subscribed query. This
			// observes the post-commit live refresh without guessing its latency.
			await act(async () => {
				await surreal.query("UPDATE task:a SET priority = 3");
				await waitForPriority(3);
			});
			expect(rendered.slice(first).every((r) => r.startsWith("A,B|"))).toBe(
				true,
			);
			expect(rendered.at(-1)).toBe("A,B|0");
		} finally {
			try {
				await act(() => renderer?.unmount());
			} finally {
				store.dispose();
				release.resolve();
			}
		}
	});
});
