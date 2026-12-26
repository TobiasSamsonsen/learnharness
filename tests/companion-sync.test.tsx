/**
 * Tests for a tablet connected to a computer:
 *   - Pure QR encoder (src/core/qr.ts)
 *   - Pure companion URL/PIN/wire helpers (src/core/companion.ts)
 *   - Real loopback HTTP + SSE LAN relay (src/server/companion.ts)
 *   - Ink draft SSE emission + adoptRemoteDraft without echo loop
 *   - Companion focus broadcast + UI SSR rendering
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-companion-sync-"));
process.env.LH_DATA_DIR = TMP_DATA;

const qr = await import("../src/core/qr.ts");
const companionCore = await import("../src/core/companion.ts");
const events = await import("../src/core/events.ts");
const companionServer = await import("../src/server/companion.ts");
const inkDraftRoute = await import("../app/api/ink-drafts/[key]/route.ts");
const focusRoute = await import("../app/api/companion/focus/route.ts");
const checkRoute = await import("../app/api/companion/check/route.ts");
const { InkPicture } = await import("../components/workspace/ink-preview.tsx");
const inkDrafts = await import("../components/sketch/ink-drafts.ts");
const inkMemory = await import("../components/sketch/ink-memory.ts");
const { ConnectTablet } = await import("../components/companion-dialog.tsx");
const { CompanionValue, followTarget } = await import("../components/companion-provider.tsx");
const { CompanionBarButton, CompanionPanel } = await import("../components/companion-status.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");

const noopRouter = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => {} } as never;
const noopConnect = () => ({ close() {} }) as never;

after(async () => {
	await companionServer.stopCompanion();
	inkDrafts.configureInkDrafts({ fetch: null });
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

describe("pure QR encoder (src/core/qr.ts)", () => {
	it("encodes short and LAN pairing URLs into valid QR matrices and SVG paths", () => {
		const small = qr.encodeQr("http://192.168.1.5:43123");
		assert.equal(small.size, small.modules.length);
		assert.equal(small.modules[0]?.length, small.size);
		// Top-left finder pattern corners are dark
		assert.equal(small.modules[0]?.[0], true);
		assert.equal(small.modules[6]?.[6], true);
		assert.equal(small.modules[3]?.[3], true);

		const pairUrl = companionCore.buildCompanionPairUrl("192.168.1.42", 43123, "0123456789abcdef0123456789abcdef");
		const big = qr.encodeQr(pairUrl);
		assert.ok(big.version >= 4 && big.version <= 6);
		const svgPath = qr.qrToSvgPath(big.modules);
		assert.ok(svgPath.startsWith("M0 0h1v1h-1z"));
		assert.ok(svgPath.length > 200);
	});
});

describe("pure companion helpers (src/core/companion.ts)", () => {
	it("validates PINs, parses host/port, pairing URLs, deep links, cookies, and Android wire lines", () => {
		assert.equal(companionCore.isValidCompanionPin("042918"), true);
		assert.equal(companionCore.isValidCompanionPin("12345"), false);
		assert.equal(companionCore.isValidCompanionPin("abcdef"), false);

		assert.deepEqual(companionCore.parseCompanionHostPort("192.168.1.42"), { host: "192.168.1.42", port: 43123 });
		assert.deepEqual(companionCore.parseCompanionHostPort("192.168.1.42:5555"), { host: "192.168.1.42", port: 5555 });
		assert.equal(companionCore.parseCompanionHostPort(""), null);

		const token = "0123456789abcdef0123456789abcdef";
		const httpUrl = companionCore.buildCompanionPairUrl("192.168.1.42", 43123, token);
		const deep = companionCore.buildCompanionDeepLink("192.168.1.42", 43123, token);
		assert.deepEqual(companionCore.parseCompanionPairTarget(httpUrl), { host: "192.168.1.42", port: 43123, token });
		assert.deepEqual(companionCore.parseCompanionPairTarget(deep), { host: "192.168.1.42", port: 43123, token });

		assert.equal(companionCore.isCompanionRoleCookie("a=1; lh_companion_role=tablet; b=2"), true);
		assert.equal(companionCore.isCompanionRoleCookie("lh_companion_role=host"), false);

		assert.equal(companionCore.companionConnectPinLine("192.168.1.42", 43123, "042918"), "companion connect-pin 192.168.1.42 43123 042918");
		assert.deepEqual(companionCore.parseCompanionAndroidLine("companion status connected 192.168.1.42 43123"), {
			connected: true,
			lastHost: "192.168.1.42",
			lastPort: 43123,
		});
		assert.equal(companionCore.parseCompanionAndroidLine("companion error bad pin")?.error, "bad pin");
	});
});

describe("LAN companion relay (src/server/companion.ts)", () => {
	it("authenticates via token/PIN, rate-limits bad PINs, forwards Electron secret, and tracks SSE clients", async () => {
		const prevSecret = process.env.LH_DESKTOP_API_SECRET;
		process.env.LH_DESKTOP_API_SECRET = "s".repeat(64);
		let seenDesktopHeader: string | undefined;
		let seenCookie = "";
		let sseEnd: (() => void) | undefined;

		const upstream = http.createServer((req, res) => {
			if (req.url === "/api/events") {
				res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
				res.write("event: ping\ndata: {}\n\n");
				sseEnd = () => res.end();
				return;
			}
			seenDesktopHeader = String(req.headers["x-learnharness-desktop"] ?? "");
			seenCookie = req.headers.cookie ?? "";
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true, host: req.headers.host }));
		});
		await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));
		const upstreamPort = (upstream.address() as { port: number }).port;

		const changedEvents: Array<{ active: boolean; connectedCount: number }> = [];
		const off = events.subscribe((ev) => {
			if (ev.type === "companion-changed") changedEvents.push({ active: ev.active, connectedCount: ev.connectedCount });
		});

		try {
			const st = await companionServer.startCompanion(upstreamPort, 0);
			assert.equal(st.active, true);
			assert.ok(st.port && st.pin && st.token);
			const base = `http://127.0.0.1:${st.port}`;

			// 1. Ping works without pairing
			const pingRes = await fetch(`${base}/companion/ping`);
			assert.equal(pingRes.status, 200);
			assert.equal(((await pingRes.json()) as { ok: boolean }).ok, true);

			// 2. Unpaired API call is refused with 403
			const denied = await fetch(`${base}/api/health`);
			assert.equal(denied.status, 403);

			// 3. 5 bad PIN attempts rotate the PIN and return 429
			const oldPin = st.pin!;
			const wrongPin = oldPin === "000000" ? "111111" : "000000";
			for (let i = 0; i < 4; i++) {
				const bad = await fetch(`${base}/companion/pair`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ pin: wrongPin }),
				});
				assert.equal(bad.status, 403);
			}
			const locked = await fetch(`${base}/companion/pair`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ pin: wrongPin }),
			});
			assert.equal(locked.status, 429);
			const newPin = companionServer.companionStatus().pin!;

			// 4. Pairing via POST { pin } returns cookies and allows proxying with injected desktop secret
			const pairRes = await fetch(`${base}/companion/pair`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ pin: newPin }),
			});
			assert.equal(pairRes.status, 200);
			const pairJson = (await pairRes.json()) as { ok: boolean; sessionCookie: string };
			assert.equal(pairJson.ok, true);
			const cookiePair = pairJson.sessionCookie.split(";")[0]!;

			const proxied = await fetch(`${base}/api/test`, { headers: { Cookie: `lh_token=the-tablets-own; ${cookiePair}` } });
			assert.equal(proxied.status, 200);
			assert.equal(seenDesktopHeader, "s".repeat(64));
			assert.doesNotMatch(seenCookie, /the-tablets-own/, "the token of the tablet's own server is not passed on");

			// 5. SSE connection increments connectedCount and decrements on close
			const ac = new AbortController();
			const sseRes = await fetch(`${base}/api/events`, { headers: { Cookie: cookiePair }, signal: ac.signal });
			assert.equal(sseRes.status, 200);
			const reader = sseRes.body!.getReader();
			await reader.read();
			assert.equal(companionServer.companionStatus().connectedCount, 1);
			ac.abort();
			sseEnd?.();
			await new Promise((r) => setTimeout(r, 80));
			assert.equal(companionServer.companionStatus().connectedCount, 0);
			assert.ok(changedEvents.some((e) => e.connectedCount === 1));
		} finally {
			off();
			await companionServer.stopCompanion();
			await new Promise<void>((r) => upstream.close(() => r()));
			if (prevSecret === undefined) delete process.env.LH_DESKTOP_API_SECRET;
			else process.env.LH_DESKTOP_API_SECRET = prevSecret;
		}
	});
});

describe("ink-draft-changed SSE + adoptRemoteDraft + focus", () => {
	it("emits ink-draft-changed with clientId and adopts remote draft without echoing PUT back", async () => {
		const seen: Array<{ key: string; deleted?: boolean; clientId?: string }> = [];
		const off = events.subscribe((ev) => {
			if (ev.type === "ink-draft-changed") seen.push({ key: ev.key, deleted: ev.deleted, clientId: ev.clientId });
		});
		const strokeJson = JSON.stringify([{ size: 3, color: "#000000", points: [0, 0, 0.5, 10, 10, 0.5] }]);
		try {
			const putRes = await inkDraftRoute.PUT(
				new Request("http://127.0.0.1/api/ink-drafts/q_sync_1", {
					method: "PUT",
					headers: { "Content-Type": "application/json", "X-LH-Client-Id": "tablet_1" },
					body: strokeJson,
				}),
				{ params: Promise.resolve({ key: "q_sync_1" }) },
			);
			assert.equal(putRes.status, 204);
			assert.deepEqual(seen[0], { key: "q_sync_1", deleted: undefined, clientId: "tablet_1" });

			// Adopt remote draft on laptop without triggering an echo PUT
			let putCalls = 0;
			inkDrafts.configureInkDrafts({
				delayMs: 10,
				fetch: async (_input, init) => {
					if (init?.method === "PUT" || init?.method === "DELETE") putCalls++;
					return new Response(strokeJson, { status: 200 });
				},
			});
			await inkMemory.adoptRemoteDraft("q_sync_1", false);
			assert.equal(inkMemory.readInk("q_sync_1").strokes.length, 1);
			await new Promise((r) => setTimeout(r, 30));
			assert.equal(putCalls, 0, "adoptRemoteDraft must not echo PUT back to the server");

			const delRes = await inkDraftRoute.DELETE(
				new Request("http://127.0.0.1/api/ink-drafts/q_sync_1", {
					method: "DELETE",
					headers: { "X-LH-Client-Id": "tablet_1" },
				}),
				{ params: Promise.resolve({ key: "q_sync_1" }) },
			);
			assert.equal(delRes.status, 204);
			assert.deepEqual(seen[1], { key: "q_sync_1", deleted: true, clientId: "tablet_1" });
		} finally {
			off();
		}
	});

	it("POST /api/companion/focus updates focus and emits companion-focus", async () => {
		const focusEvents: Array<{ path: string; sketchKey?: string; openSketch?: boolean }> = [];
		const off = events.subscribe((ev) => {
			if (ev.type === "companion-focus") focusEvents.push({ path: ev.path, sketchKey: ev.sketchKey, openSketch: ev.openSketch });
		});
		try {
			const res = await focusRoute.POST(
				new Request("http://127.0.0.1/api/companion/focus", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ path: "/chat/c_123", chatId: "c_123", sketchKey: "tc_1", openSketch: true }),
				}),
			);
			assert.equal(res.status, 200);
			assert.equal(focusEvents.length, 1);
			assert.deepEqual(focusEvents[0], { path: "/chat/c_123", sketchKey: "tc_1", openSketch: true });
		} finally {
			off();
		}
	});
});

describe("one check from two devices (G7)", () => {
	const ask = (body: unknown) => checkRoute.POST(new Request("http://127.0.0.1/api/companion/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

	it("the computer takes the tablet's check over, once, with what the learner said about it", async () => {
		const seen: Array<{ id: string; key: string; mark: unknown }> = [];
		const off = events.subscribe((ev) => { if (ev.type === "companion-check") seen.push(ev); });
		try {
			const asked = ask({ key: "tc_1", mark: { confidence: 70, part: "b", other: "x" } });
			await new Promise((r) => setTimeout(r, 20));
			assert.equal(seen.length, 1);
			assert.equal(seen[0]!.key, "tc_1");
			assert.deepEqual(seen[0]!.mark, { confidence: 70, part: "b" });
			assert.deepEqual(await (await ask({ claim: seen[0]!.id })).json(), { ok: true });
			assert.deepEqual(await (await ask({ claim: seen[0]!.id })).json(), { ok: false }, "a second window must not send it again");
			assert.deepEqual(await (await asked).json(), { claimed: true });
		} finally {
			off();
		}
	});

	it("when no computer takes it, the tablet is told so, and a late claim is refused", async () => {
		let id = "";
		const off = events.subscribe((ev) => { if (ev.type === "companion-check") id = ev.id; });
		try {
			assert.equal(await companionServer.askComputerForCheck({ key: "tc_1", mark: { dontKnow: true } }, 20), false);
			assert.equal(companionServer.claimCompanionCheck(id), false);
		} finally {
			off();
		}
	});

	it("refuses what is not a check", async () => {
		for (const body of [null, {}, { key: "../x", mark: {} }, { key: "tc_1" }, { key: "tc_1", mark: { confidence: "70" } }, { key: "tc_1", mark: { part: "x".repeat(40) } }]) {
			assert.equal((await ask(body)).status, 400, JSON.stringify(body));
		}
	});

	it("while someone is watching, writing without a pause is still passed on", async () => {
		const puts: string[] = [];
		inkDrafts.configureInkDrafts({ fetch: async (_url, init) => { if (init?.method === "PUT") puts.push(String(init.body)); return new Response(null, { status: 204 }); }, delayMs: 60 });
		try {
			inkDrafts.setCompanionFastDrafts(true);
			for (let i = 0; i < 6; i++) {
				inkDrafts.scheduleDraftPush("tc_live", `[${i}]`);
				await new Promise((r) => setTimeout(r, 25));
			}
			assert.ok(puts.length >= 1, "sent before the writing stopped");
			await inkDrafts.flushDraft("tc_live");
			assert.equal(puts.at(-1), "[5]", "and the newest page goes out when asked for");
		} finally {
			inkDrafts.setCompanionFastDrafts(false);
			inkDrafts.configureInkDrafts({ fetch: null });
		}
	});
});

describe("the drawing on the computer (G5)", () => {
	const line = (x: number) => ({ size: 2, color: "#000000", points: [x, 0, 0.5, x + 50, 40, 0.5] });
	it("shows the whole page, the sent strokes dimmed", () => {
		const html = renderToStaticMarkup(<InkPicture strokes={[line(0)]} sent={[line(900)]} tone="light" />);
		assert.equal(html.match(/<path/g)?.length, 2);
		const [x, , w] = /viewBox="([^"]+)"/.exec(html)![1]!.split(" ").map(Number);
		assert.ok(x! <= 0 && x! + w! >= 950);
	});
	it("a single short stroke is not blown up", () => {
		assert.match(renderToStaticMarkup(<InkPicture strokes={[line(0)]} tone="dark" />), /viewBox="-135 -70 320 180"/);
	});
});

describe("the connected tablet in the app shell", () => {
	const status = { active: true, hostName: "study-desk", port: 43123, addresses: ["192.168.1.42"], pin: "123456", token: "0123456789abcdef0123456789abcdef", connectedCount: 0, focus: null, mode: "sketch" };
	const base = { tablet: false, hasTablet: false, status: null, reachable: true, busy: false, error: null, follow: true, setFollow() {}, start() {}, stop() {}, newPin() {}, disconnect() {}, openPairing() {}, mode: "sketch", setMode() {} };
	const render = (value: Partial<typeof base> | Record<string, unknown>, node: ReactNode) =>
		renderToStaticMarkup(
			<AppRouterContext.Provider value={noopRouter}>
				<InteractionLayersProvider>
					<ServerEventsProvider connect={noopConnect}>
						<CompanionValue value={{ ...base, ...value } as never}>{node}</CompanionValue>
					</ServerEventsProvider>
				</InteractionLayersProvider>
			</AppRouterContext.Provider>,
		);

	it("Connect a tablet shows the code, the PIN, the address and the firewall note, and says computer", () => {
		const html = render({ status }, <ConnectTablet onClose={() => {}} />);
		assert.match(html, /Connect a tablet/);
		assert.match(html, /data-testid="companion-qr"/);
		assert.match(html, /data-testid="companion-pin"[^>]*>123456</);
		assert.match(html, /data-testid="companion-url"[^>]*>192\.168\.1\.42:43123</);
		assert.match(html, /Waiting for a tablet/);
		assert.match(html, /firewall/);
		assert.doesNotMatch(html, /laptop|\bPC\b|\bhost\b/i);
		assert.doesNotMatch(html, /text-\[(?:\d|1[01])px\]/, "no text under 12 px");
	});

	it("before pairing there is one button, and a failed start is said", () => {
		const html = render({ status: { ...status, active: false, port: null, pin: null, token: null }, error: "Pairing could not start. Try again." }, <ConnectTablet onClose={() => {}} />);
		assert.match(html, /data-testid="companion-start"/);
		assert.match(html, /role="alert"[^>]*>Pairing could not start/);
		assert.doesNotMatch(html, /companion-qr/);
	});

	it("the tablet's panel names the computer and offers Following and Disconnect", () => {
		const html = render({ tablet: true, status }, <CompanionPanel />);
		assert.match(html, /study-desk/);
		assert.match(html, /aria-label="Following"/);
		assert.match(html, /data-testid="companion-disconnect"/);
		assert.match(render({ tablet: true, status, reachable: false }, <CompanionPanel />), /No contact/);
	});

	it("the lesson's icon is there on the tablet only", () => {
		assert.match(render({ tablet: true, status }, <CompanionBarButton />), /data-testid="companion-status"[^>]*aria-label="Computer: Following"/);
		assert.doesNotMatch(render({ status, hasTablet: true }, <CompanionBarButton />), /companion-status/);
	});

	it("the tablet follows the computer, stays when Following is off, and still comes along when Sketch is pressed there (H5)", () => {
		assert.equal(followTarget({ path: "/graph" }, "/", true), "/graph");
		assert.equal(followTarget({ path: "/graph" }, "/graph", true), null);
		assert.equal(followTarget({ path: "/graph" }, "/", false), null);
		assert.equal(followTarget({ path: "/chat/c1", openSketch: true }, "/", false), "/chat/c1");
		assert.equal(followTarget(null, "/", true), null);
	});
});
