"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { lessMotion } from "./less-motion.ts";

/* Movements that follow from a change in the page (docs/motion-plan.md): the element already is where it goes, and is only
   shown coming from where it was. The curves are --lh-enter and --lh-move in globals.css. */

const ENTER = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const MOVE = "cubic-bezier(0.2, 0, 0, 1)";

function play(el: HTMLElement | null | undefined, from: Keyframe, to: Keyframe, duration: number, easing: string): void {
	if (!el || typeof el.animate !== "function" || lessMotion()) return;
	el.animate([from, to], { duration, easing });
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

/**
 * The filled shape behind the chosen one of a few (`[data-mark]`, laid over its button) moves there from the one chosen
 * before. The others must lie above it: it passes behind their words.
 */
export function useSlidingMark<T extends HTMLElement>(chosen: unknown): RefObject<T | null> {
	const group = useRef<T>(null);
	const was = useRef<{ chosen: unknown; x: number; y: number; w: number; h: number } | null>(null);
	useLayoutEffect(() => {
		const mark = group.current?.querySelector<HTMLElement>("[data-mark]");
		const button = mark?.parentElement;
		if (!group.current || !mark || !button) { was.current = null; return; }
		const g = group.current.getBoundingClientRect(), r = button.getBoundingClientRect();
		const now = { chosen, x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height };
		const old = was.current;
		was.current = now;
		if (!old || Object.is(old.chosen, chosen) || old.w === 0 || now.w === 0) return;
		const at = (x: number, y: number, w: number, h: number): Keyframe => ({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, right: "auto", bottom: "auto" });
		play(mark, at(old.x - now.x, old.y - now.y, old.w, old.h), at(0, 0, now.w, now.h), 300, MOVE);
	});
	return group;
}
