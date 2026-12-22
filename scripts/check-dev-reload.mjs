#!/usr/bin/env node
// Does `next dev` order pages to reload for no reason? (vercel/next.js#100267; docs/development.md "Reload loop")
//
//   node scripts/check-dev-reload.mjs            restarts a dev server three times on its own scratch data, each time with
//                                                another baked-in commit, the sequence that sets the loop off
//   node scripts/check-dev-reload.mjs --running  asks the server already on http://127.0.0.1:3000
//
// It speaks the dev socket like a browser: load a page, subscribe to its files, count the "restart" and "reloadPage"
// orders. A healthy server sends none. Exit code 1 when it finds any.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const running = process.argv.includes("--running");
const port = running ? 3000 : 3917;
const base = `127.0.0.1:${port}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function reloadOrders(page) {
	let orders = 0;
	const html = await fetch(`http://${base}${page}`).then((r) => r.text());
	const ws = new WebSocket(`ws://${base}/_next/hmr?id=check`, { headers: { origin: `http://${base}` } });
	ws.binaryType = "arraybuffer";
	let version;
	ws.onmessage = (m) => {
		if (typeof m.data !== "string") return;
		const message = JSON.parse(m.data);
		if (message.type === "turbopack-connected") version = message.data.hmrVersion;
		if (message.type === "reloadPage") orders++;
		if (message.type === "turbopack-message") orders += [message.data].flat().filter((d) => d.type === "restart").length;
	};
	await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("the dev socket did not open: is the server running?")); });
	for (let i = 0; i < 20 && version === undefined; i++) await wait(50);
	for (const [, chunk] of html.matchAll(/\/_next\/(static\/chunks\/[^"'\\ ?]+\.(?:js|css))/g)) {
		ws.send(JSON.stringify({ type: "turbopack-subscribe", path: decodeURIComponent(chunk), hmrVersion: version }));
	}
	await wait(2500);
	ws.close();
	return orders;
}

async function check(label) {
	let bad = 0;
	for (const page of ["/", "/courses", "/"]) {
		const orders = await reloadOrders(page);
		console.log(`${orders === 0 ? "ok  " : "LOOP"} ${label} ${page}: ${orders} reload orders`);
		bad += orders;
	}
	return bad;
}

if (running) process.exit((await check("running server")) === 0 ? 0 : 1);

const data = fs.mkdtempSync(path.join(os.tmpdir(), "lh-reload-check-"));
let bad = 0;
for (const commit of ["aaaaaaa", "bbbbbbb", "ccccccc"]) {
	const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", String(port)], {
		cwd: root, stdio: "ignore", env: { ...process.env, NODE_ENV: undefined, LH_COMMIT: commit, LH_DATA_DIR: data, LH_FAKE_MODEL: "1", LH_SYNC: "0" },
	});
	try {
		for (let i = 0; ; i++) {
			if (await fetch(`http://${base}/api/courses`).then((r) => r.ok, () => false)) break;
			if (i > 120) throw new Error("the dev server did not start (another `next dev` in this folder holds the lock?)");
			await wait(1000);
		}
		bad += await check(`commit ${commit}`);
		await wait(6000); // long enough for a disk cache to be written, if there is one
	} finally {
		// the server is a child of `next`: the lock file names it
		const lock = path.join(root, ".next/dev/lock");
		try { process.kill(JSON.parse(fs.readFileSync(lock, "utf-8")).pid); } catch { /* already gone */ }
		server.kill();
		await wait(1500);
	}
}
fs.rmSync(data, { recursive: true, force: true });
process.exit(bad === 0 ? 0 : 1);
