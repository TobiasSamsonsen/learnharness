"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import type { ThemeMode } from "@/src/core";
import { prepareCourses } from "@/components/course/course-list";
import { NavBar, NavRail, isFocusRoute } from "@/components/shell/nav";
import { SessionList } from "@/components/sessions/session-list";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { keepShortcutsAcrossLaunches } from "@/components/saved-shortcuts";
import { SettingsDialogProvider } from "@/components/settings/settings-host.tsx";
import { Hint } from "@/components/ui/hint";
import { whenIdle } from "@/components/lazy-part";
import { Leave } from "@/components/motion/leave";
import { NavMotion, PageTurns } from "@/components/motion/pages";
import { cn } from "@/lib/utils";
import type { StartupMessageOffer } from "@/components/startup-message";
import { kbdEventForAction } from "@/src/core";
import { notifySettingsSaved } from "@/components/settings-signal";
import { PluginWidgets } from "@/components/plugins";
import { HostContentRootContext, HostRouteLifetimeProvider } from "@/components/host-content-root";
import ClaudeSigninPopup from "@/components/claude-signin-popup";
import { CompanionProvider } from "@/components/companion-provider";
import { InteractionLayersProvider, useInteractionLayer } from "@/components/interaction-layers";
import { RecordingSign } from "@/components/recording-sign";
import { useSwipe } from "./use-swipe.ts";
import { dragDrawer, releaseDrawer } from "./drawer-swipe.ts";

/**
 * THE SHELL (UI overhaul, 2026-12-22, docs/ui-overhaul-plan.md phase 2). Navigation is a rail or a bottom bar
 * (components/shell/nav.tsx); what used to be the sidebar is now the SESSIONS PANEL: the same modal drawer, with its
 * swipes, Escape and Back, opened with Mod+B over whatever is on screen, so another session is one step away even inside
 * a lesson. The names here (useSidebar, SidebarToggle) are kept for their many callers.
 */
import type { ChatGPTControlBridge, NativeSubscriptionControlBridge } from "@/src/core";
import type { UpdateState } from "@/components/settings/update-settings.tsx";
import { FilePathDropZone } from "@/components/file-path-drop-zone";
import type { DesktopUIPreferences } from "@/components/ui-preferences";

/** The CSS width the shell asks the desktop window to grow to when a side panel needs room. Mirrors SIDEBAR_AUTOCLOSE in
 *  electron/main.cjs: keep in sync. */
export const SIDEBAR_AUTOCLOSE = 928;

// Module scope, guarded for SSR (the server has no navigator).
const IS_ELECTRON = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

// At module scope, so saved shortcuts are in place before anything takes a key.
if (typeof window !== "undefined") keepShortcutsAcrossLaunches(window);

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
	/** The sessions panel is open. It lies over the page and never moves it. */
	open: boolean;
	toggle: () => void;
	close: () => void;
	/** Bumped when the search shortcut asks for the cursor. */
	searchAsk: number;
}>({ open: false, toggle: () => {}, close: () => {}, searchAsk: 0 });

export function useSidebar() {
	return useContext(SidebarContext);
}

/** Desktop facts the page needs from the native shell: which chrome to clear and the zoom that chrome does not follow. */
function useDesktopBridge() {
	useEffect(() => {
		const bridge = window.lh?.chatgpt;
		if (!bridge) return;
		const off = bridge.onChange((notifyCatalogReaders) => {
			if (notifyCatalogReaders !== false) notifySettingsSaved("keys");
		});
		notifySettingsSaved("keys"); // cover changes missed before this root-lifetime subscription
		return off;
	}, []);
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
		const setZoomVar = (factor: number) => document.documentElement.style.setProperty("--lh-zoom", String(factor));
		const off = window.lh?.onZoom?.(setZoomVar);
		void window.lh?.getZoom?.().then(setZoomVar);
		return () => off?.();
	}, []);
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
	useDesktopBridge();
	const [open, setOpen] = useState(false);
	const [searchAsk, setSearchAsk] = useState(0);
	const pathname = usePathname();
	// Any navigation closes the panel (links, session rows, the keyboard).
	useEffect(() => {
		setOpen(false);
	}, [pathname]);
	const close = useCallback(() => setOpen(false), []);
	const toggle = useCallback(() => setOpen((v) => !v), []);
	// The global shortcuts dispatch kbdEventForAction(...) and the shell answers on exactly that name: Mod+B opens the
	// panel, Mod+Shift+F opens it with the cursor in the search.
	useEffect(() => {
		const onSearch = () => {
			setOpen(true);
			setSearchAsk((n) => n + 1);
		};
		const panel = kbdEventForAction("toggle-sidebar");
		const search = kbdEventForAction("sessions-search");
		window.addEventListener(panel, toggle);
		window.addEventListener(search, onSearch);
		return () => {
			window.removeEventListener(panel, toggle);
			window.removeEventListener(search, onSearch);
		};
	}, [toggle]);
	return (
		<SidebarContext.Provider value={{ open, toggle, close, searchAsk }}>
			<div className="flex h-dvh max-[699px]:flex-col">{children}</div>
		</SidebarContext.Provider>
	);
}

/** Where a page's leading button leads, or null when the page is one of the main places. Pure. */
export function leaveTarget(path: string, courseId?: string): { href: string; label: string; icon: "close" | "back" } | null {
	if (isFocusRoute(path)) return courseId ? { href: `/course/${courseId}`, label: "Back to the course", icon: "close" } : { href: "/sessions", label: "Close the session", icon: "close" };
	if (path.startsWith("/course/")) return { href: "/courses", label: "All courses", icon: "back" };
	return null;
}

/** The leading button of a page header: leave a session, or go up from a course. Nothing on the main places: the rail or
 *  the bottom bar is right there. (It kept its name from the sidebar it used to open.) */
export function SidebarToggle({ courseId }: { courseId?: string }) {
	const path = usePathname() ?? "/";
	const target = leaveTarget(path, courseId);
	if (!target) return null;
	const Icon = target.icon === "close" ? XIcon : ArrowLeftIcon;
	return (
		<span className={cn("lh-no-drag flex shrink-0", isFocusRoute(path) && "lh-closed-toggle")}>
			<Hint label={target.label}>
				<Link
					href={target.href}
					aria-label={target.label}
					data-testid="leave-page"
					className="m3-icon-button m3-target lh-press -ml-1 inline-flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					<Icon className="size-[22px]" aria-hidden />
				</Link>
			</Hint>
		</span>
	);
}

/** The drawer over the page: the session list, one shortcut or one swipe away. */
function SessionsPanel() {
	const { open, toggle, close, searchAsk } = useSidebar();
	const overlay = true;
	// Touch swipes for the panel (Android phone pass, owner 2026-10-28): swipe left on the open drawer to close it,
	// pull it open from the left screen edge. The drawer follows the finger (an inline `translate`), then animates to where
	// it will be. The edge strip is the shell's gesture-exclusion zone (MainActivity), so the system back swipe does not
	// take the gesture there.
	const edgeRef = useRef<HTMLDivElement>(null);
	const asideRef = useRef<HTMLElement>(null);
	// The phone drawer is a view layer: Esc and the Android back close it, but only when it is the topmost
	// layer, so an open row menu (a popup above it) or an inline rename (which claims its own Esc) goes first.
	useInteractionLayer({ kind: "view", enabled: overlay && open, coversPage: true, rootRef: asideRef, onClose: () => { close(); return "closed"; } });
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
			{!open && <div ref={edgeRef} data-testid="sidebar-edge" aria-hidden="true" className="fixed top-1/2 left-0 z-[43] h-[180px] w-6 -translate-y-1/2 [@media(pointer:fine)]:hidden" />}
			<Leave>{open && <div data-testid="sidebar-backdrop" data-lh-scrim="" data-motion="fade" aria-hidden="true" className="fixed inset-0 z-[44]" onClick={close} />}</Leave>
			<aside
				ref={asideRef}
				data-testid="sidebar"
				data-lh-panel="sidebar"
				aria-label="Sessions"
				className={cn(
					"fixed inset-y-0 left-0 z-[45] flex w-[22rem] max-w-[88vw] flex-col overflow-hidden rounded-r-xxl bg-container-low pt-[calc(0.5rem+var(--lh-safe-top))] pb-[var(--lh-safe-bottom)] pl-[var(--lh-safe-left)] transition-transform",
					open ? "translate-x-0 shadow-2xl duration-(--lh-enter-ms) ease-(--lh-enter)" : "-translate-x-full duration-(--lh-exit-ms) ease-(--lh-exit)",
				)}
				aria-hidden={!open}
				inert={!open}
			>
				<div className="lh-lights-gutter flex shrink-0 items-center justify-between py-2 pr-2 pl-5">
					<h2 className="text-xl font-semibold">Sessions</h2>
					<button type="button" aria-label="Close sessions" onClick={close} className="m3-icon-button m3-target lh-press inline-flex items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground">
						<XIcon className="size-5" />
					</button>
				</div>
				<SessionList active={open} onPicked={close} focusSearch={open ? searchAsk : 0} />
			</aside>
		</>
	);
}

/** The app frame: navigation and content. Rendered once in the root layout. */
/** The faces most formulas use. A font that first loads with a page's first formula lays that whole page out a second time,
 *  and React holds the page turn until it is there. */
function loadMathFonts(): void {
	for (const face of document.fonts ?? []) {
		if (/^["']?KaTeX_(Main|Math|AMS|Caligraphic|Size[1-4])\b/.test(face.family)) void face.load().catch(() => {});
	}
}

export function AppShell({ children }: { children: React.ReactNode }) {
	const [contentRoot, setContentRoot] = useState<HTMLElement | null>(null);
	const pathname = usePathname();
	const focus = isFocusRoute(pathname ?? "/");
	// for the notices beside the shell (globals.css .lh-notices)
	useLayoutEffect(() => {
		document.documentElement.toggleAttribute("data-lh-nav-shown", !focus);
		return () => document.documentElement.removeAttribute("data-lh-nav-shown");
	}, [focus]);
	useEffect(() => whenIdle(loadMathFonts), []);
	// The first read of the courses is the server's slowest (it loads its code and every course session): done before the page is pressed.
	useEffect(() => focus ? undefined : whenIdle(prepareCourses), [focus]);
	// The session screen is by far the largest: with its code here already, the first session opens as fast as the next ones.
	useEffect(() => focus ? undefined : whenIdle(() => void import("@/components/chat").catch(() => {})), [focus]);
	useEffect(() => focus ? undefined : whenIdle(() => void import("@/components/course/course-screen").catch(() => {})), [focus]);
	return (
		<HostRouteLifetimeProvider pathname={pathname}>
		<HostContentRootContext.Provider value={contentRoot}>
			<InteractionLayersProvider><CompanionProvider><SettingsDialogProvider>
				<PageTurns />
				{!focus && <NavMotion kind="rail"><NavRail /></NavMotion>}
				{/* the rail takes the left inset and the bar the bottom one, so the page between them pads for neither twice */}
				<FilePathDropZone className={cn("relative isolate min-h-0 min-w-0 flex-1", !focus && "lh-nav-inset")} onContentRoot={setContentRoot}>{children}</FilePathDropZone>
				{!focus && <NavMotion kind="bar"><NavBar /></NavMotion>}
				<SessionsPanel />
				{/* The single document-level keydown listener (keyboard wave A) —
				    after the content in the tree, but it's window-level so order only
				    matters for the events it dispatches, never for DOM priority. */}
				<KeyboardShortcuts />
				<RecordingSign />
				<RecordingSign />
				<PluginWidgets />
				{/* Android app only: "Claude sign-in expired" (fork, 2026-11-29). */}
				<ClaudeSigninPopup />
			</SettingsDialogProvider></CompanionProvider></InteractionLayersProvider>
		</HostContentRootContext.Provider>
		</HostRouteLifetimeProvider>
	);
}
