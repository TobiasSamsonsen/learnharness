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

let sending: Promise<void> = Promise.resolve();

/** What the computer has open. One after the other: a page and the problem on it may change in the same moment, and the last one must win. */
export function sendCompanionFocus(input: { path: string; chatId?: string; sketchKey?: string; openSketch?: boolean }): Promise<void> {
	sending = sending.then(async () => {
		try {
			await fetch("/api/companion/focus", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
		} catch {
			// best effort
		}
	});
	return sending;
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
