"use client";

import { cloneElement, isValidElement, useInsertionEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref, type RefCallback } from "react";

/**
 * What comes in also goes out (docs/motion-plan.md): `<Leave>{open && <aside data-motion="left">…</aside>}</Leave>`.
 *
 * When the child goes away, its last picture stays until its way out is done: inert, without its touch hole over the pen
 * layer, marked `data-leaving`. The styles (globals.css `[data-motion]`) are transitions, not keyframes, so a movement that is
 * turned around halfway goes back from where it is. A child that is there when the page opens does not move in by itself:
 * the page it came with already moves (`data-still`).
 *
 * The child is one element that takes `data-*` props, `inert` and a ref.
 */
type Shown = ReactElement<Record<string, unknown> & { ref?: Ref<HTMLElement> }>;

function assign(ref: Ref<HTMLElement> | undefined, node: HTMLElement | null): void {
	if (typeof ref === "function") ref(node);
	else if (ref) ref.current = node;
}

export function Leave({ children }: { children: ReactNode }) {
	const child = isValidElement(children) ? (children as Shown) : null;
	const [held, setHeld] = useState(child);
	const [still, setStill] = useState(child !== null);
	if (child && child !== held) setHeld(child);
	const node = useRef<HTMLElement | null>(null);
	const leaving = !child && held !== null;
	if (leaving && still) setStill(false);

	useLayoutEffect(() => {
		if (!leaving) return;
		let live = true;
		const done = () => { if (live) setHeld(null); };
		// asking for the animations applies the leaving styles first, so its own transitions are in the list
		const running = node.current?.getAnimations?.() ?? [];
		if (running.length === 0) done();
		else void Promise.allSettled(running.map((a) => a.finished)).then(done);
		return () => { live = false; };
	}, [leaving]);

	const shown = child ?? held;
	const own = shown?.props.ref;
	const ref = useRef<RefCallback<HTMLElement>>(undefined);
	const ownRef = useRef(own);
	useInsertionEffect(() => { ownRef.current = own; }); // before React hands out refs in the same commit
	ref.current ??= (el) => {
		node.current = el;
		assign(ownRef.current, el);
	};
	if (!shown) return null;
	return cloneElement(shown, {
		ref: ref.current,
		"data-still": still ? "" : undefined,
		...(leaving ? { "data-leaving": "", "data-ink-hole": undefined, "aria-hidden": true, inert: true, role: undefined } : {}),
	});
}
