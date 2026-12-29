"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ActivityIcon, BookOpenIcon, CalendarCheckIcon, MessageSquareIcon, MoreHorizontalIcon, PlusIcon, SettingsIcon, TabletIcon, WaypointsIcon, type LucideIcon } from "lucide-react";
import { markKeyboard } from "@/components/shell/keyboard-room";
import { ActivitySection, toBlobs, useActivity } from "@/components/activity-dock";
import { AnchoredPopover } from "@/components/anchored-popover";
import { useCompanion } from "@/components/companion-provider";
import { CompanionIcon, CompanionPanel, companionState } from "@/components/companion-status";
import { useInteractionLayer } from "@/components/interaction-layers";
import { PluginNavActions } from "@/components/plugin-chrome";
import { useSettingsDialog } from "@/components/settings/settings-host.tsx";
import { todayItemCount, useTodayOverview } from "@/components/today-section";
import { Hint } from "@/components/ui/hint";
import { Sheet, SheetHeader } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * Navigation (Material 3; owner, 2026-12-22): four places. A bottom bar on phones, a slim rail on tablet and computer.
 * Both step aside while a session is open, so a lesson has the whole screen. Plugins, background work and Settings sit at
 * the end of the rail, and under More on a phone.
 */

export interface NavItem {
	href: string;
	label: string;
	icon: LucideIcon;
	/** Other paths that belong to this place. */
	owns?: (path: string) => boolean;
	/** The page holds nothing the server reads, so all of it is fetched ahead and a press needs no answer from the server. */
	ahead?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
	{ href: "/", label: "Schedule", icon: CalendarCheckIcon },
	{ href: "/courses", label: "Courses", icon: BookOpenIcon, ahead: true, owns: (p) => p.startsWith("/course/") },
	{ href: "/sessions", label: "Sessions", icon: MessageSquareIcon, owns: (p) => p.startsWith("/chat/") },
	{ href: "/graph", label: "Graph", icon: WaypointsIcon },
];

/** The place `path` belongs to. Pure. */
export function activeNavHref(path: string): string | null {
	return NAV_ITEMS.find((i) => i.href === path || i.owns?.(path))?.href ?? null;
}

/** A session or a round of cards is open: no navigation, it has the screen. The draft page (/chat/new) still shows it. Pure. */
export function isFocusRoute(path: string): boolean {
	return path === "/cards" || (path.startsWith("/chat/") && path !== "/chat/new");
}

/** The pill behind an icon: the Material 3 active indicator. It grows from the icon when its place opens (K1). */
const PILL = "relative isolate grid h-8 place-items-center rounded-full transition-[background-color,color] duration-200";
const INDICATOR = "before:absolute before:inset-0 before:-z-10 before:rounded-full before:bg-primary-container before:transition-[scale,opacity]";

function NavLink({ item, from, active, badge, className, pill }: { item: NavItem; from: string; active: boolean; badge?: number; className?: string; pill: string }) {
	const Icon = item.icon;
	return (
		<Link
			href={item.href}
			prefetch={item.ahead ? true : null}
			// Back leads to Schedule, then out of the app: moving between places does not pile up history (C5)
			replace={from !== "/"}
			aria-current={active ? "page" : undefined}
			data-testid={`nav-${item.label.toLowerCase()}`}
			className={cn("lh-no-drag group grid justify-items-center gap-1 text-xs font-semibold", active ? "text-foreground" : "text-muted-foreground hover:text-foreground", className)}
		>
			<span className={cn(PILL, INDICATOR, pill, active ? "text-on-primary-container before:duration-(--lh-enter-small-ms) before:ease-(--lh-enter)" : "group-hover:bg-container-high before:scale-x-[0.4] before:opacity-0 before:duration-(--lh-exit-small-ms) before:ease-(--lh-exit)")}>
				<Icon className="size-[22px]" strokeWidth={active ? 2.3 : 2} aria-hidden />
				{badge ? (
					<span className="absolute -top-1 right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-review px-1 text-xs leading-none font-bold tabular-nums text-on-review" aria-label={`${badge} to do`}>
						{badge}
					</span>
				) : null}
			</span>
			{item.label}
		</Link>
	);
}

function useTodayBadge(): number {
	const overview = useTodayOverview();
	return overview ? todayItemCount(overview.courses) : 0;
}

/** Phones. */
export function NavBar() {
	const pathname = usePathname() ?? "/";
	const active = activeNavHref(pathname);
	const badge = useTodayBadge();
	const [more, setMore] = useState(false);
	const running = toBlobs(useActivity().feed).length;
	const companion = useCompanion();
	useEffect(() => setMore(false), [pathname]);
	useEffect(markKeyboard, []);
	return (
		<>
			<nav
				aria-label="Main"
				data-lh-nav="bar"
				className="lh-no-drag z-20 flex shrink-0 justify-around bg-container-low px-1 pt-2.5 pb-[calc(0.75rem+var(--lh-safe-bottom))] min-[700px]:hidden"
			>
				{NAV_ITEMS.map((item) => <NavLink key={item.href} item={item} from={pathname} active={active === item.href} badge={item.href === "/" ? badge : undefined} className="min-w-16 flex-1" pill="w-14" />)}
				<button
					type="button"
					data-testid="nav-more"
					aria-haspopup="dialog"
					aria-expanded={more}
					onClick={() => setMore(true)}
					className="group grid min-w-16 flex-1 justify-items-center gap-1 text-xs font-semibold text-muted-foreground"
				>
					<span className={cn(PILL, "w-14 group-hover:bg-container-high")}>
						<MoreHorizontalIcon className="size-[22px]" aria-hidden />
						{(running > 0 || companion.tablet || companion.status?.active) && <span className="absolute top-0.5 right-3 size-2 rounded-full bg-primary" />}
					</span>
					More
				</button>
			</nav>
			{more && <MoreSheet onClose={() => setMore(false)} />}
		</>
	);
}

function MoreSheet({ onClose }: { onClose: () => void }) {
	const root = useRef<HTMLDivElement>(null);
	const { open: openSettings } = useSettingsDialog();
	const companion = useCompanion();
	useInteractionLayer({ kind: "modal", enabled: true, rootRef: root, onClose: () => { onClose(); return "closed"; } });
	return (
		<Sheet rootRef={root} label="More" testid="more-sheet" backdrop={{ onClick: onClose }}>
			<SheetHeader title="More" onClose={onClose} closeLabel="Close" />
			<div className="min-h-0 space-y-1 overflow-y-auto px-3 pb-3">
				<PluginNavActions variant="list" onRun={onClose} />
				<button
					type="button"
					data-testid="settings-entry"
					onClick={() => { onClose(); openSettings(); }}
					className="flex min-h-14 w-full items-center gap-4 rounded-2xl px-3 text-left text-base font-medium hover:bg-accent"
				>
					<SettingsIcon className="size-[22px] text-muted-foreground" aria-hidden />
					Settings
				</button>
				{companion.tablet ? <div className="rounded-2xl bg-container p-4"><CompanionPanel /></div> : companion.status?.active && (
					<button
						type="button"
						data-testid="nav-tablet"
						onClick={() => { onClose(); companion.openPairing(); }}
						className="flex min-h-14 w-full items-center gap-4 rounded-2xl px-3 text-left text-base font-medium hover:bg-accent"
					>
						<TabletIcon className="size-[22px] text-muted-foreground" aria-hidden />
						{companion.hasTablet ? "Tablet connected" : "Waiting for a tablet"}
					</button>
				)}
				<ActivitySection />
			</div>
		</Sheet>
	);
}

/** Tablet and computer. */
export function NavRail() {
	const pathname = usePathname() ?? "/";
	const active = activeNavHref(pathname);
	const badge = useTodayBadge();
	const { open: openSettings } = useSettingsDialog();
	return (
		<nav
			aria-label="Main"
			data-lh-nav="rail"
			// lh-rail: the macOS window buttons sit over its top (globals.css)
			className="lh-drag lh-rail z-20 hidden w-24 shrink-0 flex-col items-center gap-3.5 overflow-y-auto bg-container-low pt-[calc(1rem+var(--lh-safe-top))] pb-[calc(0.75rem+var(--lh-safe-bottom))] lh-no-scrollbar min-[700px]:flex"
		>
			<Hint label="New session" action="new-session" side="right">
				<Link
					href="/chat/new"
					aria-label="New session"
					data-testid="new-session"
					className="lh-press lh-no-drag mb-2 grid size-14 shrink-0 place-items-center rounded-2xl bg-primary-container text-on-primary-container hover:brightness-110 active:rounded-xl"
				>
					<PlusIcon className="size-6" aria-hidden />
				</Link>
			</Hint>
			{NAV_ITEMS.map((item) => <NavLink key={item.href} item={item} from={pathname} active={active === item.href} badge={item.href === "/" ? badge : undefined} className="w-20" pill="w-14" />)}
			<PluginNavActions variant="rail" />
			<div className="mt-auto grid shrink-0 justify-items-center gap-3 pt-3">
				<ActivityButton />
				<CompanionButton />
				<RailButton icon={<SettingsIcon className="size-[22px]" aria-hidden />} label="Settings" testid="settings-entry" onClick={() => openSettings()} />
			</div>
		</nav>
	);
}

function RailButton({ icon, label, testid, onClick, buttonRef, expanded }: { icon: ReactNode; label: string; testid: string; onClick: () => void; buttonRef?: React.Ref<HTMLButtonElement>; expanded?: boolean }) {
	return (
		<button
			ref={buttonRef}
			type="button"
			data-testid={testid}
			aria-expanded={expanded}
			onClick={onClick}
			className="lh-no-drag group grid w-20 justify-items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
		>
			<span className={cn(PILL, "w-14 group-hover:bg-container-high")}>{icon}</span>
			{label}
		</button>
	);
}

/** The connected tablet (G3, G6): there only while pairing is on, or on the tablet itself. */
function CompanionButton() {
	const c = useCompanion();
	const anchor = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	if (!c.tablet) {
		if (!c.status?.active) return null;
		return (
			<RailButton
				testid="nav-tablet"
				label="Tablet"
				onClick={c.openPairing}
				icon={<><TabletIcon className="size-[22px]" aria-hidden /><span aria-label={c.hasTablet ? "Connected" : "Waiting"} role="img" className={cn("absolute top-0.5 right-3 size-2.5 rounded-full ring-2 ring-container-low", c.hasTablet ? "bg-success" : "bg-primary")} /></>}
			/>
		);
	}
	return (
		<>
			<RailButton buttonRef={anchor} expanded={open} testid="nav-computer" label="Computer" onClick={() => setOpen((v) => !v)} icon={<><CompanionIcon /><span className="sr-only">{companionState(c).label}</span></>} />
			{open && (
				<AnchoredPopover anchorRef={anchor} align="left" preferredSide="up" title="Connected computer" testid="companion-popover" className="w-80 p-5" onClose={() => { setOpen(false); return "closed"; }}>
					<CompanionPanel />
				</AnchoredPopover>
			)}
		</>
	);
}

/** Work the app does by itself (reading a PDF, research, drawing a figure): only there while something runs. */
function ActivityButton() {
	const { feed } = useActivity();
	const running = toBlobs(feed).length;
	const anchor = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	if (running === 0 && !open) return null;
	return (
		<>
			<RailButton
				buttonRef={anchor}
				expanded={open}
				testid="nav-activity"
				label="Working"
				onClick={() => setOpen((v) => !v)}
				icon={<><ActivityIcon className="size-[22px] text-primary" aria-hidden />{running > 0 && <span className="absolute -top-1 right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-xs leading-none font-bold text-primary-foreground">{running}</span>}</>}
			/>
			{open && (
				<AnchoredPopover anchorRef={anchor} align="left" preferredSide="up" title="Background work" testid="nav-activity-panel" className="w-80 p-1" onClose={() => { setOpen(false); return "closed"; }}>
					<ActivitySection />
				</AnchoredPopover>
			)}
		</>
	);
}
