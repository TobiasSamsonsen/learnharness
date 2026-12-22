"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { lessMotion } from "./less-motion.ts";

/* Movements that follow from a change in the page (docs/motion-plan.md): the element already is where it goes, and is only
   shown coming from where it was. The curves are --lh-enter and --lh-move in globals.css. */

const ENTER = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const MOVE = "cubic-bezier(0.2, 0, 0, 1)";

const moves = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && typeof el.animate === "function" && !lessMotion();

function play(el: HTMLElement | null | undefined, from: Keyframe, to: Keyframe, duration: number, easing: string): void {
	if (moves(el)) el.animate([from, to], { duration, easing });
}

/** Runs \`onChange\` in the commit that changed \`value\`, never for the first one. */
export function useOnChange<T>(value: T, onChange: (now: T) => void): void {
	const last = useRef(value);
	useLayoutEffect(() => {
		if (Object.is(last.current, value)) return;
		last.current = value;
		onChange(value);
	});
}

/** Something moved aside or back: \`from\` is where it stood, seen from where it stands now. */
export function slideFrom(el: HTMLElement | null | undefined, from: string): void {
	play(el, { transform: from }, { transform: "none" }, 300, MOVE);
}

/** New content in the same place. */
export function comeIn(el: HTMLElement | null | undefined): void {
	play(el, { opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }, 300, ENTER);
}

const FADE_OUT_MS = 90;

/**
 * Fade through (tabs, another day): the box keeps showing the old choice while it fades, then the new one comes in. Returns
 * what to show in the box now. What was pressed (the tab itself) follows `value` at once.
 */
export function useFadeThrough<T>(value: T): [T, RefObject<HTMLDivElement | null>] {
	const box = useRef<HTMLDivElement>(null);
	const [shown, setShown] = useState({ value });
	const last = useRef(value);
	/** How far the box had faded when it was turned around. */
	const faded = useRef(1);
	useLayoutEffect(() => {
		const el = box.current;
		const from = faded.current;
		faded.current = 1;
		if (!Object.is(last.current, shown.value)) {
			last.current = shown.value;
			comeIn(el);
		} else if (from < 1 && Object.is(shown.value, value)) play(el, { opacity: from }, { opacity: 1 }, 150, "linear");
		if (Object.is(shown.value, value)) return;
		if (!moves(el)) { setShown({ value }); return; }
		const out = el.animate([{ opacity: Math.min(from, Number(getComputedStyle(el).opacity)) }, { opacity: 0 }], { duration: FADE_OUT_MS, easing: "linear", fill: "forwards" });
		const next = setTimeout(() => setShown({ value }), FADE_OUT_MS);
		return () => {
			clearTimeout(next);
			faded.current = Number(getComputedStyle(el).opacity);
			out.cancel();
		};
	}, [value, shown]);
	return [shown.value, box];
}

/**
 * The shape that marks the chosen one of a few (`[data-mark]`, inside its button) moves there from the one chosen before. A
 * filled one must lie under the others: it passes behind their words.
 */
export function useSlidingMark<T extends HTMLElement>(chosen: unknown): RefObject<T | null> {
	const group = useRef<T>(null);
	const was = useRef<{ chosen: unknown; x: number; y: number; w: number; h: number } | null>(null);
	useLayoutEffect(() => {
		const mark = group.current?.querySelector<HTMLElement>("[data-mark]");
		const button = mark?.parentElement;
		if (!group.current || !mark || !button) { was.current = null; return; }
		const old = was.current;
		if (old && Object.is(old.chosen, chosen) && mark.getAnimations?.().length) return; // still on its way: not where it belongs
		const g = group.current.getBoundingClientRect(), b = button.getBoundingClientRect(), r = mark.getBoundingClientRect();
		const now = { chosen, x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height };
		const inX = r.left - b.left, inY = r.top - b.top;
		was.current = now;
		if (!old || Object.is(old.chosen, chosen) || old.w === 0 || now.w === 0) return;
		const at = (x: number, y: number, w: number, h: number): Keyframe => ({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, right: "auto", bottom: "auto" });
		play(mark, at(inX + old.x - now.x, inY + old.y - now.y, old.w, old.h), at(inX, inY, now.w, now.h), 300, MOVE);
	});
	return group;
}
