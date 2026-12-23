"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BookOpenIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, DumbbellIcon, RotateCcwIcon, SearchIcon, XIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { DeleteSessionDialog } from "@/components/delete-session-dialog";
import { CoverageMenuBlock } from "@/components/extraction-coverage";
import { useInteractionLayers, useOptionalInteractionLayers } from "@/components/interaction-layers";
import { MenuShell } from "@/components/menu-shell";
import { clearOpeningPrompt } from "@/components/opening-prompt";
import { isInteractionScopeEligible } from "@/components/plugin-input-focus";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { useCourseList } from "@/components/sessions/use-course-list";
import { useAppearance } from "@/components/settings/appearance";
import { sidebarNameFont } from "@/components/sidebar-folders";
import { SwipeRow } from "@/components/swipe-row";
import { Input } from "@/components/ui/input";
import { filterChip } from "@/components/ui/styles";
import { Leave } from "@/components/motion/leave";
import { cn } from "@/lib/utils";
import { shortDate } from "@/components/short-date";
import { courseMatches, fuzzyScore, type ChatDeleteMode, type ChatListItem } from "@/src/core";

/** A click this soon after a row's context menu opened is the release of the
 *  long-press that opened it, not a tap (ms). */
const CTX_RELEASE_GUARD_MS = 600;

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
 *  than an absolute timestamp. Beyond a week it is a short date in words
 *  ("15 Dec", with the year when it is another one), like every other
 *  date in the app. Pure — exported for tests. */
export function timeAgo(iso: string, now = new Date()): string {
	const ms = now.getTime() - new Date(iso).getTime();
	if (ms < 60_000) return "just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d ago`;
	return shortDate(iso, now);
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
	page = false,
}: {
	/** On the Sessions page: a card with an icon, like a row of Today. */
	page?: boolean;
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
	const practice = (chat.kind ?? "teach") === "practice";
	const tile = !page || compact ? null
		: chat.finished ? { tone: "bg-success-container text-on-success-container", icon: <CheckIcon aria-label="Finished" data-testid="session-finished" /> }
		: chat.course?.mode === "review" ? { tone: "bg-review-container text-on-review-container", icon: <RotateCcwIcon aria-label="Review" /> }
		: practice ? { tone: "bg-container-high text-foreground", icon: <DumbbellIcon aria-label="Practice session" /> }
		: { tone: "bg-primary-container text-on-primary-container", icon: <BookOpenIcon aria-label="Lesson" /> };
	return (
		<button
			type="button"
			onClick={onOpen}
			onContextMenu={onContextMenu}
			data-drawer-close
			data-opens={page ? `/chat/${chat.id}` : undefined}
			data-testid={kbdSelected ? "session-row-kbd" : "session-row"}
			className={cn(
				"relative mb-0.5 flex w-full items-center gap-3 rounded-2xl px-4 text-left hover:bg-accent [@media(pointer:coarse)]:min-h-11",
				// Compact rows change on hover at once (upstream, "remove the hover fade"); the others keep the fade.
				compact ? "h-9 touch:h-auto touch:py-2.5" : "min-h-14 py-2 transition-colors",
				page && !compact && "mb-1.5 min-h-[72px] gap-4 bg-container-low py-3 hover:bg-container",
				active && "bg-accent",
				kbdSelected && !active && "bg-accent/60 ring-1 ring-border",
			)}
		>
			{tile && <span className={cn("grid size-11 shrink-0 place-items-center rounded-[14px] [&_svg]:size-[22px]", tile.tone)}>{tile.icon}</span>}
			<SessionStatus busy={chat.busy || chat.compacting} />
			<span className="min-w-0 flex-1">
				{/* Titles are the learner's/teacher's WORDS — Source Sans 3, the
				    same voice the words were typed in (every input is lh-prose);
				    the meta line below stays JetBrains Mono (machine data). One
				    rule, finally applied to the picker too (owner, typography
				    round): mono = chrome, Source Sans = human words. */}
				<span className={cn("block truncate", tile ? "text-[17px] leading-snug font-semibold" : sidebarNameFont(compact))}>{chat.title}</span>
				{!compact && (
					<span className={cn("block truncate text-muted-foreground", tile ? "text-sm" : "text-xs")}>
						{courseTitle ? `${courseTitle} · ${sessionMeta(chat)}` : sessionMeta(chat)}
					</span>
				)}
			</span>
			{/* The dumbbell rides the FAR RIGHT (owner round 6, 2026-10-05) —
			    was left of the name; right-aligned keeps the titles flush with
			    the teaching rows and reads cleaner. */}
			{!tile && practice && (
				<DumbbellIcon className="size-4 shrink-0 text-muted-foreground" aria-label="Practice session" />
			)}
			{!tile && chat.finished && <CheckIcon className="size-4 shrink-0 text-success" aria-label="Finished" data-testid="session-finished" />}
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
function readKindFilter(): SessionKindFilter {
	const stored = window.localStorage.getItem(KIND_FILTER_KEY);
	return stored === "teach" || stored === "practice" ? stored : "all";
}

/** The last list read, so coming back to the page shows it at once, where it was. */
let lastChats: ChatListItem[] | null = null;

/**
 * The sessions, live: search, kind filter, the finished group, rename, delete and the row menu. The Sessions page shows it
 * as a page, the Mod+B panel as a narrow column over whatever is open.
 */
export function SessionList({ active = true, onPicked, page = false, focusSearch = 0 }: {
	/** The list is on screen: it refetches when it comes into view. */
	active?: boolean;
	/** A session was opened from the list (the panel closes itself). */
	onPicked?: () => void;
	page?: boolean;
	/** Bump it to put the cursor in the search field. */
	focusSearch?: number;
}) {
	const { appearance: { compactSessionList } } = useAppearance();
	const interactions = useInteractionLayers();
	const [chats, setChats] = useState(lastChats);
	// The course list (fork addition): titles for the session rows' labels.
	const courses = useCourseList();
	const [query, setQuery] = useState("");
	// with the last list at hand this is no first render, and the page must stand as it was at once
	const [kindFilter, setKindFilter] = useState<SessionKindFilter>(() => lastChats ? readKindFilter() : "all");
	useEffect(() => setKindFilter(readKindFilter()), []);
	const setFilter = useCallback((f: SessionKindFilter) => {
		setKindFilter(f);
		window.localStorage.setItem(KIND_FILTER_KEY, f);
	}, []);
	const pathname = usePathname();
	const router = useRouter();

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
			<span className="font-normal tabular-nums text-muted-foreground">{finishedCount}</span>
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
			lastChats = d.chats;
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
			if (pathname === `/chat/${id}`) router.push("/sessions");
			window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
		},
		[pathname, router],
	);

	useEffect(() => {
		if (focusSearch > 0) requestAnimationFrame(() => { if (isInteractionScopeEligible(searchRef.current, interactions)) searchRef.current?.focus(); });
	}, [focusSearch, interactions]);

	// Keep the kbd-selected row in view (the rows are the container's only
	// buttons, so the index matches).
	useEffect(() => {
		if (kbdIndex === null) return;
		listRef.current?.querySelectorAll("button")[kbdIndex]?.scrollIntoView({ block: "nearest" });
	}, [kbdIndex]);

	useEffect(() => {
		if (!active) return;
		void refresh();
		// Opening + navigation refetch; while open, the events channel owns
		// freshness (S6) — no interval, nothing standing.
	}, [active, pathname, refresh]);

	const unfinishedCount = shown?.filter((c) => !c.finished).length ?? 0;
	const rows = (shown ?? []).map((c, i) => {
		return renamingId === c.id ? (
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
					page={page}
					chat={c}
					active={pathname === `/chat/${c.id}`}
					kbdSelected={i === kbdIndex}
					onOpen={() => {
						if (performance.now() - ctxOpenedAtRef.current < CTX_RELEASE_GUARD_MS) return;
						setKbdIndex(null);
						router.push(`/chat/${c.id}`);
						onPicked?.();
					}}
					onContextMenu={(e) => openContext(e, c)}
					courseTitle={c.course ? courses.find((k) => k.id === c.course!.courseId)?.title : undefined}
				/>
			</SwipeRow>
		);
	});

	/** Courses that match the search, above the sessions: the old sidebar searched both. */
	const courseHits = query.trim() === "" ? [] : courses.filter((c) => courseMatches(c, query));

	return (
		<>
			<div className={cn("shrink-0 space-y-2", page ? "pb-3" : "px-3 pb-2")}>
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
								if (query === "" || !interactions.isElementEligible(e.currentTarget)) return;
								interactions.claimEscape(e);
								e.stopPropagation();
								setQuery("");
								return;
							}
							if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
							const n = shown?.length ?? 0;
							// with no session chosen, Enter opens the first line shown: a course that matches stands above the sessions
							if (e.key === "Enter" && kbdIndex === null && courseHits[0]) {
								e.preventDefault();
								router.push(`/course/${courseHits[0].id}`);
								e.currentTarget.blur();
								onPicked?.();
								return;
							}
							if (n === 0) return;
							if (e.key === "ArrowDown" || e.key === "ArrowUp") {
								e.preventDefault();
								const dir = e.key === "ArrowDown" ? 1 : -1;
								setKbdIndex((i) => (i === null || i >= n ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n));
								return;
							}
							if (e.key === "Enter") {
								const target = shown![kbdIndex !== null && kbdIndex < n ? kbdIndex : 0];
								if (!target) return;
								e.preventDefault();
								router.push(`/chat/${target.id}`);
								setKbdIndex(null);
								e.currentTarget.blur();
								onPicked?.();
							}
						}}
						placeholder="Search courses and sessions"
						aria-label="Search courses and sessions"
						className={cn("rounded-full border-transparent bg-container pr-11 pl-12", page ? "h-14 text-base md:text-base" : "h-11")}
					/>
					<SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
					{query.length > 0 && (
						<button
							type="button"
							aria-label="Clear search"
							data-testid="search-clear"
							onClick={() => {
								setQuery("");
								setKbdIndex(null);
								searchRef.current?.focus();
							}}
							className="m3-target absolute top-1/2 right-3 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<XIcon className="size-4" />
						</button>
					)}
				</span>
				<div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show sessions" data-testid="session-kind-filter">
					{(["all", "teach", "practice"] as const).map((f) => (
						<button
							key={f}
							type="button"
							data-testid={`kind-filter-${f}`}
							aria-pressed={kindFilter === f}
							onClick={() => setFilter(f)}
							className={filterChip(kindFilter === f)}
						>
							{f === "teach" ? "Lessons" : f === "all" ? "All" : "Practice"}
						</button>
					))}
				</div>
			</div>
			{courseHits.length > 0 && (
				<div className={cn("shrink-0 pb-2", !page && "max-h-[40%] overflow-y-auto px-2")} data-testid="search-courses">
					{courseHits.map((c) => (
						<Link key={c.id} href={`/course/${c.id}`} onClick={onPicked} className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium hover:bg-accent">
							<BookOpenIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
							<span className="truncate">{c.title}</span>
						</Link>
					))}
				</div>
			)}
			<div ref={listRef} className={cn(page ? "pb-4" : "min-h-0 flex-1 overflow-y-auto px-2 pb-2")}>
				{shown === null ? (
					<div className="px-2 py-4 text-xs text-muted-foreground">Loading…</div>
				) : (
					<>
						{matched!.length === 0 && courseHits.length === 0 && (
							<div className="px-2 py-4 text-xs text-muted-foreground">
								{query.trim() ? "No sessions match." : "No sessions yet. Ask something on Schedule to start one."}
							</div>
						)}
						{rows.slice(0, unfinishedCount)}
						{finishedCount > 0 && finishedHeader}
						<Leave>{rows.length > unfinishedCount && <div data-motion={query.trim() ? undefined : "fold"}>{rows.slice(unfinishedCount)}</div>}</Leave>
					</>
				)}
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
						className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:min-h-11"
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
		</>
	);
}
