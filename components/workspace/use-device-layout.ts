"use client";

import { useEffect, useState } from "react";

/** Which problem page this screen gets (owner, 2026-12-22, C9): a phone is narrow; a tablet is wider and touched; anything else is a computer. */
export type DeviceLayout = "phone" | "tablet" | "computer";

/** The same line the navigation changes at (components/shell/nav.tsx). */
export const PHONE_MAX = 700;

export function deviceLayoutOf(width: number, coarse: boolean): DeviceLayout {
	return width < PHONE_MAX ? "phone" : coarse ? "tablet" : "computer";
}

const read = (): DeviceLayout =>
	typeof window === "undefined" ? "computer" : deviceLayoutOf(window.innerWidth || PHONE_MAX, window.matchMedia?.("(pointer: coarse)").matches ?? false);

/** Follows a rotation, a resized window and a plugged-in mouse. */
export function useDeviceLayout(): DeviceLayout {
	const [layout, setLayout] = useState<DeviceLayout>(read);
	useEffect(() => {
		const sync = () => setLayout(read());
		sync();
		const coarse = window.matchMedia?.("(pointer: coarse)");
		window.addEventListener("resize", sync);
		coarse?.addEventListener?.("change", sync);
		return () => {
			window.removeEventListener("resize", sync);
			coarse?.removeEventListener?.("change", sync);
		};
	}, []);
	return layout;
}

const TOOL_KEY = "lh:problem-tool";

/** Pen or keyboard, as last used on this device; a tablet starts with the pen, everything else with typing. */
export function loadSurface(layout: DeviceLayout): "pen" | "type" {
	try {
		const stored = window.localStorage.getItem(TOOL_KEY);
		if (stored === "pen" || stored === "type") return stored;
	} catch {
		// remembering is a convenience
	}
	return layout === "tablet" ? "pen" : "type";
}

export function saveSurface(surface: "pen" | "type"): void {
	try {
		window.localStorage.setItem(TOOL_KEY, surface);
	} catch {
		// remembering is a convenience
	}
}
