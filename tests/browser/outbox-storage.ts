/** Run with `CHROME_BIN=/path/to/chromium bun tests/browser/outbox-storage.ts`. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const browser =
	process.env.CHROME_BIN ?? Bun.which("google-chrome") ?? Bun.which("chromium");
if (!browser) throw new Error("Set CHROME_BIN to a Chromium executable");
const build = await Bun.build({
	entrypoints: [
		join(import.meta.dir, "outbox-storage.page.ts"),
		join(import.meta.dir, "outbox-recovery.worker.ts"),
	],
	target: "browser",
	format: "esm",
});
const page = build.outputs.find((file) =>
	file.path.endsWith("outbox-storage.page.js"),
);
const worker = build.outputs.find((file) =>
	file.path.endsWith("outbox-recovery.worker.js"),
);
if (!build.success || !page || !worker)
	throw new AggregateError(build.logs, "Failed to bundle the page");

const cleanup = new AsyncDisposableStack();
try {
	const profile = mkdtempSync(join(tmpdir(), "outbox-browser-"));
	cleanup.defer(() =>
		rmSync(profile, { recursive: true, force: true, maxRetries: 5 }),
	);
	const done = Promise.withResolvers<string>();
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			switch (new URL(request.url).pathname) {
				case "/":
					return new Response(
						'<!doctype html><script type="module" src="/page.js"></script>',
						{ headers: { "Content-Type": "text/html" } },
					);
				case "/worker.js":
					return new Response(worker, {
						headers: { "Content-Type": "text/javascript" },
					});
				case "/page.js":
					return new Response(page, {
						headers: { "Content-Type": "text/javascript" },
					});
				case "/result":
					done.resolve(await request.text());
					return new Response(null, { status: 204 });
				default:
					return new Response(null, { status: 404 });
			}
		},
	});
	cleanup.defer(() => server.stop(true));
	const chrome = Bun.spawn(
		[
			browser,
			"--headless=new",
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-background-networking",
			"--disable-component-update",
			"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
			...(process.env.CI === "true" ? ["--no-sandbox"] : []),
			`--user-data-dir=${profile}`,
			`http://127.0.0.1:${server.port}/`,
		],
		{ stdout: "ignore", stderr: "ignore" },
	);
	cleanup.defer(async () => {
		const force = setTimeout(() => chrome.kill("SIGKILL"), 3000);
		try {
			chrome.kill();
			await chrome.exited;
		} finally {
			clearTimeout(force);
		}
	});
	const timer = setTimeout(() => done.resolve("Browser timed out"), 30_000);
	cleanup.defer(() => clearTimeout(timer));
	const result = await Promise.race([
		done.promise,
		chrome.exited.then((code) => `Browser exited early (${code})`),
	]);
	if (result !== "passed") throw new Error(result);
	console.log(
		"IndexedDB commit, rollback, concurrent writers and outbox recovery passed",
	);
} finally {
	await cleanup.disposeAsync();
}
