"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { CompanionStatus } from "@/src/core";
import { disconnectCompanion, isCompanionTablet, requestSketchOpen, sendCompanionFocus } from "@/components/companion-client";
import { CompanionDialog } from "@/components/companion-dialog";
import { useOptionalServerEvent, useOptionalServerResync, useServerReachable } from "@/components/server-events";
import { setCompanionFastDrafts } from "@/components/sketch/ink-drafts";

/**
 * A TABLET CONNECTED TO A COMPUTER (PR #5; shell by the owner, 2026-12-22, docs/ui-overhaul-round-3-plan.md). One provider
 * per window, in the app shell. On the computer it says whether pairing is on and a tablet is there, and tells the tablet
 * which page is open. On the tablet it follows those pages, unless Following is off.
 */
export interface Companion {
	/** This window is the connected tablet. */
	tablet: boolean;
	/** This window is the computer and a tablet is connected to it now. */
	hasTablet: boolean;
	status: CompanionStatus | null;
	/** The tablet can reach the computer. */
	reachable: boolean;
	busy: boolean;
	error: string | null;
	follow: boolean;
	setFollow: (on: boolean) => void;
	start: () => void;
	stop: () => void;
	newPin: () => void;
	disconnect: () => void;
	/** Open the pairing dialog. */
	openPairing: () => void;
	/** Say something for a moment, over whatever is on screen. */
	say: (text: string) => void;
}

const nothing = () => {};
const CompanionContext = createContext<Companion>({
	tablet: false, hasTablet: false, status: null, reachable: true, busy: false, error: null, follow: true,
	setFollow: nothing, start: nothing, stop: nothing, newPin: nothing, disconnect: nothing, openPairing: nothing, say: nothing,
});

export function useCompanion(): Companion {
	return useContext(CompanionContext);
}

/** Tests put a value here directly. */
export const CompanionValue = CompanionContext.Provider;

const FOLLOW_KEY = "lh:companion-follow";

/** Where the tablet goes when the computer says what it shows; null = stays. "Draw on tablet" takes it along even while Following is
 *  off, because the learner asked for it there (H5). Pure. */
export function followTarget(focus: { path?: string; openSketch?: boolean } | null | undefined, here: string | null, follow: boolean): string | null {
	if (!focus?.path || focus.path === here) return null;
	return follow || focus.openSketch ? focus.path : null;
}

export function CompanionProvider({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	const router = useRouter();
	const reachable = useServerReachable();
	const [status, setStatus] = useState<CompanionStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [pairing, setPairing] = useState(false);
	const [notice, setNotice] = useState<{ text: string } | null>(null);
	useEffect(() => {
		if (!notice) return;
		const t = setTimeout(() => setNotice(null), 7000);
		return () => clearTimeout(t);
	}, [notice]);
	// read after the first render: the server's markup cannot know it
	const [tablet, setTablet] = useState(false);
	const [follow, setFollowState] = useState(true);
	useEffect(() => {
		setTablet(isCompanionTablet());
		try {
			if (sessionStorage.getItem(FOLLOW_KEY) === "0") setFollowState(false);
		} catch {
			// storage is off: following is on
		}
	}, []);

	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/companion", { cache: "no-store" });
			if (res.ok) setStatus((await res.json()) as CompanionStatus);
		} catch {
			// offline: the next event or reconnect asks again
		}
	}, []);
	useEffect(() => void refresh(), [refresh]);
	useOptionalServerEvent("companion-changed", () => void refresh());
	useOptionalServerResync(() => void refresh());

	const connected = (status?.connectedCount ?? 0) > 0;
	const hasTablet = !tablet && Boolean(status?.active) && connected;
	useEffect(() => setCompanionFastDrafts(tablet || hasTablet), [tablet, hasTablet]);

	const act = useCallback(async (action: "start" | "stop" | "rotate") => {
		setBusy(true);
		setError(null);
		try {
			const res = await fetch("/api/companion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
			if (!res.ok) throw new Error(String(res.status));
			setStatus((await res.json()) as CompanionStatus);
		} catch {
			setError(action === "start" ? "Pairing could not start. Try again." : "That did not work. Try again.");
		} finally {
			setBusy(false);
		}
	}, []);

	// the computer: say which page is open, when a tablet arrives and on every move
	useEffect(() => {
		if (!hasTablet || !pathname) return;
		const chatId = /^\/chat\/([^/?#]+)/.exec(pathname)?.[1];
		void sendCompanionFocus({ path: pathname, ...(chatId ? { chatId } : {}) });
	}, [hasTablet, pathname]);

	// the tablet: go where the computer is
	useOptionalServerEvent("companion-focus", (e) => {
		if (!tablet) return;
		if (e.openSketch && e.sketchKey) requestSketchOpen(e.sketchKey);
		const target = followTarget(e, pathname, follow);
		if (target) router.push(target);
	});
	const focusPath = status?.focus?.path;
	const setFollow = useCallback((on: boolean) => {
		setFollowState(on);
		try {
			sessionStorage.setItem(FOLLOW_KEY, on ? "1" : "0");
		} catch {
			// storage is off: it holds until the page is loaded again
		}
		if (!on) return;
		// back to following: catch up with the page the computer is on now
		void fetch("/api/companion", { cache: "no-store" })
			.then((r) => r.json() as Promise<CompanionStatus>)
			.then((s) => s.focus?.path, () => focusPath)
			.then((path) => {
				const target = followTarget({ path }, window.location.pathname, true);
				if (target) router.push(target);
			});
	}, [router, focusPath]);

	const value = useMemo<Companion>(() => ({
		tablet, hasTablet, status, reachable, busy, error, follow, setFollow,
		start: () => void act("start"),
		stop: () => void act("stop"),
		newPin: () => void act("rotate"),
		disconnect: () => void disconnectCompanion(),
		openPairing: () => setPairing(true),
		say: (text) => setNotice({ text }),
	}), [tablet, hasTablet, status, reachable, busy, error, follow, setFollow, act]);

	return (
		<CompanionContext.Provider value={value}>
			{children}
			{/* takes no touches: a resting palm must hit nothing at the bottom edge */}
			{notice && <div role="status" data-testid="companion-notice" className="lh-card-enter pointer-events-none fixed bottom-[calc(1.25rem+var(--lh-safe-bottom))] left-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-container-highest px-5 py-3 text-center text-base text-foreground shadow-2xl">{notice.text}</div>}
			{pairing && <CompanionDialog onClose={() => setPairing(false)} />}
		</CompanionContext.Provider>
	);
}
