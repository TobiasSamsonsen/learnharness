/**
 * bench.mjs: how fast is a built app? Starts a standalone payload the way the desktop shell does (Electron's Node), on
 * synthetic data (seed.mjs), and measures startup, the API, page loads, in-app navigation, typing, streaming and idling in
 * headless Chrome.
 *
 *   node scripts/perf/bench.mjs [--dir <standalone>] [--out <file.json>] [--runs 5] [--only boot,api,pages,nav,type,stream,idle] [--cpu 4]
 *   node scripts/perf/bench.mjs --data <a COPY of a data folder>   real data instead: its largest session and course (copied again, never written to)
 *   node scripts/perf/bench.mjs --compare <before.json> <after.json>
 *   node scripts/perf/bench.mjs --profile <page>                   where the time goes when that page is opened from inside the app (or load:<page>)
 *
 * --cpu slows the browser's CPU (4 stands for a tablet or phone); the default measures pages at 4x.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire } from "node:module";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import * as seeded from "./seed.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const round = (n) => Math.round(n * 10) / 10;

if (process.argv.includes("--compare")) {
	const [a, b] = process.argv.slice(process.argv.indexOf("--compare") + 1, process.argv.indexOf("--compare") + 3).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
	const rows = Object.keys({ ...a, ...b }).map((k) => [k, a[k], b[k], a[k] && b[k] !== undefined ? `${round((b[k] / a[k] - 1) * 100)}%` : ""]);
	for (const [k, x, y, d] of rows) console.log(`${k.padEnd(44)} ${String(x ?? "-").padStart(10)} ${String(y ?? "-").padStart(10)} ${d.padStart(9)}`);
	process.exit(0);
}

const ROOT = path.resolve(import.meta.dirname, "../..");
const standalone = path.resolve(arg("dir", path.join(ROOT, ".next", "standalone")));
const runs = Number(arg("runs", 5));
const cpu = Number(arg("cpu", 4));
const only = arg("only", "boot,api,pages,nav,type,stream,idle").split(",");
const chrome = process.env.CHROME_PATH || [`${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((f) => fs.existsSync(f));
const electron = createRequire(import.meta.url)("electron");
const real = arg("data") && path.resolve(arg("data"));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-perf-"));
const result = {};
const put = (key, value) => { result[key] = round(value); console.log(`${key.padEnd(44)} ${round(value)}`); };

/** What is measured: the seeded names, or the largest session, a short one and the largest course of a real folder. */
let { COURSE, LONG_CHAT, SHORT_CHAT } = seeded;
function useReal(dataDir) {
	fs.cpSync(real, dataDir, { recursive: true });
	const read = (dir) => fs.readdirSync(path.join(dataDir, dir)).filter((f) => f.endsWith(".json")).map((f) => ({ file: path.join(dataDir, dir, f), value: JSON.parse(fs.readFileSync(path.join(dataDir, dir, f), "utf8")) }));
	const chats = read("chats").map((c) => ({ ...c, size: fs.statSync(c.file).size })).sort((a, b) => b.size - a.size);
	// lessons only: an open problem replaces the composer the typing and streaming runs use
	const lessons = chats.filter((c) => (c.value.kind ?? "teach") === "teach" && c.value.messages.length > 3);
	const free = lessons.filter((c) => c.value.messages.at(-1).role === "assistant" && c.value.messages.at(-1).stopReason === "stop");
	LONG_CHAT = (free[0] ?? lessons[0]).value.id;
	SHORT_CHAT = (free.at(-1) ?? lessons.at(-1)).value.id;
	COURSE = read("courses").sort((a, b) => b.value.skills.length - a.value.skills.length)[0].value.id;
	// the streaming run answers from the loopback model, so neither the folder nor the two sessions may pin another one
	for (const c of chats) if ([LONG_CHAT, SHORT_CHAT].includes(c.value.id)) { delete c.value.settings; fs.writeFileSync(c.file, JSON.stringify(c.value, null, "\t")); }
	const settings = path.join(dataDir, "settings.json");
	const slot = { model };
	fs.writeFileSync(settings, JSON.stringify({ ...(fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, "utf8")) : {}), models: { strong: slot, cheap: slot, vision: slot } }));
}
const model = { provider: "custom", id: "perf" };

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const get = (url) => new Promise((resolve) => {
	const t = performance.now();
	const req = http.get(url, (res) => { let bytes = 0; res.on("data", (c) => { bytes += c.length; }); res.on("end", () => resolve({ status: res.statusCode, ms: performance.now() - t, bytes })); });
	req.on("error", () => resolve({ status: 0, ms: 0, bytes: 0 }));
});

async function startServer(dataDir) {
	const port = await freePort();
	const t = performance.now();
	const child = spawn(electron, [path.join(standalone, "server.js")], { cwd: standalone, stdio: ["ignore", "pipe", "pipe"], env: {
		PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home,
		ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1", LH_DATA_DIR: dataDir, LH_AUTH_FILE: path.join(home, "auth.json"), LH_IGNORE_ENV_KEYS: "1", LH_SYNC: "0" } });
	let log = "";
	child.stdout.on("data", (c) => { log += c; });
	child.stderr.on("data", (c) => { log += c; });
	const base = `http://127.0.0.1:${port}`;
	for (;;) {
		if (child.exitCode !== null) throw new Error(`server exited:\n${log}`);
		const r = await get(base);
		if (r.status) { if (r.status !== 200) throw new Error(`GET / ${r.status}\n${log}`); return { base, child, boot: performance.now() - t, firstPage: r.ms, log: () => log }; }
		await delay(5);
	}
}
const stop = (child) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once("exit", resolve); child.kill("SIGKILL"); });

/** An OpenAI-compatible model on loopback: STREAM_TEXT, 4 characters every 4 ms. */
function provider() {
	return new Promise((resolve) => {
		const server = http.createServer(async (req, res) => {
			if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "perf", context_length: 400_000 }] }));
			for await (const _ of req);
			res.writeHead(200, { "content-type": "text/event-stream" });
			const event = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "perf", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
			event({ role: "assistant" });
			const text = seeded.STREAM_TEXT + "\n\nPERF-END";
			const t = performance.now();
			for (let i = 0; i < text.length;) {
				const upTo = Math.min(text.length, Math.ceil((performance.now() - t) / 4) * 4);
				for (; i < upTo; i += 4) event({ content: text.slice(i, i + 4) });
				await delay(4);
			}
			event({}, "stop");
			res.end("data: [DONE]\n\n");
		});
		server.listen(0, "127.0.0.1", () => resolve(server));
	});
}

const pages = () => ({
	today: ["/", "main, [role=main]"], chat_new: ["/chat/new", "[data-testid=composer] [contenteditable=true]"], chat_short: [`/chat/${SHORT_CHAT}`, "[data-testid=composer] [contenteditable=true]"],
	chat_long: [`/chat/${LONG_CHAT}`, "[data-testid=composer] [contenteditable=true]"], sessions: ["/sessions", "[data-testid=sessions-page] [data-opens^='/chat/']"], courses: ["/courses", "[data-testid=courses-page] a[href^='/course/course_'], [data-testid=courses-page] [data-opens^='/course/']"],
	course: [`/course/${COURSE}`, "main, [role=main]"], graph: ["/graph", "canvas"],
});
const observe = () => {
	window.__lt = 0; window.__cls = 0; window.__lcp = 0;
	new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });
	new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
	new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
};
/** Wait until no request and no long task for 500 ms. SSE never ends, so network idle is counted without it. */
async function settle(page, quiet = 500) {
	await page.evaluate((quiet) => new Promise((resolve) => {
		let last = performance.now();
		const po = new PerformanceObserver(() => { last = performance.now(); });
		po.observe({ entryTypes: ["resource", "longtask"] });
		const t = setInterval(() => { if (performance.now() - last > quiet) { clearInterval(t); po.disconnect(); resolve(); } }, 50);
	}), quiet);
}
const metrics = async (cdp) => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));

async function open(browser, throttle) {
	const context = await browser.createBrowserContext();
	const page = await context.newPage();
	await page.setViewport({ width: 1280, height: 900 });
	const cdp = await page.createCDPSession();
	await cdp.send("Performance.enable");
	await cdp.send("Network.enable");
	if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
	await page.evaluateOnNewDocument(observe);
	const net = { js: 0, wire: 0, requests: 0 };
	const types = new Map();
	cdp.on("Network.responseReceived", (e) => { types.set(e.requestId, e.type); net.requests++; });
	cdp.on("Network.dataReceived", (e) => { if (types.get(e.requestId) === "Script") net.js += e.dataLength; });
	cdp.on("Network.loadingFinished", (e) => { net.wire += e.encodedDataLength; });
	return { context, page, cdp, net };
}

/** Wait for text in the transcript; on failure say what the page shows instead. */
async function transcript(page, text, server) {
	await page.waitForFunction((text) => document.querySelector("[data-session-find-root]")?.textContent.includes(text), { timeout: 120_000, polling: 50 }, text).catch(async () => {
		if (arg("out")) await page.screenshot({ path: arg("out").replace(/(\.json)?$/, ".png") });
		throw new Error(`"${text}" never came.\n${await page.evaluate(() => document.body.innerText.slice(-1200))}\n${server.log().slice(-1500)}`);
	});
}

const cleanup = [];
try {
	const dataDir = path.join(home, "data");
	if (real) useReal(dataDir); else seeded.seed(dataDir, { model });
	const PAGES = pages();
	fs.writeFileSync(path.join(home, "auth.json"), "{}");

	if (only.includes("boot")) {
		const boots = [];
		for (let i = 0; i < runs; i++) { const s = await startServer(dataDir); boots.push(s); await stop(s.child); }
		put("boot.first_page_ms", median(boots.map((b) => b.boot)));
	}
	const server = await startServer(dataDir);
	cleanup.push(() => stop(server.child));
	const { base } = server;
	const llm = await provider();
	cleanup.push(() => llm.close());
	const settings = await fetch(`${base}/api/custom-provider`);
	const configured = await fetch(`${base}/api/custom-provider`, { method: "POST", headers: { origin: base, "content-type": "application/json", "if-match": settings.headers.get("etag") }, body: JSON.stringify({ baseUrl: `http://127.0.0.1:${llm.address().port}/v1`, authMode: "keyless" }) });
	if (!configured.ok) throw new Error(`custom provider: ${configured.status} ${await configured.text()}`);

	if (only.includes("api")) {
		for (const route of ["/", "/chat/new", `/chat/${LONG_CHAT}`, `/course/${COURSE}`, "/api/chats", `/api/chats/${LONG_CHAT}`, `/api/chats/${LONG_CHAT}?view=stats`, "/api/courses", `/api/courses/${COURSE}`, "/api/graph", "/api/today", "/api/schedule", "/api/settings", "/api/models", "/api/plugins", "/api/activity", "/api/jobs", "/api/study", "/api/learner", "/api/search?q=kernel"]) {
			const first = await get(base + route);
			const list = [];
			for (let i = 0; i < 25; i++) list.push((await get(base + route)).ms);
			const name = route.replace(LONG_CHAT, ":long").replace(COURSE, ":course");
			if (first.status !== 200) console.log(`! ${route} ${first.status}`);
			put(`api.${name}.first_ms`, first.ms);
			put(`api.${name}.median_ms`, median(list));
			put(`api.${name}.kb`, first.bytes / 1024);
		}
	}

	const browser = await puppeteer.launch({ executablePath: chrome, headless: true, userDataDir: path.join(home, "chrome"), args: ["--no-first-run", "--disable-background-networking", "--disable-sync", "--disable-default-apps", "--enable-precise-memory-info"] });
	cleanup.push(() => browser.close());

	if (only.includes("pages")) for (const [name, [url, ready]] of Object.entries(PAGES)) {
		const all = [];
		for (let i = 0; i < runs; i++) {
			const { context, page, cdp, net } = await open(browser, cpu);
			await page.goto(base + url, { waitUntil: "domcontentloaded" });
			if (!await page.waitForSelector(ready, { timeout: 20_000 }).catch(() => null)) { console.log(`! ${name}: ${ready} never came`); await context.close(); break; }
			const readyMs = await page.evaluate(() => performance.now());
			await settle(page);
			const m = await metrics(cdp);
			const p = await page.evaluate(() => ({ fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0, lcp: window.__lcp, tbt: window.__lt, cls: window.__cls, dom: document.querySelectorAll("*").length }));
			all.push({ ...p, readyMs, js: net.js / 1024, wire: net.wire / 1024, requests: net.requests, script: m.ScriptDuration * 1000, layout: (m.LayoutDuration + m.RecalcStyleDuration) * 1000, task: m.TaskDuration * 1000, heap: m.JSHeapUsedSize / 1048576 });
			await context.close();
		}
		if (!all.length) continue;
		for (const k of ["fcp", "lcp", "readyMs", "tbt", "task", "script", "layout", "js", "wire", "requests", "dom", "heap"]) put(`page.${name}.${k}`, median(all.map((r) => r[k])));
		put(`page.${name}.cls_x1000`, median(all.map((r) => r.cls)) * 1000);
	}

	if (arg("profile")) {
		const [how, name] = arg("profile").includes(":") ? arg("profile").split(":") : ["nav", arg("profile")];
		const { page, cdp } = await open(browser, cpu);
		await cdp.send("Profiler.enable");
		await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
		if (how === "nav") { await page.goto(base + "/course/new", { waitUntil: "domcontentloaded" }); await settle(page); }
		if (how === "type" || how === "stream") { await page.goto(base + PAGES[name][0], { waitUntil: "domcontentloaded" }); await page.waitForSelector(PAGES[name][1]); await settle(page, 1000); await page.focus(PAGES[name][1]); await page.keyboard.type("Go on"); }
		await cdp.send("Profiler.start");
		if (how === "type") for (const c of " what is the kernel of this map") { await page.keyboard.type(c); await delay(30); }
		else if (how === "stream") { await page.keyboard.press("Enter"); await transcript(page, "PERF-END", server); }
		else if (how === "nav") await page.evaluate((href) => window.next.router.push(href), PAGES[name][0]);
		else await page.goto(base + PAGES[name][0], { waitUntil: "domcontentloaded" });
		await page.waitForSelector(PAGES[name][1], { timeout: 60_000 });
		await settle(page, 1000);
		const { profile } = await cdp.send("Profiler.stop");
		if (arg("out")) fs.writeFileSync(arg("out").replace(/(\.json)?$/, ".cpuprofile"), JSON.stringify(profile));
		report(profile);
	}

	// what the browser itself does: --trace <page> lists style, layout and paint work and the selectors that cost the most
	if (arg("trace")) {
		const [how, name] = arg("trace").includes(":") ? arg("trace").split(":") : ["nav", arg("trace")];
		const { page } = await open(browser, cpu);
		await page.goto(base + (how === "nav" ? "/course/new" : PAGES[name][0]), { waitUntil: "domcontentloaded" });
		if (how === "type" || how === "stream") { await page.waitForSelector(PAGES[name][1]); await settle(page, 1000); await page.focus(PAGES[name][1]); await page.keyboard.type("Go on "); }
		await settle(page);
		await page.tracing.start({ categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", ...(arg("trace-why") ? ["disabled-by-default-devtools.timeline.stack", "disabled-by-default-devtools.timeline.invalidationTracking"] : ["disabled-by-default-blink.debug"])] });
		if (how === "type") for (const c of "What is the kernel of") { await page.keyboard.type(c); await delay(30); }
		else if (how === "stream") { await page.keyboard.press("Enter"); await transcript(page, "PERF-END", server); }
		else { await page.evaluate((href) => window.next.router.push(href), PAGES[name][0]); await page.waitForSelector(PAGES[name][1], { timeout: 60_000 }); }
		await settle(page, 1000);
		traceReport(JSON.parse(Buffer.from(await page.tracing.stop()).toString("utf8")).traceEvents);
	}

	if (only.includes("nav")) {
		const { context, page } = await open(browser, cpu);
		await page.goto(base + "/", { waitUntil: "domcontentloaded" });
		await settle(page);
		for (const [name, href] of [["sessions", "/sessions"], ["courses", "/courses"], ["graph", "/graph"], ["today", "/"], ["chat_long", `/chat/${LONG_CHAT}`], ["chat_short", `/chat/${SHORT_CHAT}`]]) {
			const times = [];
			for (let i = 0; i < runs; i++) {
				// leave first, so the page is entered anew every time
				await page.evaluate(() => window.next.router.push("/course/new"));
				await page.waitForFunction(() => location.pathname === "/course/new");
				await settle(page, 300);
				times.push(await page.evaluate(async (href, ready) => {
					const t = performance.now();
					window.next.router.push(href);
					while (location.pathname !== href || !document.querySelector(ready)) await new Promise(requestAnimationFrame);
					await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
					return performance.now() - t;
				}, href, PAGES[name][1]));
				await settle(page, 300);
			}
			put(`nav.${name}.first_ms`, times[0]);
			put(`nav.${name}.median_ms`, median(times));
		}
		await context.close();
	}

	if (only.includes("type")) for (const [name, id] of [["short", SHORT_CHAT], ["long", LONG_CHAT]]) {
		const { context, page, cdp } = await open(browser, cpu);
		await page.goto(`${base}/chat/${id}`, { waitUntil: "domcontentloaded" });
		await page.waitForSelector("[data-testid=composer] [contenteditable=true]");
		await settle(page, 1000);
		await page.focus("[data-testid=composer] [contenteditable=true]");
		await page.keyboard.type("Warm up ");
		await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "keydown") window.__ev.push(e.duration); }).observe({ type: "event", durationThreshold: 16 }); });
		const before = await metrics(cdp);
		const text = "What is the kernel of this linear map and why";
		for (const c of text) { await page.keyboard.type(c); await delay(30); }
		const after = await metrics(cdp);
		put(`type.${name}.task_per_key_ms`, (after.TaskDuration - before.TaskDuration) * 1000 / text.length);
		put(`type.${name}.slowest_key_ms`, await page.evaluate(() => Math.max(0, ...window.__ev)));
		// scrolling the transcript end to end
		const b2 = await metrics(cdp);
		const frames = await page.evaluate(async () => {
			const scroll = document.querySelector("[data-session-find-root]").parentElement.parentElement;
			const gaps = []; let last = performance.now();
			for (let i = 0; i < 90; i++) { scroll.scrollTop = scroll.scrollHeight * (1 - i / 90); await new Promise(requestAnimationFrame); const n = performance.now(); gaps.push(n - last); last = n; }
			return gaps;
		});
		const a2 = await metrics(cdp);
		put(`scroll.${name}.task_ms`, (a2.TaskDuration - b2.TaskDuration) * 1000);
		put(`scroll.${name}.worst_frame_ms`, Math.max(...frames));
		await context.close();
	}

	// What the browser alone needs: the finished page as plain HTML, same styles, no scripts. The app cannot get below this
	// without drawing less.
	if (only.includes("floor")) {
		const shot = async (page) => page.evaluate(() => {
			const root = document.documentElement.cloneNode(true);
			for (const el of root.querySelectorAll("script, link[as=script], link[rel=modulepreload]")) el.remove();
			return `<!doctype html>${root.outerHTML}`;
		});
		const taken = {};
		{
			const { context, page } = await open(browser, 1);
			for (const [name, [url, ready]] of Object.entries({ blank: ["/course/new", "main, [role=main]"], ...PAGES })) {
				await page.goto(base + url, { waitUntil: "domcontentloaded" });
				await page.waitForSelector(ready);
				await settle(page, 1500);
				taken[name] = await shot(page);
			}
			await context.close();
		}
		const show = async (name) => {
			const o = await open(browser, cpu);
			await o.page.setRequestInterception(true);
			o.page.on("request", (r) => r.url().endsWith("/__floor") ? r.respond({ status: 200, contentType: "text/html; charset=utf-8", body: taken[name] }) : r.continue());
			await o.page.goto(`${base}/__floor`, { waitUntil: "domcontentloaded" });
			return o;
		};
		const bottom = `(() => { const s = document.querySelector("[data-session-find-root]")?.parentElement.parentElement; if (s) s.scrollTop = s.scrollHeight; })()`;
		const drawn = `new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now()))))`;
		for (const name of Object.keys(PAGES)) {
			const ready = [], task = [], nav = [];
			for (let i = 0; i < runs; i++) {
				const one = await show(name);
				await one.page.evaluate(bottom);
				ready.push(await one.page.evaluate(drawn));
				await settle(one.page);
				task.push((await metrics(one.cdp)).TaskDuration * 1000);
				await one.context.close();
				const two = await show("blank");
				await settle(two.page);
				nav.push(await two.page.evaluate(async (html, bottom, drawn) => {
					await document.fonts.load("16px KaTeX_Main").catch(() => {});
					const body = new DOMParser().parseFromString(html, "text/html").body;
					const t = performance.now();
					document.body.replaceWith(document.adoptNode(body));
					(0, eval)(bottom);
					return await (0, eval)(drawn) - t;
				}, taken[name], bottom, drawn));
				await two.context.close();
			}
			put(`floor.page.${name}.readyMs`, median(ready));
			put(`floor.page.${name}.task`, median(task));
			put(`floor.nav.${name}.median_ms`, median(nav));
		}
		for (const name of ["chat_short", "chat_long"]) {
			const { context, page, cdp } = await show(name);
			await page.evaluate(bottom);
			await settle(page, 1000);
			await page.evaluate(() => { const el = document.querySelector("[data-testid=composer] [contenteditable=true]"); el.textContent = "Warm up "; el.focus(); getSelection().selectAllChildren(el); getSelection().collapseToEnd(); });
			const before = await metrics(cdp);
			const text = "What is the kernel of this linear map and why";
			for (const c of text) { await page.keyboard.type(c); await delay(30); }
			put(`floor.type.${name.slice(5)}.task_per_key_ms`, ((await metrics(cdp)).TaskDuration - before.TaskDuration) * 1000 / text.length);
			const b2 = await metrics(cdp);
			await page.evaluate(async () => {
				const scroll = document.querySelector("[data-session-find-root]").parentElement.parentElement;
				for (let i = 0; i < 90; i++) { scroll.scrollTop = scroll.scrollHeight * (1 - i / 90); await new Promise(requestAnimationFrame); }
			});
			put(`floor.scroll.${name.slice(5)}.task_ms`, ((await metrics(cdp)).TaskDuration - b2.TaskDuration) * 1000);
			await context.close();
		}
	}

	if (only.includes("stream")) for (const [name, id] of [["short", SHORT_CHAT], ["long", LONG_CHAT]]) {
		const { context, page, cdp } = await open(browser, cpu);
		await page.goto(`${base}/chat/${id}`, { waitUntil: "domcontentloaded" });
		await page.waitForSelector("[data-testid=composer] [contenteditable=true]");
		await settle(page, 1000);
		await page.focus("[data-testid=composer] [contenteditable=true]");
		await page.keyboard.type("Go on");
		await page.evaluate(() => { window.__lt = 0; });
		const before = await metrics(cdp);
		const cpuBefore = await serverCpu(server.child.pid);
		const t = performance.now();
		await page.keyboard.press("Enter");
		await transcript(page, "Part 1", server);
		put(`stream.${name}.first_text_ms`, performance.now() - t);
		await transcript(page, "PERF-END", server);
		put(`stream.${name}.total_ms`, performance.now() - t);
		await settle(page, 1000);
		const after = await metrics(cdp);
		put(`stream.${name}.task_ms`, (after.TaskDuration - before.TaskDuration) * 1000);
		put(`stream.${name}.blocked_ms`, await page.evaluate(() => window.__lt));
		put(`stream.${name}.server_cpu_ms`, await serverCpu(server.child.pid) - cpuBefore);
		await context.close();
	}

	if (only.includes("idle")) for (const name of ["today", "chat_long", "graph"]) {
		const { context, page, cdp, net } = await open(browser, 1);
		await page.goto(base + PAGES[name][0], { waitUntil: "domcontentloaded" });
		await page.waitForSelector(PAGES[name][1]);
		await delay(8000);
		const before = await metrics(cdp), requests = net.requests;
		await delay(10_000);
		const after = await metrics(cdp);
		put(`idle.${name}.cpu_ms_per_s`, (after.TaskDuration - before.TaskDuration) * 100);
		put(`idle.${name}.requests_10s`, net.requests - requests);
		await context.close();
	}
	put("server.rss_mb", await serverRss(server.child.pid));
	const errors = server.log().split("\n").filter((l) => /error/i.test(l));
	if (errors.length) console.log(`server log errors: ${errors.length}\n${errors.slice(0, 5).join("\n")}`);
} finally {
	for (const f of cleanup.reverse()) await Promise.resolve(f()).catch?.(() => {});
	await delay(300);
	fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
	if (arg("out")) fs.writeFileSync(arg("out"), `${JSON.stringify(result, null, "\t")}\n`);
}

/** What made each larger style or layout pass necessary: the reads that forced it and the changes before it. */
function whyReport(events) {
	const at = (f) => `${f.functionName || "anon"}@${f.url.split("/").pop().slice(0, 8)}:${f.lineNumber}:${f.columnNumber}`;
	let since = new Map();
	for (const e of events.filter((e) => e.ts).sort((a, b) => a.ts - b.ts)) {
		const d = e.args?.data;
		if (/InvalidationTracking|ScheduleStyleInvalidation/.test(e.name) && d) {
			const key = `${e.name.replace("InvalidationTracking", "")} ${d.reason ?? d.invalidationSet ?? ""} ${d.nodeName ?? ""} ${d.changedAttribute ?? d.changedClass ?? d.changedPseudo ?? d.extraData ?? ""} ${(d.stackTrace ?? []).slice(0, 2).map(at).join(" < ")}`;
			since.set(key, (since.get(key) ?? 0) + 1);
		}
		if (e.ph === "X" && /^(UpdateLayoutTree|Layout)$/.test(e.name)) {
			if (e.dur > Number(arg("over", 25)) * 1000) {
				console.log(`\n${Math.round(e.dur / 1000)} ms ${e.name} ${e.args.elementCount ?? ""} forced by ${(e.args.beginData?.stackTrace ?? []).slice(0, 4).map(at).join(" < ") || "the frame"}`);
				for (const [k, n] of [...since].sort((a, b) => b[1] - a[1]).slice(0, 7)) console.log(`   ${n}x ${k.slice(0, 260)}`);
			}
			since = new Map();
		}
	}
}

/** Time per kind of browser work, the longest single pieces, and the slowest selectors. */
function traceReport(events) {
	const kinds = new Map(), selectors = new Map(), long = [];
	if (arg("trace-why")) whyReport(events);
	for (const e of events) {
		if (e.ph === "X" && e.dur) {
			const k = kinds.get(e.name) ?? { ms: 0, n: 0 };
			k.ms += e.dur / 1000; k.n++;
			kinds.set(e.name, k);
			if (/^(UpdateLayoutTree|Layout|PrePaint|Paint|Layerize|Commit)$/.test(e.name) && e.dur > 20_000) long.push([e.dur / 1000, e.name, e.args.elementCount ?? e.args.beginData?.dirtyObjects ?? "", (e.args.beginData?.stackTrace ?? []).slice(0, 3).map((f) => `${f.functionName}@${f.url.split("/").pop().slice(0, 8)}:${f.lineNumber}:${f.columnNumber}`).join(" < ")]);
		}
		for (const s of e.args?.selector_stats?.selector_timings ?? []) {
			const k = selectors.get(s.selector) ?? { ms: 0, n: 0, hit: 0 };
			k.ms += s["elapsed (us)"] / 1000; k.n += s.match_attempts; k.hit += s.match_count;
			selectors.set(s.selector, k);
		}
	}
	console.log("-- kinds"); for (const [name, k] of [...kinds].sort((a, b) => b[1].ms - a[1].ms).slice(0, 22)) console.log(`${String(Math.round(k.ms)).padStart(7)} ms ${String(k.n).padStart(6)}x ${name}`);
	console.log("-- longest"); for (const l of long.sort((a, b) => b[0] - a[0]).slice(0, 16)) console.log(`${String(Math.round(l[0])).padStart(7)} ${l.slice(1).join(" ")}`);
	console.log("-- selectors"); for (const [name, k] of [...selectors].sort((a, b) => b[1].ms - a[1].ms).slice(0, 25)) console.log(`${k.ms.toFixed(1).padStart(8)} ms ${String(k.n).padStart(7)} tried ${String(k.hit).padStart(6)} hit ${name.slice(0, 150)}`);
}

/** Self and total time per function, the largest first. */
function report(profile) {
	const byId = new Map(profile.nodes.map((n) => [n.id, { ...n, self: 0 }]));
	profile.samples.forEach((id, i) => { byId.get(id).self += (profile.timeDeltas[i] ?? 0) / 1000; });
	const label = (n) => `${n.callFrame.functionName || "(anonymous)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber}`;
	const self = new Map(), total = new Map();
	const walk = (n, stack) => {
		const key = label(n);
		let sum = n.self;
		const fresh = !stack.has(key);
		if (fresh) stack.add(key);
		for (const c of n.children ?? []) sum += walk(byId.get(c), stack);
		if (fresh) { stack.delete(key); total.set(key, (total.get(key) ?? 0) + sum); }
		self.set(key, (self.get(key) ?? 0) + n.self);
		return sum;
	};
	walk(byId.get(profile.nodes[0].id), new Set());
	for (const [title, map] of [["self", self], ["total", total]]) {
		console.log(`-- ${title} ms`);
		for (const [k, v] of [...map].sort((a, b) => b[1] - a[1]).slice(0, Number(arg("top", 45)))) console.log(`${v.toFixed(0).padStart(7)} ${k}`);
	}
}

async function ps(pid, expression) {
	const { execFileSync } = await import("node:child_process");
	if (process.platform === "win32") return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).${expression}`], { encoding: "utf8" }).trim().replace(",", "."));
	return NaN;
}
function serverCpu(pid) { return ps(pid, "TotalProcessorTime.TotalMilliseconds"); }
async function serverRss(pid) { return (await ps(pid, "WorkingSet64")) / 1048576; }
