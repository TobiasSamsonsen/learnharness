"use client";

import { useLayoutEffect, type RefObject } from "react";

/**
 * Exit motion for overlays (UI overhaul, 2026-12-22; docs/dialog-overlay-contract.md "Leaving").
 *
 * A closing dialog, sheet or menu is gone AT ONCE for everything that matters: its layer unregisters, focus returns,
 * Escape and Back go to what is underneath. Only its picture stays a moment: an inert copy, with no ids, roles or test
 * ids, plays the way out (globals.css `[data-lh-ghost]`) and is removed. So no caller has to know that closing takes
 * time, and nothing can be pressed on the way out.
 */

/** Longer than every exit animation in globals.css; the copy is removed even if no animation runs. */
const GHOST_MS = 260;

/** Things whose copy would load, play or show nothing. */
const HEAVY = "iframe, video, audio, object, embed, script";

export function leaveGhost(node: HTMLElement, host: HTMLElement | null): HTMLElement | null {
	const doc = node.ownerDocument;
	const view = doc.defaultView;
	// no animation engine (tests, very old webviews) or reduced motion: just close
	if (!view || typeof node.animate !== "function" || view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return null;
	if (!node.isConnected || view.getComputedStyle(node).visibility === "hidden") return null;
	const scrolled = [node, ...node.querySelectorAll<HTMLElement>("*")].flatMap((el, i) => (el.scrollTop || el.scrollLeft ? [[i, el.scrollTop, el.scrollLeft] as const] : []));
	const ghost = node.cloneNode(true) as HTMLElement;
	const all = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
	for (const el of all) for (const name of ["id", "role", "data-testid", "data-interaction-layer", "data-interaction-popup-host", "data-lh-menu", "data-lh-popover", "data-ink-hole", "aria-modal", "autofocus"]) el.removeAttribute(name);
	ghost.setAttribute("data-lh-ghost", "");
	ghost.setAttribute("aria-hidden", "true");
	ghost.inert = true;
	ghost.style.pointerEvents = "none";
	(host?.isConnected ? host : doc.body).append(ghost);
	for (const [i, top, left] of scrolled) all[i]?.scrollTo(left, top);
	for (const el of ghost.querySelectorAll(HEAVY)) el.remove();
	view.setTimeout(() => ghost.remove(), GHOST_MS);
	return ghost;
}

/** Leave a ghost of `ref`'s element when the component goes away: on the page, or in `host` when the layer lived inside one
 *  (over the pen layer nothing outside the sketch page is visible). */
export function useExitGhost(ref: RefObject<HTMLElement | null>, enabled = true, host: HTMLElement | null = null): void {
	useLayoutEffect(() => {
		if (!enabled) return;
		// the element at cleanup, not at mount: a placed menu replaces its measuring element
		return () => { const node = ref.current; if (node) leaveGhost(node, host); };
	}, [ref, enabled, host]);
}
