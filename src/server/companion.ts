/**
 * companion — opt-in LAN HTTP/SSE relay for a tablet connected to this computer.
 *
 * Runs inside the Next.js Node server (works identically under `npm run dev/start`
 * and Electron on Arch Linux and Windows 11). Only listens on 0.0.0.0 when explicitly
 * enabled. Authenticates paired tablets via HttpOnly cookie set by a one-time QR token
 * or rate-limited 6-digit PIN, and forwards authenticated traffic to the local loopback
 * Next.js server while keeping desktop/token secrets private to loopback.
 */

import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import { connect, type Socket } from "node:net";
import * as os from "node:os";
import {
	buildCompanionDeepLink,
	COMPANION_AUTH_COOKIE,
	COMPANION_DEFAULT_PORT,
	COMPANION_ROLE_COOKIE,
	type CompanionFocus,
	type CompanionMark,
	type CompanionMode,
	type CompanionStatus,
} from "../core/companion.ts";
import { emit } from "../core/events.ts";

const COMPANION_KEY = Symbol.for("lh.companion.v1");
const MAX_PIN_ATTEMPTS = 5;
const PAIR_BODY_LIMIT = 4096;
const COOKIE_MAX_AGE = 12 * 60 * 60; // 12 hours

interface CompanionRuntime {
	server: http.Server | null;
	sockets: Set<Socket>;
	upstreamPort: number;
	listenPort: number | null;
	token: string | null;
	pin: string | null;
	sessionSecret: string | null;
	failedPinAttempts: number;
	connectedCount: number;
	focus: CompanionFocus | null;
	focusSeq: number;
	mode: CompanionMode;
	/** Checks pressed on the tablet that no computer has taken yet, by id. */
	checks: Map<string, (claimed: boolean) => void>;
}

function runtime(): CompanionRuntime {
	const g = globalThis as Record<symbol, CompanionRuntime | undefined>;
	g[COMPANION_KEY] ??= {
		server: null,
		sockets: new Set(),
		upstreamPort: 3000,
		listenPort: null,
		token: null,
		pin: null,
		sessionSecret: null,
		failedPinAttempts: 0,
		connectedCount: 0,
		focus: null,
		focusSeq: 0,
		mode: "sketch",
		checks: new Map(),
	};
	return g[COMPANION_KEY];
}

function safeEqual(supplied: string | null | undefined, expected: string | null | undefined): boolean {
	if (!supplied || !expected) return false;
	const a = Buffer.from(supplied);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

function cookieValue(header: string | undefined, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1) continue;
		if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
	}
	return null;
}

function isPrivateIpv4(ip: string): boolean {
	if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
	if (ip.startsWith("172.")) {
		const second = Number(ip.split(".")[1]);
		return second >= 16 && second <= 31;
	}
	return false;
}

function ifacePriority(name: string): number {
	const n = name.toLowerCase();
	if (/^(docker|br-|veth|virbr|cni|flannel|podman|vbox|vmnet|wsl)/.test(n)) return 3;
	if (/^(tailscale|wg|tun|tap|utun)/.test(n)) return 2;
	if (/^(wl|wlan|wi-fi|wifi|en|eth|ethernet)/.test(n)) return 0;
	return 1;
}

/** Private LAN IPv4 addresses reachable from a tablet on the same Wi-Fi, hotspot, or USB tether. */
export function listLanAddresses(): string[] {
	const ifaces = os.networkInterfaces();
	const found: Array<{ ip: string; prio: number }> = [];
	const seen = new Set<string>();
	for (const [name, entries] of Object.entries(ifaces)) {
		if (!entries) continue;
		for (const entry of entries) {
			if (entry.internal || entry.family !== "IPv4") continue;
			if (!isPrivateIpv4(entry.address) || seen.has(entry.address)) continue;
			seen.add(entry.address);
			found.push({ ip: entry.address, prio: ifacePriority(name) });
		}
	}
	found.sort((a, b) => a.prio - b.prio || a.ip.localeCompare(b.ip));
	return found.map((f) => f.ip);
}

function newToken(): string {
	return randomBytes(16).toString("hex");
}

function newPin(): string {
	return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function escapeHtml(s: string): string {
	return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch] ?? ch));
}

function pairCookies(sessionSecret: string): [string, string] {
	return [
		`${COMPANION_AUTH_COOKIE}=${sessionSecret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`,
		`${COMPANION_ROLE_COOKIE}=tablet; Path=/; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`,
	];
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown> | null> {
	return new Promise((resolve) => {
		const chunks: Buffer[] = [];
		let total = 0;
		let tooBig = false;
		req.on("data", (chunk: Buffer) => {
			total += chunk.length;
			if (total > PAIR_BODY_LIMIT) {
				tooBig = true;
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (tooBig) return resolve(null);
			try {
				const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
				resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null);
			} catch {
				resolve(null);
			}
		});
		req.on("error", () => resolve(null));
	});
}

function handleRelayRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
	const rt = runtime();
	const rawUrl = req.url ?? "/";
	const method = (req.method ?? "GET").toUpperCase();
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(rawUrl, "http://127.0.0.1");
	} catch {
		res.writeHead(400, { "Content-Type": "text/plain" }).end("Bad request");
		return;
	}
	const pathname = parsedUrl.pathname;

	// 1. Public ping (no secrets)
	if (pathname === "/companion/ping" && (method === "GET" || method === "HEAD")) {
		const body = JSON.stringify({ ok: true, name: os.hostname(), port: rt.listenPort });
		res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
		res.end(method === "HEAD" ? undefined : body);
		return;
	}

	// 2. Logout
	if (pathname === "/companion/logout" && method === "POST") {
		res.writeHead(204, {
			"Set-Cookie": [
				`${COMPANION_AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
				`${COMPANION_ROLE_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
			],
			"Cache-Control": "no-store",
		});
		res.end();
		return;
	}

	// 3. Pairing via GET ?token=... (QR code / browser)
	if (pathname === "/companion/pair" && method === "GET") {
		const token = parsedUrl.searchParams.get("token");
		if (!safeEqual(token, rt.token) || !rt.sessionSecret || !rt.listenPort) {
			res.writeHead(403, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("This pairing code is no longer valid. Scan the one your computer shows now.");
			return;
		}
		const cookies = pairCookies(rt.sessionSecret);
		const focusPath = rt.focus?.path || "/";
		if (parsedUrl.searchParams.get("direct") === "1") {
			res.writeHead(303, { Location: focusPath, "Set-Cookie": cookies, "Cache-Control": "no-store" }).end();
			return;
		}
		const reqHostHeader = (req.headers.host ?? "").trim();
		const hostOnly = reqHostHeader.replace(/:\d+$/, "") || (listLanAddresses()[0] ?? "127.0.0.1");
		const deepLink = buildCompanionDeepLink(hostOnly, rt.listenPort, token!);
		const hostName = escapeHtml(os.hostname());
		const safeFocus = escapeHtml(focusPath);
		const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paired · LearnHarness</title>
<body style="font:15px system-ui,-apple-system,sans-serif;background:#111;color:#f4f4f5;display:grid;place-items:center;min-height:100dvh;margin:0;padding:1.5rem">
<div style="max-width:26rem;width:100%;border:1px solid #2e2e32;border-radius:16px;padding:1.5rem;background:#18181b;text-align:center">
<h1 style="margin:0 0 0.5rem;font-size:1.25rem">Paired with ${hostName}</h1>
<p style="margin:0 0 1.25rem;color:#a1a1aa;font-size:0.9rem">The app is best for drawing with a pen.</p>
<div style="display:flex;flex-direction:column;gap:0.65rem">
<a href="${escapeHtml(deepLink)}" style="display:block;padding:0.75rem 1rem;border-radius:999px;background:#e4e4e7;color:#111;font-weight:600;text-decoration:none">Open in the LearnHarness app</a>
<a href="${safeFocus}" style="display:block;padding:0.75rem 1rem;border-radius:999px;border:1px solid #3f3f46;color:#f4f4f5;text-decoration:none">Continue in browser</a>
</div>
</div>
</body>`;
		res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": cookies, "Cache-Control": "no-store" });
		res.end(html);
		return;
	}

	// 4. Pairing via POST { pin | token } (Android APK / manual PIN)
	if (pathname === "/companion/pair" && method === "POST") {
		void readJsonBody(req).then((body) => {
			if (!body || !rt.sessionSecret) {
				res.writeHead(400, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ error: "Invalid request" }));
				return;
			}
			const suppliedToken = typeof body.token === "string" ? body.token.trim() : null;
			const suppliedPin = typeof body.pin === "string" ? body.pin.trim() : null;
			let ok = false;
			if (suppliedToken) {
				ok = safeEqual(suppliedToken, rt.token);
			} else if (suppliedPin) {
				if (safeEqual(suppliedPin, rt.pin)) {
					rt.failedPinAttempts = 0;
					ok = true;
				} else {
					rt.failedPinAttempts++;
					if (rt.failedPinAttempts >= MAX_PIN_ATTEMPTS) {
						rt.pin = newPin();
						rt.failedPinAttempts = 0;
						res.writeHead(429, { "Content-Type": "application/json", "Cache-Control": "no-store" })
							.end(JSON.stringify({ error: "Too many wrong PINs. Your computer shows a new PIN now." }));
						return;
					}
				}
			}
			if (!ok) {
				res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ error: suppliedToken ? "That code is no longer valid. Scan the one your computer shows now." : "That PIN is wrong. Type the one your computer shows now." }));
				return;
			}
			const [sessionCookie, roleCookie] = pairCookies(rt.sessionSecret);
			res.writeHead(200, {
				"Content-Type": "application/json",
				"Set-Cookie": [sessionCookie, roleCookie],
				"Cache-Control": "no-store",
			});
			res.end(
				JSON.stringify({
					ok: true,
					name: os.hostname(),
					sessionCookie,
					roleCookie,
					focusPath: rt.focus?.path ?? "/",
				}),
			);
		});
		return;
	}

	// 5. All other routes require a valid paired companion cookie
	const cookieVal = cookieValue(req.headers.cookie, COMPANION_AUTH_COOKIE);
	if (!safeEqual(cookieVal, rt.sessionSecret)) {
		const isApi = pathname === "/api" || pathname.startsWith("/api/");
		if (isApi) {
			res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ error: "Companion device not paired." }));
		} else {
			res.writeHead(403, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("Companion device not paired. Scan the code on your computer.");
		}
		return;
	}

	// Cross-site write protection relative to the LAN relay host
	const safeMethod = method === "GET" || method === "HEAD" || method === "OPTIONS";
	if (!safeMethod && req.headers.origin) {
		const incomingHost = (req.headers.host ?? "").trim().toLowerCase();
		let originHost = "";
		try {
			originHost = new URL(req.headers.origin).host.toLowerCase();
		} catch {
			originHost = "";
		}
		if (!incomingHost || originHost !== incomingHost) {
			res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ error: "Cross-origin write refused." }));
			return;
		}
	}

	// Build upstream headers for 127.0.0.1:<upstreamPort>
	const upstreamHost = `127.0.0.1:${rt.upstreamPort}`;
	const headers: http.OutgoingHttpHeaders = { ...req.headers };
	headers.host = upstreamHost;
	if (req.headers.origin) {
		headers.origin = `http://${upstreamHost}`;
		headers["sec-fetch-site"] = "same-origin";
	}
	if (process.env.LH_DESKTOP_API_SECRET) {
		headers["x-learnharness-desktop"] = process.env.LH_DESKTOP_API_SECRET;
	}
	// The tablet's own server on 127.0.0.1 shares the cookie jar: its token means nothing here and must not come before ours.
	const cookies = (req.headers.cookie ?? "").split(";").map((c) => c.trim()).filter((c) => c && !c.startsWith("lh_token="));
	if (process.env.LH_ACCESS_TOKEN) cookies.push(`lh_token=${process.env.LH_ACCESS_TOKEN}`);
	if (cookies.length > 0) headers.cookie = cookies.join("; ");
	else delete headers.cookie;

	const isEventsSse = pathname === "/api/events" && method === "GET";
	let sseTracked = false;
	const releaseSse = () => {
		if (!sseTracked) return;
		sseTracked = false;
		rt.connectedCount = Math.max(0, rt.connectedCount - 1);
		emit("companion-changed", { active: rt.server !== null, connectedCount: rt.connectedCount });
	};

	// Counted as soon as it asks, not when the stream answers: its first bytes can be a whole heartbeat (25 s) away.
	if (isEventsSse) {
		sseTracked = true;
		rt.connectedCount++;
		emit("companion-changed", { active: rt.server !== null, connectedCount: rt.connectedCount });
	}

	const proxyReq = http.request(
		{
			hostname: "127.0.0.1",
			port: rt.upstreamPort,
			method,
			path: rawUrl,
			headers,
		},
		(proxyRes) => {
			const contentType = String(proxyRes.headers["content-type"] ?? "");
			res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
			if (contentType.includes("text/event-stream")) res.flushHeaders();
			proxyRes.pipe(res);
			proxyRes.on("end", releaseSse);
			proxyRes.on("close", releaseSse);
		},
	);

	proxyReq.on("error", () => {
		releaseSse();
		if (!res.headersSent) {
			res.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ error: "Local LearnHarness server unavailable." }));
		} else {
			res.end();
		}
	});

	res.on("close", () => {
		releaseSse();
		if (!res.writableEnded) proxyReq.destroy();
	});

	req.pipe(proxyReq);
}

/**
 * Development only: `next dev` does not bring a page to life without its own WebSocket (hot reload), so a connected tablet would
 * show a dead page. The built app has no WebSockets, and there an upgrade is refused.
 */
function handleRelayUpgrade(req: http.IncomingMessage, socket: Socket, head: Buffer): void {
	const rt = runtime();
	if (process.env.NODE_ENV === "production" || !safeEqual(cookieValue(req.headers.cookie, COMPANION_AUTH_COOKIE), rt.sessionSecret)) {
		socket.destroy();
		return;
	}
	const host = `127.0.0.1:${rt.upstreamPort}`;
	const upstream = connect(rt.upstreamPort, "127.0.0.1", () => {
		const headers = Object.entries({ ...req.headers, host, ...(req.headers.origin ? { origin: `http://${host}` } : {}) });
		upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers.map(([k, v]) => `${k}: ${String(v)}`).join("\r\n")}\r\n\r\n`);
		upstream.write(head);
		upstream.pipe(socket).pipe(upstream);
	});
	upstream.on("error", () => socket.destroy());
	socket.on("error", () => upstream.destroy());
	socket.on("close", () => upstream.destroy());
}

function listenOn(server: http.Server, port: number): Promise<number> {
	return new Promise((resolve, reject) => {
		const onError = (err: NodeJS.ErrnoException) => {
			server.off("listening", onListen);
			reject(err);
		};
		const onListen = () => {
			server.off("error", onError);
			const addr = server.address();
			resolve(typeof addr === "object" && addr ? addr.port : port);
		};
		server.once("error", onError);
		server.once("listening", onListen);
		server.listen(port, "0.0.0.0");
	});
}

export function companionStatus(): CompanionStatus {
	const rt = runtime();
	return {
		active: rt.server !== null,
		hostName: os.hostname(),
		port: rt.listenPort,
		addresses: listLanAddresses(),
		pin: rt.pin,
		token: rt.token,
		connectedCount: rt.connectedCount,
		focus: rt.focus,
		mode: rt.mode,
	};
}

/** Start the opt-in LAN companion relay fronting `127.0.0.1:<upstreamPort>`. */
export async function startCompanion(upstreamPort: number, preferredPort = COMPANION_DEFAULT_PORT): Promise<CompanionStatus> {
	const rt = runtime();
	rt.upstreamPort = upstreamPort;
	if (rt.server !== null) return companionStatus();

	const server = http.createServer(handleRelayRequest);
	server.on("upgrade", (req, socket, head) => handleRelayUpgrade(req, socket as Socket, head));
	server.on("connection", (socket) => {
		rt.sockets.add(socket);
		socket.setKeepAlive(true, 10_000); // a tablet that left the Wi-Fi says no goodbye: notice it, so the computer stops offering it
		socket.on("close", () => rt.sockets.delete(socket));
	});

	let boundPort: number;
	try {
		boundPort = await listenOn(server, preferredPort);
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (preferredPort !== 0 && (code === "EADDRINUSE" || code === "EACCES")) {
			boundPort = await listenOn(server, 0);
		} else {
			throw err;
		}
	}

	rt.server = server;
	rt.listenPort = boundPort;
	rt.token = newToken();
	rt.pin = newPin();
	rt.sessionSecret = randomBytes(32).toString("hex");
	rt.failedPinAttempts = 0;
	rt.connectedCount = 0;
	rt.mode = "sketch";
	emit("companion-changed", { active: true, connectedCount: 0 });
	return companionStatus();
}

/** Stop the LAN companion relay and disconnect all paired tablets. */
export async function stopCompanion(): Promise<CompanionStatus> {
	const rt = runtime();
	const srv = rt.server;
	rt.server = null;
	rt.listenPort = null;
	rt.token = null;
	rt.pin = null;
	rt.sessionSecret = null;
	rt.failedPinAttempts = 0;
	rt.connectedCount = 0;
	for (const socket of rt.sockets) socket.destroy();
	rt.sockets.clear();
	if (srv) {
		await new Promise<void>((resolve) => srv.close(() => resolve()));
	}
	emit("companion-changed", { active: false, connectedCount: 0 });
	return companionStatus();
}

/** Rotate the pairing token and 6-digit PIN without disconnecting already-paired tablets. */
export function rotateCompanionCredentials(): CompanionStatus {
	const rt = runtime();
	if (rt.server !== null) {
		rt.token = newToken();
		rt.pin = newPin();
		rt.failedPinAttempts = 0;
	}
	return companionStatus();
}

/** Update the computer's active focus and notify paired tablets via SSE. */
export function updateCompanionFocus(input: { path: string; chatId?: string; sketchKey?: string; openSketch?: boolean }): CompanionFocus {
	const rt = runtime();
	rt.focusSeq++;
	const focus: CompanionFocus = {
		path: input.path,
		...(input.chatId ? { chatId: input.chatId } : {}),
		...(input.sketchKey ? { sketchKey: input.sketchKey } : {}),
		...(input.openSketch ? { openSketch: true } : {}),
		seq: rt.focusSeq,
	};
	rt.focus = focus;
	emit("companion-focus", focus);
	return focus;
}

/** Switch the connected tablet between Sketch and Lesson. Said also when it is on already: pressing Sketch again opens a closed page. */
export function setCompanionMode(mode: CompanionMode): CompanionStatus {
	runtime().mode = mode;
	emit("companion-mode", { mode });
	return companionStatus();
}

export function getCompanionFocus(): CompanionFocus | null {
	return runtime().focus;
}

/** How long the tablet's check waits for the computer to take it over. */
export const CHECK_WAIT_MS = 1500;

/** The tablet asks: does a computer with this problem open take the check over? Resolves when one does, or to false in time. */
export function askComputerForCheck(input: { key: string; mark: CompanionMark }, waitMs = CHECK_WAIT_MS): Promise<boolean> {
	const { checks } = runtime();
	const id = randomBytes(8).toString("hex");
	return new Promise((resolve) => {
		const settle = (claimed: boolean) => {
			clearTimeout(timer);
			checks.delete(id);
			resolve(claimed);
		};
		const timer = setTimeout(() => settle(false), waitMs);
		checks.set(id, settle);
		emit("companion-check", { id, key: input.key, mark: input.mark });
	});
}

/** The computer takes a check over. False when it came too late, or another window was first: then it must not send. */
export function claimCompanionCheck(id: string): boolean {
	const settle = runtime().checks.get(id);
	settle?.(true);
	return settle !== undefined;
}
