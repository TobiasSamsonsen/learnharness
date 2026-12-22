"use client";

import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MenuShell } from "@/components/menu-shell";
import { DeleteSessionDialog } from "@/components/delete-session-dialog";
import { clearOpeningPrompt } from "@/components/opening-prompt";
import type { ChatDeleteMode, ThemeMode } from "@/src/core";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, DumbbellIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PlusIcon, SearchIcon, SettingsIcon, TabletIcon, XIcon } from "lucide-react";
import { ActivitySection } from "@/components/activity-dock";
import { CoursesSection } from "@/components/courses-section";
import { ScheduleSection } from "@/components/today-section";
import { CoverageMenuBlock } from "@/components/extraction-coverage";
import { LhMark } from "@/components/lh-mark";
import { BrailleSpinner } from "@/components/braille-spinner";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { SettingsDialogProvider, useSettingsDialog } from "@/components/settings/settings-dialog.tsx";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/components/settings/appearance";
import type { StartupMessageOffer } from "@/components/startup-message";
import { sidebarNameFont } from "@/components/sidebar-folders";
import { courseMatches, fuzzyScore } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";
import type { ChatListItem, CourseSummary } from "@/src/core";
import { kbdEventForAction } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { PluginWidgets } from "@/components/plugins";
import { PluginSidebarActions } from "@/components/plugin-chrome";
import { HostContentRootContext, HostRouteLifetimeProvider } from "@/components/host-content-root";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import ClaudeSigninPopup from "@/components/claude-signin-popup";
import { CompanionController } from "@/components/companion-controller";
import { CompanionDialog } from "@/components/companion-dialog";
import { useCompanionStatus } from "@/components/companion-client";
import { InteractionLayersProvider, useInteractionLayer, useInteractionLayers, useOptionalInteractionLayers } from "@/components/interaction-layers";
import { useSwipe } from "./use-swipe.ts";
import { dragDrawer, releaseDrawer } from "./drawer-swipe.ts";
import { SwipeRow } from "./swipe-row.tsx";

/**
 * Toggleable sidebar — NOT a modal drawer: no backdrop, no focus theft. It
 * sits inline next to the content and can stay open while working in a
 * session. Open state persists across pages (provider lives in the root
 * layout) and across reloads (localStorage).
 */

const STORAGE_KEY = "lh:sidebar-open";

/*
 * Narrow-window behavior (owner, 2026-09-17): below SIDEBAR_AUTOCLOSE the
 * sidebar would squeeze the page below the 640px window floor (the two
 * numbers compose: 640 + 288 sidebar = 928), so it auto-closes — and
 * auto-RESTORES when the window widens again (owner choice: the sidebar
 * pops back, not a manual re-open). The whole behavior is one expression:
 * rendered = pref && !narrow, where pref is the persisted user choice.
 * Manual closes persist and stay closed; auto-close does not touch the
 * preference. Opening the sidebar while narrow asks the Electron shell to
 * widen the window to the threshold (window.lh.expandWindow, IPC in
 * electron/main.cjs) — the resize listener flips `narrow` and the sidebar
 * appears. In the plain browser there is no window to widen and no
 * suppression — a narrow tab opens the sidebar if the user says so.
 *
 * Mirrors SIDEBAR_AUTOCLOSE in electron/main.cjs — keep in sync.
 */
import type { ChatGPTControlBridge, NativeSubscriptionControlBridge } from "@/src/core";
import type { UpdateState } from "@/components/settings/update-settings.tsx";
import { FilePathDropZone } from "@/components/file-path-drop-zone";
import type { DesktopUIPreferences } from "@/components/ui-preferences";
export const SIDEBAR_AUTOCLOSE = 928;

// Module scope, guarded for SSR (the server has no navigator).
const IS_ELECTRON = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

/*
 * THE DRAWER (M5, owner 2026-10-26): below 1024px (Tailwind's `lg`, the
 * same line the settings dialog goes full-screen at) a plain browser or
 * WebView shows the sidebar as a MODAL overlay drawer — dimmed backdrop,
 * closed by default, closed by the backdrop, Esc, or picking anything —
 * instead of squeezing the page. Its open state is its own: it never reads
 * or writes the stored inline preference (`lh:sidebar-open`), which keeps
 * meaning "open on a wide screen". Electron keeps its 928px auto-close
 * above and never takes the drawer.
 */
export const DRAWER_QUERY = "(width < 64rem)";

/** A click this soon after a row's context menu opened is the release of the
 *  long-press that opened it, not a tap (ms). */
const CTX_RELEASE_GUARD_MS = 600;

declare global {
	interface Window {
		/** Preload bridge (electron/preload.cjs) — Electron only, absent in the browser. */
		lh?: {
			/** Read-only host OS; determines the native-control gutter. */
			platform?: string;
			/** Resolve an OS-backed File without copying/uploading its contents. */
			getPathForFile?: (file: File) => string;
			/** Choose one original directory path, without reading its contents. */
			chooseAttachmentFolder?: () => Promise<string | null>;
			/** macOS: ask for access to attached paths in Downloads/Desktop/Documents; resolves the folders still denied. */
			checkFileAccess?: (paths: string[]) => Promise<string[]>;
			/** macOS: open System Settings → Privacy & Security → Files and Folders. */
			openFileAccessSettings?: () => Promise<void>;
			/** Upstream's startup announcement (switched off in the fork: electron/main.cjs STARTUP_MESSAGES). */
			takeStartupMessage?: () => Promise<StartupMessageOffer | null>;
			dismissStartupMessage?: (id: string) => Promise<boolean>;
			/** Open only the app-owned community plugins directory. */
			openPluginsFolder?: () => Promise<void>;
			/** Host-owned device UI preferences. Not a plugin API. */
			uiPreferences?: DesktopUIPreferences;
			/** External Next desktop-dev uses the server's web connections. */
			subscriptionTransport?: "desktop" | "web";
			openSubscriptionBrowser?: (action: string) => Promise<void>;
			chatgpt?: ChatGPTControlBridge;
			subscriptions?: NativeSubscriptionControlBridge;
			/** Optional minimum viewport width in CSS pixels; no argument keeps the sidebar behavior. */
			expandWindow: (minimumCssWidth?: number) => void;
			/** Native chrome follows the active theme (theme wave): main sets
			 *  themeSource and repaints the window background / overlay. */
			setAppearance?: (a: { mode: ThemeMode; background: string }) => void;
			/** The zoom truth (owner round 7): subscribes to "lh:zoom" pushes; returns unsubscribe. */
			onZoom?: (cb: (factor: number) => void) => () => void;
			getZoom?: () => Promise<number>;
			/** Observational update events and a snapshot for late subscribers. */
			onUpdateStatus?: (cb: (status: UpdateState) => void) => () => void;
			getUpdateState?: () => Promise<UpdateState>;
			/** Explicit manual check also downloads and stages available updates. */
			checkForUpdates?: () => Promise<void>;
			installUpdate?: () => void;
			onOpenSettings?: (cb: (section: string) => void) => () => void;
		};
	}
}

const SidebarContext = createContext<{
	/** Effective: is the sidebar showing right now (inline column or drawer)? */
	open: boolean;
	/** The user's open choice before the narrow-window rule (upstream). */
	requestedOpen: boolean;
	toggle: () => void;
	/** Below the drawer breakpoint (plain browser/WebView only). */
	overlay: boolean;
	/** Close the drawer (no-op inline) — picking a destination calls it. */
	close: () => void;
}>({
	open: false,
	requestedOpen: false,
	toggle: () => {},
	overlay: false,
	close: () => {},
});

export function useSidebar() {
	return useContext(SidebarContext);
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
	useEffect(() => {
		const bridge = window.lh?.chatgpt;
		if (!bridge) return;
		const off = bridge.onChange((notifyCatalogReaders) => {
			if (notifyCatalogReaders !== false) notifySettingsSaved("keys");
		});
		notifySettingsSaved("keys"); // cover changes missed before this root-lifetime subscription
		return off;
	}, []);
	// Start closed so server and client first-render agree (no hydration
	// mismatch); the stored value is applied after mount.
	const [open, setOpen] = useState(false);
	const [narrow, setNarrow] = useState(false);
	const [mounted, setMounted] = useState(false);
	// The drawer: its own state, never persisted. `overlay` is read in a
	// LAYOUT effect so a tablet never paints the inline-open sidebar first.
	const [overlay, setOverlay] = useState(false);
	const [drawerOpen, setDrawerOpen] = useState(false);
	useLayoutEffect(() => {
		if (IS_ELECTRON || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia(DRAWER_QUERY);
		const sync = () => setOverlay(mq.matches);
		sync();
		mq.addEventListener("change", sync);
		return () => mq.removeEventListener("change", sync);
	}, []);
	const pathname = usePathname();
	// Any navigation closes the drawer (links, session rows, the keyboard).
	useEffect(() => {
		setDrawerOpen(false);
	}, [pathname]);
	const close = useCallback(() => setDrawerOpen(false), []);

	useEffect(() => {
		// Electron shell detection (merged chrome, 2026-09-17): keys the
		// .lh-electron CSS (app/globals.css) that turns the header bands
		// into the window's drag surface. Post-mount only — server HTML
		// and first client render must agree (no hydration mismatch),
		// and in the plain browser the class never appears.
		if (IS_ELECTRON) {
			document.documentElement.classList.add("lh-electron");
			document.documentElement.dataset.lhPlatform = window.lh?.platform ?? "";
		}

		// THE ZOOM TRUTH (owner round 7, 2026-10-05): ⌘±/⌘0 zoom the UI
		// (Electron zoomFactor) while the native traffic lights stay
		// physical-fixed — the CSS gutter lengths divide by this factor so
		// their RENDERED size never moves. getZoom covers the first-paint
		// race; every later change arrives as an lh:zoom push.
		const setZoomVar = (factor: number) =>
			document.documentElement.style.setProperty("--lh-zoom", String(factor));
		const off = window.lh?.onZoom?.(setZoomVar);
		void window.lh?.getZoom?.().then(setZoomVar);

		const stored = localStorage.getItem(STORAGE_KEY);
		// Default: open (first run introduces the sidebar).
		setOpen(stored === null ? true : stored === "1");
		setMounted(true);
		return () => off?.();
	}, []);

	// Narrow-window auto-close/auto-restore (see SIDEBAR_AUTOCLOSE note):
	// fires only on actual resizes — a boolean compare, no layout work.
	// Both this and the mount effect land before the first paint, so a
	// narrow window never flashes the open sidebar on load.
	useEffect(() => {
		if (!IS_ELECTRON) return; // plain-browser tabs open freely
		const onResize = () => setNarrow(window.innerWidth < SIDEBAR_AUTOCLOSE);
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const toggle = useCallback(() => {
		if (overlay) {
			setDrawerOpen((v) => !v);
			return;
		}
		// Opening while narrow (auto-closed, or the user's own closed-at-
		// narrow): ask the shell to widen to the threshold — the resize
		// listener flips `narrow` and the sidebar appears. The preference
		// persists like any other open, so a restart at a narrow width
		// still auto-restores when widened.
		if (narrow && !open) {
			localStorage.setItem(STORAGE_KEY, "0");
			setOpen(true);
			window.lh?.expandWindow();
			return;
		}
		setOpen((v) => {
			localStorage.setItem(STORAGE_KEY, v ? "0" : "1");
			return !v;
		});
	}, [narrow, open, overlay]);

	// ⌘B: the global shortcut dispatches kbdEventForAction("toggle-sidebar")
	// and the context answers on exactly that name — the shared spelling
	// is the fix for the interlude bug (the listener sat on the pre-
	// convention name "lh:toggle-sidebar" while the dispatcher sent
	// "lh:kbd-toggle-sidebar", so ⌘B silently did nothing; owner
	// 2026-09-25).
	useEffect(() => {
		const event = kbdEventForAction("toggle-sidebar");
		const onToggle = () => toggle();
		window.addEventListener(event, onToggle);
		return () => window.removeEventListener(event, onToggle);
	}, [toggle]);

	return (
		<SidebarContext.Provider value={{ open: overlay ? drawerOpen : open && !narrow, requestedOpen: open, toggle, overlay, close }}>
			{/* transitions gated on mount: no slide-in flash on page load */}
			<div className={cn("flex h-dvh", mounted && "[&_.sidebar-motion]:transition-[width,margin,opacity]")}>{children}</div>
		</SidebarContext.Provider>
	);
}

const sidebarToggleFootprint = (open: boolean) => cn("sidebar-motion h-9 shrink-0 duration-200",
	open ? "w-0 -mr-3" : "w-9 mr-0 lh-closed-toggle");

/** Reserve the toggle's animated width and native traffic-light gutter
 * in a separate paint layer without adding a second control or drag mask. */
export function SidebarToggleSpacer() {
	const { open } = useSidebar();
	return <span aria-hidden="true" className={sidebarToggleFootprint(open)} />;
}

/** Hamburger for page headers — only visible when the sidebar is closed.
 *
 *  Owner, round 6c: the toggle is ALWAYS MOUNTED, owning a slot whose
 *  width+margin animate in LOCKSTEP with the sidebar's own width
 *  transition (same duration-200, same easing, both gated on mount) —
 *  before, it mounted/unmounted in one frame, so its 48px footprint
 *  (button + gap) popped and dragged the title and chips sideways while
 *  the sidebar was still mid-slide. When open the slot is exactly zero
 *  (w-0 -mr-3: width 0, the negative margin cancels the header's gap-3),
 *  so resting layouts are pixel-identical to the old conditional render.
 *  The icon fades with the slot and is clipped by it as it collapses —
 *  no popping in either direction. */
export function SidebarToggle() {
	const { open, toggle } = useSidebar();
	return (
		<span className={cn(sidebarToggleFootprint(open), "lh-no-drag relative flex overflow-hidden")}>
			<Hint label="Open sidebar" action="toggle-sidebar">
			<Button
				variant="ghost"
				size="icon"
				aria-label="Open sidebar"
				aria-hidden={open}
				tabIndex={open ? -1 : 0}
				onClick={toggle}
				className={cn("lh-touch sidebar-motion duration-200", open ? "pointer-events-none opacity-0" : "opacity-100")}
			>
				{/* Owner, round 6: size-4, SAME as the close glyph — the toggle
				    must not grow when the sidebar is closed (it did: size-5 here).
				    The small look is the standard, both directions. */}
				<PanelLeftOpenIcon className="size-4" />
			</Button>
			</Hint>
		</span>
	);
}

/**
 * The row's status indicator (owner, minimal-color round): the braille
 * spinner, ONLY while a teach turn is in flight — monochrome motion, the
 * terminal's own glyph, existing exactly as long as the work does and
 * vanishing the moment it ends. Every other state renders NOTHING:
 * phases only advance (all sessions end in Teaching — phase-as-signal was
 * decoration, now retired app-wide), and question-pending is the dominant
 * RESTING state of real sessions — a resting state has no scan value, so
 * the meta line's "Waiting for input" text carries it. Idle is the
 * absence of a signal, by design.
 */
function SessionStatus({ busy }: { busy: boolean }) {
	if (!busy) return null;
	return <BrailleSpinner />;
}

/** Compact "how long ago": "just now", "5m ago", "3h ago", "2d ago",
 *  then a plain date. How long a session has been WAITING matters more
 *  than an absolute timestamp. Beyond a week the date renders ISO
 *  (YYYY-MM-DD, zero-padded) — the international standard: unambiguous
 *  in any locale and it sorts (owner, typography round 5; the old
 *  M/D/YYYY was the US convention. A user-locale setting can come later
 *  — trivial, a format function swap). Pure — exported for tests. */
export function timeAgo(iso: string, now = new Date()): string {
	const ms = now.getTime() - new Date(iso).getTime();
	if (ms < 60_000) return "just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d ago`;
	const date = new Date(iso);
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${mm}-${dd}`;
}

/** The row's second line: the state when a state exists (waiting/working),
 *  otherwise just how long ago. The message count is DROPPED (owner,
 *  typography round 5): it informed no decision — clutter. messageCount
 *  still rides the API payload, so this is a one-line flip back if it's
 *  ever wanted. */
function sessionMeta(chat: ChatListItem): string {
	if (chat.compacting) return `Compacting context · ${timeAgo(chat.updatedAt)}`;
	if (chat.pendingQuestion) return `Waiting for input · ${timeAgo(chat.updatedAt)}`;
	if ((chat.kind ?? "teach") === "practice" && chat.pendingProblem) {
		return `Problem waiting · ${timeAgo(chat.updatedAt)}`;
	}
	if (chat.busy) return "Working…";
	if (chat.finished) return `Finished · ${timeAgo(chat.updatedAt)}`;
	return timeAgo(chat.updatedAt);
}

/**
 * One session row: the status spinner (only while working), then title +
 * state-aware meta. Exported for render tests — pure function of the
 * list item.
 */
export function SessionRow({
	chat,
	active,
	onOpen,
	kbdSelected = false,
	onContextMenu,
	courseTitle,
	compact = false,
}: {
	/** Appearance → Compact session list (upstream v0.7.0): no meta line, a tighter row on non-touch screens (touch keeps its 40px floor). */
	compact?: boolean;
	chat: ChatListItem;
	active: boolean;
	onOpen: () => void;
	/** The session's course (fork addition — docs/courses.md §6): its
	 *  title leads the meta line. Absent for other sessions, or when the
	 *  course was deleted. */
	courseTitle?: string;
	/** Keyboard-cycle highlight (shortcut wave A: Alt+↑/↓ + Alt+Enter) —
	 *  visually distinct from the active session, which stays filled. */
	kbdSelected?: boolean;
	/** Right-click opens the context menu (wave 6: Rename / Delete). */
	onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
	return (
		<button
			type="button"
			onClick={onOpen}
			onContextMenu={onContextMenu}
			data-drawer-close
			data-testid={kbdSelected ? "session-row-kbd" : "session-row"}
			className={cn(
				"relative mb-0.5 flex w-full items-center gap-2 rounded-xl px-3 text-left hover:bg-accent [@media(pointer:coarse)]:min-h-11",
				// Compact rows change on hover at once (upstream, "remove the hover fade"); the others keep the fade.
				compact ? "h-8 touch:h-auto touch:py-2.5" : "py-2 touch:py-2.5 transition-colors",
				active && "bg-accent",
				kbdSelected && !active && "bg-accent/60 ring-1 ring-border",
			)}
		>
			<SessionStatus busy={chat.busy || chat.compacting} />
			<span className="min-w-0 flex-1">
				{/* Titles are the learner's/teacher's WORDS — Source Sans 3, the
				    same voice the words were typed in (every input is lh-prose);
				    the meta line below stays JetBrains Mono (machine data). One
				    rule, finally applied to the picker too (owner, typography
				    round): mono = chrome, Source Sans = human words. */}
				<span className={cn("block truncate", sidebarNameFont(compact))}>{chat.title}</span>
				{!compact && (
					<span className="block truncate text-xs text-muted-foreground">
						{courseTitle ? `${courseTitle} · ${sessionMeta(chat)}` : sessionMeta(chat)}
					</span>
				)}
			</span>
			{/* The dumbbell rides the FAR RIGHT (owner round 6, 2026-10-05) —
			    was left of the name; right-aligned keeps the titles flush with
			    the teaching rows and reads cleaner. */}
			{(chat.kind ?? "teach") === "practice" && (
				<DumbbellIcon className="size-3.5 shrink-0 text-muted-foreground/70" aria-label="Practice session" />
			)}
			{chat.finished && <CheckIcon className="size-3.5 shrink-0 text-muted-foreground/70" aria-label="Finished" data-testid="session-finished" />}
		</button>
	);
}

/** The inline-rename row (wave 6): same geometry as SessionRow, but the
 *  title line becomes a text input — select-all on entry (the click means
 *  "replace", the header rename's rule), Enter/blur commits, Esc discards.
 *  The meta line stays so the row never changes height mid-edit. */
export function RenameRow({ chat, onCommit, onCancel, compact = false }: { chat: ChatListItem; onCommit: (next: string) => void; onCancel: () => void; compact?: boolean }) {
	const [draft, setDraft] = useState(chat.title);
	const interactions = useOptionalInteractionLayers();
	const inputRef = useRef<HTMLInputElement | null>(null);
	useEffect(() => {
		const el = inputRef.current;
		if (el) {
			el.focus();
			el.select();
		}
	}, []);
	return (
		<div
			data-testid="session-rename-row"
			className="relative mb-0.5 flex w-full items-center rounded-lg bg-accent px-3 py-2"
		>
			{/* NOTHING MOVES (owner, polish round): an idle row renders no
			    status spacer (SessionStatus is null when not busy), so the
			    title starts at the row's own px-3 — 12px in. The old rename
			    row always carried a 14px spacer + gap + the input's border
			    and padding, landing the text ~41px in (and the meta with
			    it). The input here is borderless and padding-free at the
			    exact title x; the underline is the only editing cue. */}
			<span className="flex min-w-0 w-full flex-col">
				<input
					ref={inputRef}
					value={draft}
					spellCheck={false}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => onCommit(draft)}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
						if (e.key === "Escape") {
							if (interactions && !interactions.isElementEligible(e.currentTarget)) return;
							interactions?.claimEscape(e);
							e.stopPropagation(); // discard, not also the sidebar/chat chains
							onCancel();
						}
					}}
					aria-label="Rename session"
					data-testid="session-rename-input"
					className="lh-input w-full min-w-0 truncate border-0 border-b border-border bg-transparent px-0 text-foreground outline-none"
				/>
				{!compact && <span className="block truncate text-xs text-muted-foreground">{sessionMeta(chat)}</span>}
			</span>
		</div>
	);
}

/** The three-way kind filter (practice sessions, owner 2026-10-04):
 *  Teaching / All / Practice — a client-side filter over the same
 *  snapshot, persisted in localStorage, defaulting to All. */
export type SessionKindFilter = "teach" | "all" | "practice";
const KIND_FILTER_KEY = "lh:session-kind-filter";

function SessionsSidebar() {
	const { appearance: { compactSessionList } } = useAppearance();
	const interactions = useInteractionLayers();
	const { open, toggle, overlay, close } = useSidebar();
	const [chats, setChats] = useState<ChatListItem[] | null>(null);
	// The course list (fork addition): titles for the session rows' labels.
	const [courses, setCourses] = useState<CourseSummary[]>([]);
	const [query, setQuery] = useState("");
	const [kindFilter, setKindFilter] = useState<SessionKindFilter>("all");
	useEffect(() => {
		const stored = window.localStorage.getItem(KIND_FILTER_KEY);
		if (stored === "teach" || stored === "all" || stored === "practice") setKindFilter(stored);
	}, []);
	const setFilter = useCallback((f: SessionKindFilter) => {
		setKindFilter(f);
		window.localStorage.setItem(KIND_FILTER_KEY, f);
	}, []);
	const pathname = usePathname();
	const router = useRouter();
	const { open: openSettings } = useSettingsDialog();

	/* Segmented sidebar tab (Courses | Sessions): defaults to Courses (or Sessions when starting on /chat/*).
	   Auto-switches ONLY when pathname changes into a course or chat route; manual tab clicks win otherwise. */
	const [sidebarTab, setSidebarTab] = useState<"courses" | "sessions">(() => (pathname?.startsWith("/chat/") ? "sessions" : "courses"));
	const prevPathnameRef = useRef(pathname);
	useEffect(() => {
		if (pathname === prevPathnameRef.current) return;
		prevPathnameRef.current = pathname;
		if (pathname?.startsWith("/course/")) setSidebarTab("courses");
		else if (pathname?.startsWith("/chat/")) setSidebarTab("sessions");
	}, [pathname]);

	/* New session (owner, 2026-09-13): NO POST — the button opens the
	   sessionless draft view; the session is created only when the first
	   message is sent (and that message becomes its title). Search: a
	   client-side filter over the poll snapshot — no server round trip. */
	const newSession = useCallback(() => {
		router.push("/chat/new");
	}, [router]);

	/* FUZZY (owner round 8, 2026-10-05): subsequence match ranked by
	 * fuzzyScore — prefix beats word-boundary beats scattered. Empty query
	 * keeps the natural list order (scores are all 0, sort is stable). */
	const matched = useMemo(() => {
		const q = query.trim();
		let list = chats;
		if (list && kindFilter !== "all") {
			list = list.filter((c) => (c.kind ?? "teach") === kindFilter);
		}
		if (!list) return list;
		if (!q) return list;
		return list
			.map((c) => ({ c, score: fuzzyScore(q, c.title) }))
			.filter((r): r is { c: (typeof list)[number]; score: number } => r.score !== null)
			.sort((a, b) => b.score - a.score)
			.map((r) => r.c);
	}, [chats, query, kindFilter]);

	/* FINISHED SESSIONS (owner, 2026-11-14): a finished course session (the ✓ ones) sits in a collapsed "Finished · N"
	 * group at the bottom of the list, so a long history never pushes the live sessions away. The choice is remembered on
	 * this device; searching opens it (a match must not hide). `shown` is what is on screen, in order: it is also what
	 * the search's keyboard walk indexes. */
	const [finishedOpen, setFinishedOpen] = useState(false);
	useEffect(() => {
		try {
			setFinishedOpen(globalThis.localStorage?.getItem("lh:finished-open") === "1");
		} catch {
			// remembering is a convenience
		}
	}, []);
	const toggleFinished = () => {
		const next = !finishedOpen;
		setFinishedOpen(next);
		try {
			globalThis.localStorage?.setItem("lh:finished-open", next ? "1" : "0");
		} catch {
			// remembering is a convenience
		}
	};
	const finishedExpanded = finishedOpen || query.trim() !== "";
	const finishedCount = matched?.filter((c) => c.finished).length ?? 0;
	const shown = useMemo(
		() => (matched ? [...matched.filter((c) => !c.finished), ...(finishedExpanded ? matched.filter((c) => c.finished) : [])] : matched),
		[matched, finishedExpanded],
	);

	/** The group's header. A div role=button, not a <button>: the keyboard walk indexes the row buttons. */
	const finishedHeader = (
		<div
			role="button"
			tabIndex={0}
			data-testid="finished-toggle"
			aria-expanded={finishedExpanded}
			onClick={toggleFinished}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					toggleFinished();
				}
			}}
			className="lh-touch mt-2 mb-0.5 flex w-full cursor-pointer items-center gap-1.5 rounded-lg border-t border-border/35 px-1.5 pb-1 pt-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
		>
			<CheckIcon className="size-3" />
			Finished
			<span className="font-normal tabular-nums text-muted-foreground/60">{finishedCount}</span>
			{finishedExpanded ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
		</div>
	);

	const refreshInFlightRef = useRef(false);
	const refresh = useCallback(async () => {
		// In-flight coalesce (S6): event bursts may land several refresh
		// calls at once — one fetch serves them all; anything newer arrives
		// with the next event's fetch.
		if (refreshInFlightRef.current) return;
		refreshInFlightRef.current = true;
		try {
			const res = await fetch("/api/chats", { cache: "no-store" });
			const d = (await res.json()) as { chats: ChatListItem[] };
			setChats(d.chats);
		} catch {
			// a transient failure keeps the last snapshot
			setChats((prev) => prev ?? []);
		} finally {
			refreshInFlightRef.current = false;
		}
	}, []);

	/* Instant rename propagation (2026-09-17): the chat header's rename
	   commits dispatch lh:chat-renamed; patch the snapshot in place instead
	   of waiting for the 2.5s poll. */
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, title } : c)) : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, []);

	/* INSTANT TURN-STATE (owner, sidebar round 2026-10-02): the open
	   session broadcasts lh:turn-state the instant its turn starts
	   (submitted — the optimistic machine's own flip) and at settle —
	   busy mirrors the server's own definition (isTurnRunning), so the
	   patch is exact: spinner up the moment the action happens, cleared
	   and refetched once at settle (title/order move with turns). The
	   events channel is the backstop for everything only the server
	   knows: other windows, wake turns in unopened sessions. A start on
	   a chat not yet in the snapshot (a brand-new session) = one
	   immediate refresh instead of a patch. */
	const chatsRef = useRef(chats);
	chatsRef.current = chats;
	useEffect(() => {
		const onTurnState = (e: Event) => {
			const { id, running } = (e as CustomEvent<{ id: string; running: boolean }>).detail;
			if (running) {
				if (chatsRef.current?.some((c) => c.id === id)) {
					setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: true } : c)) : prev));
				} else {
					void refresh(); // the brand-new session: it isn't in the snapshot yet
				}
				return;
			}
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: false } : c)) : prev));
			void refresh(); // settle: the server snapshot is now truthful — land it now
		};
		window.addEventListener("lh:turn-state", onTurnState);
		return () => window.removeEventListener("lh:turn-state", onTurnState);
	}, [refresh]);

	/* PUSH (architecture S6, 2026-10-02): the 2.5s poll is RETIRED — the
	   last standing network poll in the app. List truth arrives as
	   events: chats-changed (create/rename/delete — the list-SHAPE
	   writes), and turn-started/turn-settled for EVERY chat (unfiltered:
	   any chat's turn flips busy/order/phase in this list). Announced
	   fetches ride the 250ms trailing debounce (the S4/S5 law); resync
	   (reconnect / dev-restart) is immediate. lh:turn-state +
	   lh:chat-renamed stay for same-tab INSTANTS — local beats any
	   round-trip. */
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	const eventDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const scheduleEventRefresh = () => {
		if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		eventDebounceRef.current = setTimeout(() => {
			eventDebounceRef.current = undefined;
			void refreshRef.current();
		}, 250);
	};
	useServerEvent("chats-changed", scheduleEventRefresh);
	useServerEvent("turn-started", scheduleEventRefresh);
	useServerEvent("turn-settled", scheduleEventRefresh);
	useServerEvent("compaction-changed", scheduleEventRefresh);
	useServerResync(() => void refreshRef.current());
	useEffect(
		() => () => {
			if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		},
		[],
	);

	/* ── Keyboard seams (shortcut wave A, 2026-09-17; search-walk round
	   2026-10-10) ── ⌘⇧F focuses the search field — and THE SEARCH OWNS THE
	   WALK: ↑/↓ cycle the filtered list (wrap — "cycle"), Enter opens the
	   walked row, or the FIRST match when nothing is walked (owner,
	   2026-10-10 — the quick-open pattern: ⌘⇧F, type, Enter, done). The
	   Alt+↑/↓/↵ global cycle was RETIRED the same round: barely used,
	   felt laggy. The selection is a row index into `shown`, so the walk
	   follows whatever the query + kind filter leave. Mouse and keyboard
	   coexist: hovering doesn't claim, a click or an open clears the
	   selection. */
	const [kbdIndex, setKbdIndex] = useState<number | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	/* ── Wave 6 chunk A: context menu + inline rename + deletion ──
	   Right-click a session row → MenuShell: the two management actions
	   first (owner ruling), then — below a hairline — the extraction
	   coverage block (owner-locked redesign 2026-09-24, order refined
	   2026-09-24: Rename/Delete on top, the numbers + manual Extract
	   affordance at the bottom). The anchor is the row that was
	   right-clicked — assigned into a ref before the state flip so the
	   shell measures it on its first (hidden) pass. */
	const [ctxChatId, setCtxChatId] = useState<string | null>(null);
	const ctxAnchorRef = useRef<HTMLElement | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<ChatListItem | null>(null);
	/** The session row whose swipe actions are open (one at a time). */
	const [swipedId, setSwipedId] = useState<string | null>(null);

	// A touch long-press fires contextmenu and may still deliver the release
	// as a click on the same row — which would open the session under the
	// menu. Rows ignore a click that lands right after their menu opened.
	const ctxOpenedAtRef = useRef(0);
	const openContext = (e: React.MouseEvent<HTMLButtonElement>, chat: ChatListItem) => {
		e.preventDefault(); // suppress the native menu
		ctxOpenedAtRef.current = performance.now();
		ctxAnchorRef.current = e.currentTarget;
		setCtxChatId(chat.id);
	};

	// The menu contract (agent-section's): any pointerdown outside the menu
	// or its row closes it; Esc is CLAIMED so it never also aborts a turn
	// or folds the sidebar. Right-clicking another row re-anchors: its
	// pointerdown closes this menu, its contextmenu opens the next.
	useEffect(() => {
		if (ctxChatId === null) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!interactions.isElementEligible(document.querySelector<HTMLElement>('[data-testid="session-context-menu"]'))) return;
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (ctxAnchorRef.current?.contains(target)) return;
			setCtxChatId(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [ctxChatId, interactions]);

	// Inline rename (owner ruling, wave 6): the row swaps to a text input;
	// commit rides the SAME plumbing as the header rename — PUT the title,
	// then lh:chat-renamed patches every listener (this sidebar's own
	// listener patches the snapshot instantly; an open chat header hears
	// it too). Esc discards; empty commit discards (the header's rules).
	const commitRename = useCallback(async (id: string, next: string) => {
		setRenamingId(null);
		const t = next.trim();
		if (t === "") return;
		try {
			const res = await fetch(`/api/chats/${id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: t }),
			});
			if (!res.ok) throw new Error(`rename failed: ${res.status}`);
			window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id, title: t } }));
		} catch (err) {
			console.error("rename failed:", err); // keep the old title
		}
	}, []);

	// Delete success: patch the list instantly (the poll is the backstop),
	// navigate home if the open session died (the chat view unmounts —
	// drafts die with it, no orphan bubbles), and announce the graph
	// revision so the graph view refetches (deletion is the one writer
	// the status poll can't see — no run ever transitions some→none).
	const onDeleted = useCallback(
		(id: string, _mode: ChatDeleteMode, graphRevision: number) => {
			clearOpeningPrompt(id);
			setDeleting(null);
			setChats((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
			if (pathname === `/chat/${id}`) router.push("/");
			window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
		},
		[pathname, router],
	);

	useEffect(() => {
		const onFocusSearch = () => {
			if (interactions.getActiveModal() || interactions.getTopLayer()?.kind === "popup") return;
			if (!open) toggle();
			// A clipped (overflow-hidden) input still focuses — the sidebar's
			// slide-in doesn't gate the keystroke.
			requestAnimationFrame(() => { if (isInteractionScopeEligible(searchRef.current, interactions)) searchRef.current?.focus(); });
		};
		window.addEventListener("lh:kbd-sessions-search", onFocusSearch);
		return () => window.removeEventListener("lh:kbd-sessions-search", onFocusSearch);
	}, [open, toggle, interactions]);

	// Keep the kbd-selected row in view (the rows are the container's only
	// buttons, so the index matches).
	useEffect(() => {
		if (kbdIndex === null) return;
		listRef.current?.querySelectorAll("button")[kbdIndex]?.scrollIntoView({ block: "nearest" });
	}, [kbdIndex]);

	useEffect(() => {
		if (!open) return;
		void refresh();
		// Opening + navigation refetch; while open, the events channel owns
		// freshness (S6) — no interval, nothing standing.
	}, [open, pathname, refresh]);

	// Touch swipes for the phone drawer (Android phone pass, owner 2026-10-28): swipe left on the open drawer to close it,
	// pull it open from the left screen edge. The drawer follows the finger (an inline `translate`), then animates to where
	// it will be. The edge strip is the shell's gesture-exclusion zone (MainActivity), so the system back swipe does not
	// take the gesture there.
	const edgeRef = useRef<HTMLDivElement>(null);
	const asideRef = useRef<HTMLElement>(null);
	// The phone drawer is a view layer: Esc and the Android back close it, but only when it is the topmost
	// layer, so an open row menu (a popup above it) or an inline rename (which claims its own Esc) goes first.
	useInteractionLayer({ kind: "view", enabled: overlay && open, rootRef: asideRef, onClose: () => { close(); return "closed"; } });
	useSwipe<HTMLElement>(
		{ axis: "x", way: "neg", commitDistance: 72 },
		{
			onMove: (o) => asideRef.current && dragDrawer(asideRef.current, "open", o),
			onEnd: ({ commit }) => {
				if (asideRef.current) releaseDrawer(asideRef.current, !commit);
				if (commit) close();
			},
		},
		overlay && open,
		asideRef,
		"[data-swipe-row]", // a sideways swipe that starts on a row reveals the row's actions instead
	);
	useSwipe<HTMLDivElement>(
		{ axis: "x", way: "pos", commitDistance: 56 },
		{
			onMove: (o) => asideRef.current && dragDrawer(asideRef.current, "closed", o),
			onEnd: ({ commit }) => {
				if (asideRef.current) releaseDrawer(asideRef.current, commit);
				if (commit) toggle();
			},
		},
		overlay && !open,
		edgeRef,
	);

	return (
		<>
			{overlay && !open && <div ref={edgeRef} data-testid="sidebar-edge" aria-hidden="true" className="fixed left-0 top-1/2 z-[43] h-[180px] w-6 -translate-y-1/2" />}
			{overlay && open && (
				<div
					data-testid="sidebar-backdrop"
					aria-hidden="true"
					className="fixed inset-0 z-[44] bg-background/60"
					onClick={close}
				/>
			)}
			<aside
				ref={asideRef}
				data-testid="sidebar"
				data-overlay={overlay || undefined}
				className={cn(
					overlay
						? cn(
								"fixed inset-y-0 left-0 z-[45] w-72 max-w-[85vw] overflow-hidden transition-transform duration-200",
								open ? "translate-x-0 shadow-xl" : "-translate-x-full",
							)
						: cn("sidebar-motion shrink-0 overflow-hidden duration-200", open ? "w-72" : "w-0"),
				)}
				aria-hidden={!open}
				inert={overlay && !open}
				// A destination picked in the drawer closes it: links, rows, the
				// new-session doors, settings (elements opt in with data-drawer-close).
				onClickCapture={(e) => {
					if (overlay && (e.target as Element).closest("[data-drawer-close], a[href]")) close();
				}}
			>
				<div className="flex h-full w-72 max-w-[85vw] flex-col border-r bg-background pb-[var(--lh-safe-bottom)] pl-[var(--lh-safe-left)] pt-[var(--lh-safe-top)]">
				{/* LH wordmark — the owner's header; close toggle sits at the edge.
				    Merged chrome (2026-09-17): in Electron this band is the
				    window's drag surface and starts after the traffic lights
				    (.lh-lights-gutter); in the browser those classes are inert. */}
				<div className="lh-drag lh-lights-gutter flex shrink-0 items-center justify-between px-4 py-3">
					{/* The owner's mark (2026-09-17) replaces the "LH" text — still the
					    home link, still vertically centered by the band's items-center.
					    The 92px .lh-lights-gutter keeps it clear of the traffic lights
					    with the lights' own edge-inset as the gap. */}
					{/* Hover mirrors the ghost toggle buttons (owner ask, 2026-09-17):
					    same size-9 chip geometry, same hover:bg-accent treatment. */}
					<Hint
						// Kept (owner, subtlety round 2026-09-25) but to the RIGHT
						// of the logo, carrying its real shortcut: ⌘G jumps to
						// the graph view (keyboard-shortcuts routes it to "/",
						// the same destination as this logo).
						label="Home"
						action="jump-graph"
						side="right"
					>
						<Link
							href="/"
							aria-label="Home"
							className="lh-touch lh-no-drag flex size-9 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50"
						>
							<LhMark className="size-6" />
						</Link>
					</Hint>
					<Hint label="Close sidebar" action="toggle-sidebar">
						<Button
							variant="ghost"
							size="icon"
							aria-label="Close sidebar"
							onClick={toggle}
							className="lh-touch lh-no-drag"
						>
							<PanelLeftCloseIcon className="size-4" />
						</Button>
					</Hint>
				</div>

				{/* Core doors always lead explicit plugin sidebar placements. */}
				<PluginSidebarActions>
					<button
						type="button"
						data-testid="new-session"
						data-drawer-close
						onClick={() => void newSession()}
						className="lh-touch lh-press flex w-full items-center gap-2 rounded-lgi bg-accent px-2.5 py-1.5 touch:px-3 touch:py-2.5 text-[13px] font-medium text-foreground hover:bg-accent/70 active:rounded-xl"
					>
						<PlusIcon className="size-3.5 touch:size-4" />
						Teaching
						<span className="sr-only">create a new teaching session</span>
					</button>
					<button
						type="button"
						data-testid="new-session-practice"
						data-drawer-close
						onClick={() => router.push("/chat/new?mode=practice")}
						className="lh-touch lh-press flex w-full items-center gap-2 rounded-lgi bg-accent px-2.5 py-1.5 touch:px-3 touch:py-2.5 text-[13px] font-medium text-foreground hover:bg-accent/70 active:rounded-xl"
					>
						<DumbbellIcon className="size-3.5 touch:size-4" />
						Practice
						<span className="sr-only">create a new practice session</span>
					</button>
				</PluginSidebarActions>

				{/* Schedule (fork addition, 2026-11-13): Today & weekly plan, above the courses it comes from. */}
				<ScheduleSection />

				{/* Global search across courses and sessions, pinned above the segmented tab switcher. */}
				<div className="mx-3 mb-2 shrink-0">
					<Hint label="Search courses & sessions" action="sessions-search" side="bottom">
						<span className="relative block">
							<Input
								ref={searchRef}
								data-testid="session-search"
								value={query}
								onChange={(e) => {
									setQuery(e.target.value);
									setKbdIndex(null);
								}}
								onKeyDown={(e) => {
									if (e.key === "Escape") {
										if (!interactions.isElementEligible(e.currentTarget)) return;
										interactions.claimEscape(e);
										e.stopPropagation();
										e.currentTarget.blur();
										return;
									}
									if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
									if (sidebarTab === "courses") {
										if (e.key === "Enter" && query.trim() !== "") {
											const first = courses.find((c) => !c.archived && courseMatches(c, query)) ?? courses.find((c) => courseMatches(c, query));
											if (first) {
												e.preventDefault();
												router.push(`/course/${first.id}`);
												e.currentTarget.blur();
											}
										}
										return;
									}
									const n = shown?.length ?? 0;
									if (n === 0) return;
									if (e.key === "ArrowDown" || e.key === "ArrowUp") {
										e.preventDefault();
										const dir = e.key === "ArrowDown" ? 1 : -1;
										setKbdIndex((i) =>
											i === null || i >= n ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n,
										);
										return;
									}
									if (e.key === "Enter") {
										const target = shown![kbdIndex !== null && kbdIndex < n ? kbdIndex : 0];
										if (!target) return;
										e.preventDefault();
										router.push(`/chat/${target.id}`);
										setKbdIndex(null);
										e.currentTarget.blur();
									}
								}}
								placeholder="Search courses & sessions…"
								aria-label="Search courses and sessions"
								className="h-9 rounded-full border border-border/40 bg-card/70 pl-8 pr-8 text-xs placeholder:text-muted-foreground focus-visible:border-primary/50"
							/>
							<SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
							{query.length > 0 && (
								<span className="absolute right-2 top-1/2 -translate-y-1/2">
									<button
										type="button"
										aria-label="Clear search"
										data-testid="search-clear"
										onClick={() => {
											setQuery("");
											setKbdIndex(null);
											searchRef.current?.focus();
										}}
										className="m3-target flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
									>
										<XIcon className="size-3" />
									</button>
								</span>
							)}
						</span>
					</Hint>
				</div>

				{/* Segmented Courses | Sessions switcher: gives the active tab 100% of the middle height. */}
				{(() => {
					const hasQuery = query.trim() !== "";
					const activeCourseCount = courses.filter((c) => !c.archived).length;
					const courseMatchCount = hasQuery ? courses.filter((c) => courseMatches(c, query)).length : 0;
					const sessionMatchCount = hasQuery ? (matched?.length ?? 0) : 0;
					return (
						<div
							role="tablist"
							aria-label="Sidebar sections"
							className="mx-3 mb-2 grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-border/35 bg-card/70 p-1"
						>
							<button
								type="button"
								role="tab"
								aria-selected={sidebarTab === "courses"}
								data-testid="sidebar-tab-courses"
								onClick={() => setSidebarTab("courses")}
								className={cn(
									"lh-press flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors [@media(pointer:coarse)]:min-h-9",
									sidebarTab === "courses" ? "bg-accent text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
								)}
							>
								Courses
								{hasQuery && sidebarTab !== "courses" && courseMatchCount > 0 ? (
									<span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-primary">
										{courseMatchCount}
									</span>
								) : !hasQuery && activeCourseCount > 0 ? (
									<span className="text-[11px] font-normal tabular-nums text-muted-foreground/65">{activeCourseCount}</span>
								) : null}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={sidebarTab === "sessions"}
								data-testid="sidebar-tab-sessions"
								onClick={() => setSidebarTab("sessions")}
								className={cn(
									"lh-press flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors [@media(pointer:coarse)]:min-h-9",
									sidebarTab === "sessions" ? "bg-accent text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
								)}
							>
								Sessions
								{hasQuery && sidebarTab !== "sessions" && sessionMatchCount > 0 ? (
									<span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-primary">
										{sessionMatchCount}
									</span>
								) : null}
							</button>
						</div>
					);
				})()}

				{/* Full-height middle area owned by the active tab. CoursesSection stays mounted so course titles and search badges stay live. */}
				<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
					<CoursesSection onCourses={setCourses} query={query} visible={sidebarTab === "courses"} />

					{sidebarTab === "sessions" && (
						<>
							<div className="mx-3 mb-1.5 flex shrink-0 items-center justify-between gap-2">
								<div className="flex shrink-0 items-center rounded-lg border border-border/35 bg-card/70 p-0.5" role="group" aria-label="Show sessions" data-testid="session-kind-filter">
									{(["teach", "practice", "all"] as const).map((f) => (
										<button
											key={f}
											type="button"
											data-testid={`kind-filter-${f}`}
											aria-pressed={kindFilter === f}
											aria-label={f === "teach" ? "Teaching" : f === "all" ? "All" : "Practice"}
											onClick={() => setFilter(f)}
											className={cn(
												"m3-target lh-press rounded-md px-2 py-1 text-xs transition-colors",
												kindFilter === f ? "bg-accent text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
											)}
										>
											{f === "teach" ? "Teach" : f === "all" ? "All" : "Practice"}
										</button>
									))}
								</div>
								{matched !== null && (
									<span className="truncate text-[11px] tabular-nums text-muted-foreground/65">
										{matched.length}
									</span>
								)}
							</div>

							<div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
								{shown === null ? (
									<div className="px-2 py-4 text-xs text-muted-foreground">Loading…</div>
								) : (
									<>
										{matched!.length === 0 && (
											<div className="px-2 py-4 text-xs text-muted-foreground">
												{query.trim() ? "No sessions match." : "No sessions yet."}
											</div>
										)}
										{shown.map((c, i) => {
											const row = renamingId === c.id ? (
												<RenameRow
													key={c.id}
													chat={c}
													compact={compactSessionList}
													onCommit={(next) => void commitRename(c.id, next)}
													onCancel={() => setRenamingId(null)}
												/>
											) : (
												<SwipeRow
													key={c.id}
													id={c.id}
													openId={swipedId}
													onOpenChange={setSwipedId}
													actions={[
														{ key: "rename", label: "Rename", onPress: () => setRenamingId(c.id) },
														{ key: "delete", label: "Delete", tone: "danger", onPress: () => setDeleting(c) },
													]}
												>
													<SessionRow
														compact={compactSessionList}
														chat={c}
														active={pathname === `/chat/${c.id}`}
														kbdSelected={i === kbdIndex}
														onOpen={() => {
															if (performance.now() - ctxOpenedAtRef.current < CTX_RELEASE_GUARD_MS) return;
															setKbdIndex(null);
															router.push(`/chat/${c.id}`);
														}}
														onContextMenu={(e) => openContext(e, c)}
														courseTitle={c.course ? courses.find((k) => k.id === c.course!.courseId)?.title : undefined}
													/>
												</SwipeRow>
											);
											return c.finished && i === shown.findIndex((x) => x.finished) ? (
												<Fragment key={c.id}>
													{finishedHeader}
													{row}
												</Fragment>
											) : (
												row
											);
										})}
										{finishedCount > 0 && !shown.some((c) => c.finished) && finishedHeader}
									</>
								)}
							</div>
						</>
					)}
				</div>

					{/* Background agents (owner, sidebar round): the section is
					    ALWAYS here — empty means empty (the header sits alone); it
					    populates and grows when processes run. The session list is
					    flex-1, so this pins to the bottom. Sidebar closed = the
					    learner opted out (no ambient signal, user decision). */}
					{/* Settings entry (settings-app wave): quiet, bottom-pinned, opens
					    the centered dialog (also mod+, in the keyboard registry). Since
					    2026-11-16 (owner, tablet pass) on the Background agents row, so
					    the footer is one row. */}
					<ActivitySection
						trailing={
							<div className="flex items-center gap-0.5">
								<CompanionSidebarButton />
								<Hint label="Settings" action="open-settings" side="right">
									<button
										type="button"
										onClick={() => openSettings()}
										data-testid="settings-entry"
										data-drawer-close
										className="lh-touch flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
									>
										<SettingsIcon className="size-3.5" />
										Settings
									</button>
								</Hint>
							</div>
						}
					/>
				</div>

				{/* The context menu (wave 6 + the extraction-UX redesign): the
				    coverage block above, then exactly two management actions
				    (owner ruling — no more). MenuShell owns placement/focus/arrow
				    cycling; the dismissal effect above owns the contract. */}
				{ctxChatId !== null && (
					<MenuShell onClose={() => { setCtxChatId(null); return "closed"; }}
						anchorRef={ctxAnchorRef}
						testid="session-context-menu"
						preferredSide="down"
						menuClass="flex w-52 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
					>
						{/* The two management actions first, then the extraction block
						    (owner refinement round, 2026-09-24): Rename/Delete stay at the
						    top, the coverage numbers + Extract affordance sit below the
						    hairline — the block is info + a stateful affordance, the
						    actions above it. Fetched on menu open (the block mounts WITH
						    the menu); 409 = benign. Renders nothing on a failed read. */}
						<button
							type="button"
							data-testid="ctx-rename"
							onClick={() => {
								setRenamingId(ctxChatId);
								setCtxChatId(null);
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent [@media(pointer:coarse)]:min-h-11"
						>
							Rename
						</button>
						{/* Export as Markdown (owner, release polish 2026-10-06): the
					    session-markdown engine's user-facing debut — same-origin
						    anchor download; the route's Content-Disposition names the
						    file. Sits with the management actions, above Delete (the
						    destructive action stays last — the danger-fence law). */}
						<button
							type="button"
							data-testid="ctx-export-md"
							onClick={() => {
								const chatId = ctxChatId;
								setCtxChatId(null);
								const a = document.createElement("a");
								a.href = `/api/chats/${chatId}/markdown`;
								a.download = ""; // the route's filename wins
								document.body.appendChild(a);
								a.click();
								a.remove();
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent [@media(pointer:coarse)]:min-h-11"
						>
							Export as Markdown…
						</button>
						<button
							type="button"
							data-testid="ctx-delete"
							onClick={() => {
								const target = chats?.find((c) => c.id === ctxChatId);
								if (target) setDeleting(target);
								setCtxChatId(null);
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-muted-foreground/80 transition-colors hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:min-h-11"
						>
							Delete…
						</button>
						{chats?.some((c) => c.id === ctxChatId && c.kind !== "practice") && (
							<>
								<div className="my-0.5 border-t border-border/60" aria-hidden="true" />
								<CoverageMenuBlock chatId={ctxChatId} />
							</>
						)}
					</MenuShell>
				)}

				{/* The two-option delete dialog (wave 6) — portaled to body
				    by the component itself, lives here for state locality. */}
				<DeleteSessionDialog
					chat={deleting}
					onClose={() => setDeleting(null)}
					onDeleted={onDeleted}
				/>
			</aside>
		</>
	);
}

/** The app frame: sidebar inline + content. Rendered once in the root layout. */
export function AppShell({ children }: { children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
	const pathname = usePathname();
	return (
		<HostRouteLifetimeProvider pathname={pathname}>
		<HostContentRootContext.Provider value={contentRoot}>
			<InteractionLayersProvider><SettingsDialogProvider>
				<SessionsSidebar />
				<FilePathDropZone className="relative isolate min-w-0 flex-1" onContentRoot={setContentRoot}>{children}</FilePathDropZone>
				{/* The single document-level keydown listener (keyboard wave A) —
				    after the content in the tree, but it's window-level so order only
				    matters for the events it dispatches, never for DOM priority. */}
				<KeyboardShortcuts />
				<PluginWidgets />
				{/* Android app only: "Claude sign-in expired" (fork, 2026-11-29). */}
				<ClaudeSigninPopup />
				{/* PC ↔ Tablet live Companion Mode controller & tablet status bar. */}
				<CompanionController />
			</SettingsDialogProvider></InteractionLayersProvider>
		</HostContentRootContext.Provider>
		</HostRouteLifetimeProvider>
	);
}

function CompanionSidebarButton() {
	const [open, setOpen] = useState(false);
	const { status } = useCompanionStatus();
	const connected = (status?.connectedCount ?? 0) > 0;
	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				data-testid="companion-entry"
				data-drawer-close
				title="PC ↔ Tablet live sync"
				className="lh-touch relative flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
			>
				<TabletIcon className="size-3.5" />
				{status?.active && (
					<span className={cn("size-1.5 rounded-full", connected ? "bg-success" : "bg-primary")} aria-hidden />
				)}
			</button>
			<CompanionDialog open={open} onClose={() => setOpen(false)} />
		</>
	);
}
