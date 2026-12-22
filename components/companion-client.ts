"use client";

import {
	companionConnectPinLine,
	companionDisconnectLine,
	companionProbeLine,
	isCompanionRoleCookie,
	parseCompanionAndroidLine,
	type CompanionAndroidState,
} from "@/src/core";

interface AndroidBridge {
	postMessage: (line: string) => void;
	addEventListener?: (type: "message", fn: (e: MessageEvent<string>) => void) => void;
	removeEventListener?: (type: "message", fn: (e: MessageEvent<string>) => void) => void;
}

function androidBridge(): AndroidBridge | null {
	if (typeof window === "undefined") return null;
	const b = (window as unknown as { lhAndroid?: Partial<AndroidBridge> }).lhAndroid;
	return b && typeof b.postMessage === "function" ? (b as AndroidBridge) : null;
}

export function hasAndroidCompanionBridge(): boolean {
	return androidBridge() !== null;
}

/** True when this browser/WebView is paired as a companion tablet via `lh_companion_role=tablet`. */
export function isCompanionTablet(): boolean {
	if (typeof document === "undefined") return false;
	return isCompanionRoleCookie(document.cookie);
}

// ─── Pending "Draw on tablet" sketch-open handoff ───────────────────────────

let pendingSketchKey: string | null = null;
const sketchListeners = new Set<(key: string) => void>();

export function requestSketchOpen(key: string): void {
	pendingSketchKey = key;
	for (const fn of [...sketchListeners]) fn(key);
}

/** Was this tablet asked to draw on this problem? The dock opens the page; the page itself takes the request (takeSketchRequest). */
export const sketchRequested = (key: string): boolean => pendingSketchKey === key;

export function takeSketchRequest(key: string): boolean {
	if (pendingSketchKey !== key) return false;
	pendingSketchKey = null;
	return true;
}

/** Draw on tablet, pressed on the computer: the tablet opens this problem's page with the pen, also while Following is off (H5). */
export function drawOnTablet(key: string): void {
	const path = window.location.pathname;
	const chatId = /^\/chat\/([^/?#]+)/.exec(path)?.[1];
	void sendCompanionFocus({ path, ...(chatId ? { chatId } : {}), sketchKey: key, openSketch: true });
}

export function subscribeSketchOpen(fn: (key: string) => void): () => void {
	sketchListeners.add(fn);
	return () => {
		sketchListeners.delete(fn);
	};
}

export async function sendCompanionFocus(input: { path: string; chatId?: string; sketchKey?: string; openSketch?: boolean }): Promise<void> {
	try {
		await fetch("/api/companion/focus", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		});
	} catch {
		// best effort
	}
}

export async function disconnectCompanion(): Promise<void> {
	try {
		// a computer that is gone must not hold the tablet back
		await fetch("/companion/logout", { method: "POST", signal: AbortSignal.timeout(1500) });
	} catch {
		// no contact: leaving works without it
	}
	const bridge = androidBridge();
	if (bridge) {
		bridge.postMessage(companionDisconnectLine());
		return;
	}
	if (typeof window !== "undefined") window.location.reload();
}

export function probeAndroidCompanion(onUpdate: (state: CompanionAndroidState) => void): () => void {
	const bridge = androidBridge();
	if (!bridge) return () => {};
	const onMsg = (e: MessageEvent<string>) => {
		const parsed = parseCompanionAndroidLine(String(e.data ?? ""));
		if (parsed) onUpdate(parsed);
	};
	bridge.addEventListener?.("message", onMsg);
	bridge.postMessage(companionProbeLine());
	return () => bridge.removeEventListener?.("message", onMsg);
}

export function connectAndroidToComputer(host: string, port: number, pin: string): boolean {
	const bridge = androidBridge();
	if (!bridge) return false;
	bridge.postMessage(companionConnectPinLine(host, port, pin));
	return true;
}
