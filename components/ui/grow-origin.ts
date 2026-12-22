"use client";

import { useLayoutEffect, type RefObject } from "react";

interface Edges { left: number; top: number; right: number; bottom: number }

/** The point of a menu nearest to what opened it: it grows from there (docs/motion-plan.md, K7). Pure. */
export function growOrigin(anchor: Edges, box: { left: number; top: number; width: number; height: number }): string {
	const x = Math.min(Math.max((anchor.left + anchor.right) / 2 - box.left, 0), box.width);
	const above = (anchor.top + anchor.bottom) / 2 < box.top + box.height / 2;
	return `${Math.round(x)}px ${above ? "0%" : "100%"}`;
}

/** Sets it on the placed menu; its exit copy (exit-ghost.ts) takes it along. */
export function useGrowOrigin(ref: RefObject<HTMLElement | null>, anchor: () => Edges | null, placed: unknown): void {
	useLayoutEffect(() => {
		const el = ref.current;
		const from = placed ? anchor() : null;
		if (!el || !from) return;
		// it is already growing, from its middle: only that point and its full size can be trusted
		const seen = el.getBoundingClientRect(), width = el.offsetWidth, height = el.offsetHeight;
		el.style.transformOrigin = growOrigin(from, { left: (seen.left + seen.right - width) / 2, top: (seen.top + seen.bottom - height) / 2, width, height });
	}, [ref, placed]); // the anchor is read when the menu is placed
}
