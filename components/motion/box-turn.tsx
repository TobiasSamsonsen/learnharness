"use client";

import { useLayoutEffect, useRef } from "react";
import { leaveGhost } from "../ui/exit-ghost.ts";

/**
 * Inside the keyed content of a box (the question box: question, result, composer): when the content is replaced, a still
 * copy of the old one fades out on its spot while the new one waits to come in (globals.css, `data-dock-box`). The copy lies
 * outside the box's layout, so the way the box measures its own height is untouched (docs/motion-plan.md K15).
 */
export function BoxTurn() {
	const mark = useRef<HTMLSpanElement>(null);
	const copy = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => {
		copy.current?.remove(); // React's development double run: nothing was replaced
		const content = mark.current?.parentElement;
		const box = content?.parentElement;
		if (!content || !box) return;
		return () => {
			const at = content.getBoundingClientRect(), frame = box.getBoundingClientRect();
			const ghost = leaveGhost(content, box);
			copy.current = ghost;
			if (ghost) Object.assign(ghost.style, { position: "absolute", top: `${at.top - frame.top - box.clientTop}px`, left: "0", right: "0" });
		};
	}, []);
	return <span ref={mark} hidden />;
}
