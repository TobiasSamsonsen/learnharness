"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** The smallest a formula gets to stay on one line; one that would need less wraps at full size. */
const SMALLEST = 0.8;

/** The scale that puts a formula of this width on one line, 1 when it fits or when it is too wide to try. Pure. */
export function fitScale(natural: number, room: number): number {
	if (natural <= room || natural <= 0) return 1;
	const scale = room / natural;
	return scale >= SMALLEST ? Math.floor(scale * 100) / 100 : 1;
}

/**
 * Formulas that stand alone in their paragraph stay on one line when a little smaller is enough (owner, 2026-12-22): three
 * vectors beside each other must not leave the third one under the others. Math inside a sentence is not touched.
 */
export function FitMath({ children }: { children: ReactNode }) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const fit = () => {
			for (const p of el.querySelectorAll<HTMLElement>("p")) {
				const math = p.querySelector<HTMLElement>(".katex");
				if (!math || p.querySelectorAll(".katex").length !== 1 || p.textContent !== math.textContent) continue;
				math.style.fontSize = "";
				math.style.whiteSpace = "nowrap";
				math.style.maxWidth = "none";
				const scale = fitScale(math.getBoundingClientRect().width, p.clientWidth);
				const size = Number.parseFloat(getComputedStyle(math).fontSize);
				math.style.maxWidth = "";
				if (scale < 1) math.style.fontSize = `${size * scale}px`;
				else math.style.whiteSpace = "";
			}
		};
		// the text renders and the panel changes width after this: both change the size of the wrapper
		const observer = new ResizeObserver(fit);
		observer.observe(el);
		fit();
		return () => observer.disconnect();
	}, []);
	return <div ref={root}>{children}</div>;
}
