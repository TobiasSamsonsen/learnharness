/**
 * companion — pure contracts of a tablet connected to a computer, pairing URL/PIN helpers,
 * and `window.lhAndroid` wire formatting/parsing. Browser-safe, no Node imports.
 */

export const COMPANION_DEFAULT_PORT = 43123;
export const COMPANION_AUTH_COOKIE = "lh_companion";
export const COMPANION_ROLE_COOKIE = "lh_companion_role";
export const COMPANION_WIRE_PREFIX = "companion ";

/** What the connected tablet does (owner, 2026-12-26). `sketch`: what can be drawn on opens there with the pen, by itself. `lesson`:
 *  it shows the computer's page, and no pen page opens by itself. */
export type CompanionMode = "sketch" | "lesson";

export const isCompanionMode = (v: unknown): v is CompanionMode => v === "sketch" || v === "lesson";

export interface CompanionFocus {
	path: string;
	chatId?: string;
	/** The problem or question the computer has open, when it can be drawn on. */
	sketchKey?: string;
	/** Sketch was pressed on the computer: the tablet comes along even while Following is off. */
	openSketch?: boolean;
	seq: number;
}

/** What the learner said about a check pressed on the tablet: how sure, still working, or don't know, and the part it is for. */
export interface CompanionMark {
	confidence?: number;
	dontKnow?: true;
	unfinished?: true;
	part?: string;
}

/** The mark as it came over the wire, or null when it is not one. */
export function parseCompanionMark(raw: unknown): CompanionMark | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const v = raw as Record<string, unknown>;
	if (v.confidence !== undefined && !(typeof v.confidence === "number" && v.confidence >= 0 && v.confidence <= 100)) return null;
	if (v.part !== undefined && !(typeof v.part === "string" && v.part.length <= 16)) return null;
	return {
		...(typeof v.confidence === "number" ? { confidence: v.confidence } : {}),
		...(v.dontKnow === true ? { dontKnow: true as const } : {}),
		...(v.unfinished === true ? { unfinished: true as const } : {}),
		...(typeof v.part === "string" ? { part: v.part } : {}),
	};
}

export interface CompanionStatus {
	active: boolean;
	hostName: string;
	port: number | null;
	addresses: string[];
	pin: string | null;
	token: string | null;
	connectedCount: number;
	focus: CompanionFocus | null;
	mode: CompanionMode;
}

export interface CompanionAndroidState {
	connected: boolean;
	lastHost: string;
	lastPort: number;
	error?: string;
}

/** Exactly 6 numeric digits. */
export function isValidCompanionPin(raw: string): boolean {
	return /^\d{6}$/.test(raw.trim());
}

/** Parse "192.168.1.42", "192.168.1.42:43123", or "http://192.168.1.42:43123/..." into { host, port }. */
export function parseCompanionHostPort(raw: string): { host: string; port: number } | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	try {
		const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
		const url = new URL(withScheme);
		const host = url.hostname.trim();
		if (!host || /\s/.test(host)) return null;
		const port = url.port ? Number(url.port) : COMPANION_DEFAULT_PORT;
		if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
		return { host, port };
	} catch {
		return null;
	}
}

/** HTTP pairing URL encoded in the computer's QR code. */
export function buildCompanionPairUrl(host: string, port: number, token: string): string {
	return `http://${host}:${port}/companion/pair?token=${encodeURIComponent(token)}`;
}

/** Android APK deep link to hand off pairing into the native S-Pen shell. */
export function buildCompanionDeepLink(host: string, port: number, token: string): string {
	return `learnharness://pair?host=${encodeURIComponent(host)}&port=${port}&token=${encodeURIComponent(token)}`;
}

/** Parse either an HTTP pairing URL or a `learnharness://pair?...` deep link. */
export function parseCompanionPairTarget(raw: string): { host: string; port: number; token: string } | null {
	try {
		const url = new URL(raw.trim());
		if (url.protocol === "learnharness:" && url.hostname === "pair") {
			const host = url.searchParams.get("host")?.trim() ?? "";
			const port = Number(url.searchParams.get("port") ?? COMPANION_DEFAULT_PORT);
			const token = url.searchParams.get("token")?.trim() ?? "";
			if (!host || !token || !Number.isInteger(port) || port < 1 || port > 65535) return null;
			return { host, port, token };
		}
		if ((url.protocol === "http:" || url.protocol === "https:") && url.pathname === "/companion/pair") {
			const host = url.hostname.trim();
			const port = url.port ? Number(url.port) : COMPANION_DEFAULT_PORT;
			const token = url.searchParams.get("token")?.trim() ?? "";
			if (!host || !token || !Number.isInteger(port) || port < 1 || port > 65535) return null;
			return { host, port, token };
		}
		return null;
	} catch {
		return null;
	}
}

/** True when the browser cookie string carries `lh_companion_role=tablet`. */
export function isCompanionRoleCookie(cookieHeader: string | null | undefined): boolean {
	if (!cookieHeader) return false;
	for (const part of cookieHeader.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1) continue;
		if (part.slice(0, eq).trim() === COMPANION_ROLE_COOKIE && part.slice(eq + 1).trim() === "tablet") return true;
	}
	return false;
}

// ─── Android `window.lhAndroid` wire helpers ────────────────────────────────

export function companionProbeLine(): string {
	return "companion probe";
}

export function companionConnectPinLine(host: string, port: number, pin: string): string {
	return `companion connect-pin ${host.trim()} ${port} ${pin.trim()}`;
}

export function companionConnectTokenLine(host: string, port: number, token: string): string {
	return `companion connect-token ${host.trim()} ${port} ${token.trim()}`;
}

export function companionDisconnectLine(): string {
	return "companion disconnect";
}

/**
 * Parse a reply line from the Android shell:
 *   "companion status <connected|local> <host-or-dash> <port>"
 *   "companion error <message>"
 */
export function parseCompanionAndroidLine(line: string): CompanionAndroidState | null {
	const trimmed = line.trim();
	if (trimmed.startsWith("companion status ")) {
		const parts = trimmed.slice("companion status ".length).trim().split(/\s+/);
		const mode = parts[0];
		const hostRaw = parts[1] ?? "-";
		const portRaw = Number(parts[2] ?? COMPANION_DEFAULT_PORT);
		if (mode !== "connected" && mode !== "local") return null;
		return {
			connected: mode === "connected",
			lastHost: hostRaw === "-" ? "" : hostRaw,
			lastPort: Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : COMPANION_DEFAULT_PORT,
		};
	}
	if (trimmed.startsWith("companion error ")) {
		const error = trimmed.slice("companion error ".length).trim();
		return {
			connected: false,
			lastHost: "",
			lastPort: COMPANION_DEFAULT_PORT,
			error: error || "Couldn’t connect to your computer.",
		};
	}
	return null;
}
