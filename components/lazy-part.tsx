"use client";

import { lazy, Suspense, useState, type ComponentType, type ReactNode } from "react";

/**
 * A component whose code arrives when it is first drawn, for the heavy parts most pages never show (the diagram engines,
 * the settings dialog). `load` is one dynamic import; the bundler gives it a file of its own.
 *
 *   const Chart = lazyPart(() => import("./chart").then((m) => m.Chart));
 *   Chart.preload();   // fetch it now, for example when the browser is idle
 *
 * Once the code is here a new mount draws in the same pass, with no fallback frame. The server renders it in place.
 * A failed load is forgotten, so the next mount tries again.
 */
export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
	let loaded: ComponentType<P> | undefined;
	let loading: Promise<ComponentType<P>> | undefined;
	const preload = () => loading ??= load().then(
		(part) => (loaded = part),
		(error) => { loading = undefined; throw error; },
	);
	const later = () => lazy(() => preload().then((part) => ({ default: part })));
	let Later = later();
	function Part(props: P) {
		// chosen once per mount: switching from the lazy wrapper to the part itself would throw the mount's state away
		const [Chosen] = useState<ComponentType<P>>(() => {
			if (loaded) return loaded;
			if (!loading) Later = later();
			return Later as unknown as ComponentType<P>;
		});
		return <Suspense fallback={fallback}><Chosen {...props} /></Suspense>;
	}
	Part.preload = () => preload().then(() => undefined, () => undefined);
	return Part;
}

/** Run once the page has loaded and the browser has nothing better to do. Returns the undo. */
export function whenIdle(run: () => void): () => void {
	if (typeof window === "undefined") return () => {};
	if (typeof window.requestIdleCallback !== "function") {
		const timer = window.setTimeout(run, 2000);
		return () => window.clearTimeout(timer);
	}
	const id = window.requestIdleCallback(run, { timeout: 10_000 });
	return () => window.cancelIdleCallback(id);
}
