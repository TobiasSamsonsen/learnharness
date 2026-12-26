"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { CompanionMode, CompanionStatus } from "@/src/core";
import { disconnectCompanion, isCompanionTablet, sendCompanionFocus } from "@/components/companion-client";
import { CompanionDialog } from "@/components/companion-dialog";
import { useOptionalServerEvent, useOptionalServerResync, useServerReachable } from "@/components/server-events";
import { setCompanionFastDrafts } from "@/components/sketch/ink-drafts";

/**
 * A TABLET CONNECTED TO A COMPUTER (PR #5; shell by the owner, 2026-12-22, docs/ui-overhaul-round-3-plan.md). One provider
 * per window, in the app shell. On the computer it says whether pairing is on and a tablet is there, and tells the tablet
 * which page is open, and which problem or question on it can be drawn on. On the tablet it follows those pages, unless
 * Following is off, and holds what companion-mode.tsx needs to open the pen page by itself.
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
	/** Sketch or Lesson on the tablet (companion-mode.tsx); null until the server has said. */
	mode: CompanionMode | null;
	setMode: (mode: CompanionMode) => void;
	/** Counts presses of Sketch or Lesson, on either device: pressing Sketch again opens a closed page. */
	press: number;
	/** The tablet: what the computer has open to draw on, and what it asked for while Following is off. */
	computerKey: string | null;
	asked: string | null;
	/** The tablet: pages the learner closed; they stay closed until Sketch is pressed. */
	closed: ReadonlySet<string>;
	closePen: (key: string) => void;
	/** The computer: this can be drawn on and is open. The answer takes it back. */
	offer: (key: string) => () => void;
	/** This session's model cannot read a drawing. The answer takes it back. */
	cannotDraw: () => () => void;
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
const takeBack = () => nothing;
const NONE: ReadonlySet<string> = new Set();
const CompanionContext = createContext<Companion>({
	tablet: false, hasTablet: false, status: null, reachable: true, busy: false, error: null, follow: true,
	setFollow: nothing, start: nothing, stop: nothing, newPin: nothing, disconnect: nothing, openPairing: nothing, say: nothing,
	mode: null, setMode: nothing, press: 0, computerKey: null, asked: null, closed: NONE, closePen: nothing, offer: takeBack, cannotDraw: takeBack,
});

export function useCompanion(): Companion {
	return useContext(CompanionContext);
}

/** Tests put a value here directly. */
export const CompanionValue = CompanionContext.Provider;

const FOLLOW_KEY = "lh:companion-follow";

/** Where the tablet goes when the computer says what it shows; null = stays. Sketch, pressed on the computer, takes it along even while
 *  Following is off, because the learner asked for it there (H5). Pure. */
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

	// the computer: what is open and can be drawn on; the last one to open counts
	const offers = useRef<string[]>([]);
	const [drawing, setDrawing] = useState<string | null>(null);
	const offer = useCallback((key: string) => {
		offers.current.push(key);
		setDrawing(key);
		return () => {
			const at = offers.current.lastIndexOf(key);
			if (at >= 0) offers.current.splice(at, 1);
			setDrawing(offers.current.at(-1) ?? null);
		};
	}, []);
	const unreadable = useRef(0);
	const cannotDraw = useCallback(() => {
		unreadable.current++;
		return () => void unreadable.current--;
	}, []);

	// the computer: say which page is open and what can be drawn on, when a tablet arrives and on every change
	const tell = useCallback((openSketch: boolean) => {
		if (!pathname) return;
		const chatId = /^\/chat\/([^/?#]+)/.exec(pathname)?.[1];
		void sendCompanionFocus({ path: pathname, ...(chatId ? { chatId } : {}), ...(drawing ? { sketchKey: drawing } : {}), ...(openSketch ? { openSketch } : {}) });
	}, [pathname, drawing]);
	useEffect(() => {
		if (hasTablet) tell(false);
	}, [hasTablet, tell]);

	// the tablet: go where the computer is
	useOptionalServerEvent("companion-focus", (e) => {
		if (!tablet) return;
		setStatus((s) => s && { ...s, focus: e });
		if (e.openSketch && e.sketchKey) setAsked(e.sketchKey);
		const target = followTarget(e, pathname, follow);
		if (target) router.push(target);
	});
	// Sketch or Lesson, pressed on either device
	const [press, setPress] = useState(0);
	const [asked, setAsked] = useState<string | null>(null);
	const [closed, setClosed] = useState(NONE);
	const closePen = useCallback((key: string) => {
		if (tablet) setClosed((was) => new Set([...was, key]));
	}, [tablet]);
	useOptionalServerEvent("companion-mode", (e) => {
		setStatus((s) => s && { ...s, mode: e.mode });
		setClosed(NONE);
		setPress((n) => n + 1);
	});
	const setMode = useCallback((mode: CompanionMode) => {
		if (mode === "sketch" && unreadable.current > 0) setNotice({ text: "This session's model can't read drawings, so no pen page opens." });
		setStatus((s) => s && { ...s, mode }); // at once; the event confirms it on both devices
		void fetch("/api/companion/mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) })
			.then((res) => {
				if (!res.ok) throw new Error(String(res.status));
				// from the computer the tablet comes along to this problem, also while Following is off
				if (mode === "sketch" && !tablet && drawing) tell(true);
			})
			.catch(() => {
				setNotice({ text: "The tablet could not be switched. Try again." });
				void refresh();
			});
	}, [tablet, drawing, tell, refresh]);
	const mode = status?.mode ?? null;
	const computerKey = status?.focus?.sketchKey ?? null;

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
		mode, setMode, press, computerKey, asked, closed, closePen, offer, cannotDraw,
	}), [tablet, hasTablet, status, reachable, busy, error, follow, setFollow, act, mode, setMode, press, computerKey, asked, closed, closePen, offer, cannotDraw]);

	return (
		<CompanionContext.Provider value={value}>
			{children}
			{/* takes no touches: a resting palm must hit nothing at the bottom edge */}
			{notice && <div role="status" data-testid="companion-notice" className="lh-card-enter pointer-events-none fixed bottom-[calc(1.25rem+var(--lh-safe-bottom))] left-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-container-highest px-5 py-3 text-center text-base text-foreground shadow-2xl">{notice.text}</div>}
			{pairing && <CompanionDialog onClose={() => setPairing(false)} />}
		</CompanionContext.Provider>
	);
}
