"use client";

import { createContext, useContext, useEffect, useState, type RefObject } from "react";

// What the cards need of the session overlay (session-overlay.tsx), without the overlay and its chart renderer.

/** The expand seam: md-blocks' mermaid hover button calls openMermaid with
 *  the chart source; the figure card's fullscreen button calls openFigure
 *  with the raw svg (+ its invert state). The chat page (which provides
 *  this context) opens the overlay. Null when no chat page is mounted
 *  (sidebar previews etc.) — the buttons simply don't render there. */
export interface SessionImage {
	src: string;
	width: number;
	height: number;
	label?: string;
	opener?: HTMLButtonElement;
}

export const SessionMermaidContext = createContext<{
	openMermaid: (chart: string) => void;
	openFigure: (svg: string, inverted: boolean) => void;
	openImage?: (image: SessionImage) => void;
	/** The demo card's fullscreen button (owner, 2026-11-23): a fresh copy of the demo in the session overlay. */
	openDemo?: (demo: { html: string; title: string }, inverted: boolean) => void;
} | null>(null);

export function useSessionMermaid() {
	return useContext(SessionMermaidContext);
}

/** A chart svg's natural size — mermaid always emits a viewBox; this is the
 *  extent at zoom 1 (1 svg unit = 1 px), like the plan diagram's natural
 *  size. Figure svgs (2026-10-07) may declare width/height instead — that
 *  pair is the fallback. The final fallback covers a degenerate svg with
 *  neither. Pure. */
export function chartSize(svg: string): { w: number; h: number } {
	const m = /<svg[^>]*\bviewBox="([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)"/.exec(svg);
	if (m) {
		const w = Number.parseFloat(m[3]!);
		const h = Number.parseFloat(m[4]!);
		if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return { w, h };
	}
	const attr = (name: string): number | null => {
		const a = new RegExp(`<svg\\b[^>]*?\\b${name}\\s*=\\s*["'](\\d+(?:\\.\d+)?)(?:px)?["']`, "i").exec(svg);
		if (!a) return null;
		const n = Number.parseFloat(a[1]!);
		return Number.isFinite(n) && n > 0 ? n : null;
	};
	const w = attr("width");
	const h = attr("height");
	if (w !== null && h !== null) return { w, h };
	return { w: 600, h: 400 };
}

/** Resolved reading font stack after mount plus a font-load epoch counter, so
 *  Pele measures the chart's own container font and re-measures when webfonts
 *  finish loading even if the CSS font-family string did not change. */
export function useChartFont(targetRef?: RefObject<Element | null>): { fontFamily: string | undefined; fontEpoch: number } {
	const [state, setState] = useState<{ fontFamily: string | undefined; fontEpoch: number }>({
		fontFamily: undefined,
		fontEpoch: 0,
	});
	useEffect(() => {
		const refresh = (bumpEpoch = false) => {
			const next = resolvedChartFont(targetRef?.current);
			setState((prev) => {
				const epoch = bumpEpoch ? prev.fontEpoch + 1 : prev.fontEpoch;
				return prev.fontFamily === next && prev.fontEpoch === epoch ? prev : { fontFamily: next, fontEpoch: epoch };
			});
		};
		refresh(false);
		let cancelled = false;
		const onFontsLoaded = () => {
			if (!cancelled) refresh(true);
		};
		void document.fonts?.ready.then(onFontsLoaded);
		document.fonts?.addEventListener?.("loadingdone", onFontsLoaded);
		const observer = typeof MutationObserver !== "undefined" ? new MutationObserver(() => refresh(false)) : null;
		observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
		return () => {
			cancelled = true;
			document.fonts?.removeEventListener?.("loadingdone", onFontsLoaded);
			observer?.disconnect();
		};
	}, [targetRef]);
	return state;
}

/** Resolve the computed CSS prose font stack in the browser so Pele measures
 *  the same font CSS draws (`var(--font-prose)`), preventing box overflow on
 *  non-default or monospace reading fonts. Pass the chart's own container element
 *  so unrelated `.lh-prose` elements elsewhere in the page cannot skew it.
 *  Returns undefined during SSR. */
export function resolvedChartFont(el?: Element | null): string | undefined {
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") return undefined;
	const target = el ?? document.querySelector(".lh-prose");
	if (target) return getComputedStyle(target).fontFamily || undefined;
	const probe = document.createElement("span");
	probe.className = "lh-prose";
	probe.style.display = "none";
	document.body?.appendChild(probe);
	const family = getComputedStyle(probe).fontFamily || undefined;
	probe.remove();
	return family;
}
