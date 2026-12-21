"use client";

import { useEffect } from "react";

/** Marks <html data-nav="keyboard"> while the learner moves with Tab, so the focus ring (globals.css) shows then and only
 *  then: a clicked control never lights up on a later key press (owner, 2026-10-01 and 2026-12-22). */
export function KeyboardNavMark() {
	useEffect(() => {
		const root = document.documentElement;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) root.dataset.nav = "keyboard";
		};
		const onPointer = () => delete root.dataset.nav;
		window.addEventListener("keydown", onKey, true);
		window.addEventListener("pointerdown", onPointer, true);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			window.removeEventListener("pointerdown", onPointer, true);
			delete root.dataset.nav;
		};
	}, []);
	return null;
}
