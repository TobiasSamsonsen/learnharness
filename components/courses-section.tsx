"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
	ArchiveIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	FolderIcon,
	FolderOpenIcon,
	MoreHorizontalIcon,
	PlusIcon,
} from "lucide-react";
import type { CourseSummary } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { Leave } from "@/components/motion/leave";
import { cn } from "@/lib/utils";
import { CourseRenameRow, DeleteCourseDialog } from "@/components/course-row-actions";
import { CourseMenu, FolderMenu, FolderRenameRow, type CourseMenuView } from "@/components/course-folder-menus";
import { SwipeRow } from "@/components/swipe-row";
import { examDaysLabel, filterGroups, folderKey, folderNames, groupCourses, splitArchivedCourses } from "@/src/core";

/**
 * The sidebar's Courses tab (fork addition, 2026-10-24 — docs/courses.md §6):
 * compact 2-line course rows grouped by optional semester folders, with tree
 * guide rails, subtle ⋯ action menus, and a collapsed "Archived · N" section
 * for past semesters. Freshness rides the events channel (courses-changed,
 * turn-settled, chats-changed).
 *
 * When `visible` is false (the Sessions tab is active), the component stays
 * mounted and subscribed so `onCourses` keeps session row course titles and
 * inactive-tab search match badges up to date, rendering nothing.
 */

const CLOSED_FOLDERS_KEY = "lh:courses-closed-folders";
const ARCHIVED_OPEN_KEY = "lh:courses-archived-open";
const DRAG_TYPE = "application/x-lh-course";
/** A touch long-press fires contextmenu and may then deliver the release as a click on the row. */
const RELEASE_GUARD_MS = 600;

function readClosedFoldersState(): { saved: boolean; set: Set<string> } {
	try {
		const raw = globalThis.localStorage?.getItem(CLOSED_FOLDERS_KEY);
		if (raw === null) return { saved: false, set: new Set() };
		const list = JSON.parse(raw) as unknown;
		return {
			saved: true,
			set: new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []),
		};
	} catch {
		return { saved: false, set: new Set() };
	}
}

function readArchivedOpen(): boolean {
	try {
		return globalThis.localStorage?.getItem(ARCHIVED_OPEN_KEY) === "1";
	} catch {
		return false;
	}
}

function remember(key: string, value: string) {
	try {
		globalThis.localStorage?.setItem(key, value);
	} catch {
		// remembering is a convenience
	}
}

/**
 * The row's meta line in three columns: percent, days to the exam, due count.
 * While the skill map is drafting, failed, waiting for review, or onboarding is
 * unfinished, the row shows that status instead. Pure — exported for render tests.
 */
export type CourseMetaParts = { status: string | null; percent: string | null; days: string | null; due: string | null };

export function courseMetaParts(course: CourseSummary, now: number = Date.now()): CourseMetaParts {
	const none = { percent: null, days: null, due: null };
	if (course.status === "drafting") return { status: "Drafting…", ...none };
	if (course.total === 0) {
		return {
			status: course.status === "draft" ? "Review draft" : course.status === "error" ? "Draft failed" : "Finish setup",
			...none,
		};
	}
	if (course.onboardingCompleted === false) {
		return { status: "Finish setup", ...none };
	}
	return {
		status: null,
		percent: `${course.progress}%`,
		days: course.examDate ? examDaysLabel(course.examDate, now) : null,
		due: course.needsReview > 0 ? `${course.needsReview} due` : null,
	};
}

/** The meta as one plain string: for the accessible name and the render tests. */
export function courseMeta(course: CourseSummary, now: number = Date.now()): string {
	const p = courseMetaParts(course, now);
	return [p.status, p.percent, p.days, p.due].filter((part): part is string => part !== null).join(" · ");
}

export function CourseRow({
	course,
	active,
	muted = false,
	onOpen,
	onContextMenu,
	onMenuClick,
	draggable,
	onDragStart,
	onDragEnd,
}: {
	course: CourseSummary;
	active: boolean;
	muted?: boolean;
	onOpen: () => void;
	onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
	onMenuClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
	draggable?: boolean;
	onDragStart?: (e: React.DragEvent<HTMLButtonElement>) => void;
	onDragEnd?: () => void;
}) {
	const meta = courseMetaParts(course);
	return (
		<div
			data-course-id={course.id}
			data-opens={`/course/${course.id}`}
			className={cn(
				"group relative mb-2 flex w-full items-center rounded-[24px] bg-container-low transition-colors hover:bg-container",
				active && "bg-container",
				muted && "opacity-75 hover:opacity-100",
			)}
		>
			<button
				type="button"
				onClick={onOpen}
				onContextMenu={onContextMenu}
				draggable={draggable}
				onDragStart={onDragStart}
				onDragEnd={onDragEnd}
				data-drawer-close
				data-testid="course-row"
				data-course-id={course.id}
				className="lh-touch min-w-0 flex-1 rounded-[24px] py-4 pr-2 pl-5 text-left"
			>
				<span className="flex items-center justify-between gap-2">
					<span className="truncate text-lg font-semibold leading-snug text-foreground">{course.title}</span>
					{meta.due && !muted && (
						<span className="shrink-0 rounded-full bg-review-container px-2.5 py-1 text-xs font-semibold leading-none tabular-nums text-on-review-container">
							{meta.due}
						</span>
					)}
				</span>
				{meta.status !== null ? (
					<span className={cn("mt-0.5 block truncate text-sm", course.status === "error" ? "text-error" : "text-muted-foreground")}>
						{meta.status}
					</span>
				) : meta.percent !== null ? (
					<span className="mt-2.5 flex items-center gap-3 text-sm tabular-nums text-muted-foreground" aria-label={courseMeta(course)}>
						<span className="inline-block h-2 min-w-14 flex-1 overflow-hidden rounded-full bg-container-highest" aria-hidden>
							<span
								className={cn("block h-full rounded-full transition-all", muted ? "bg-muted-foreground/50" : "bg-primary")}
								style={{ width: `${Math.min(100, Math.max(0, course.progress))}%` }}
							/>
						</span>
						<span>{meta.percent}</span>
						{meta.days && (
							<span
								className={cn(
									"truncate",
									meta.days === "passed" ? "text-muted-foreground/55" : meta.days === "today" ? "font-medium text-primary" : "",
								)}
							>
								{meta.days === "passed" ? "Exam passed" : meta.days === "today" ? "Exam today" : `Exam in ${meta.days}`}
							</span>
						)}
					</span>
				) : null}
			</button>
			{onMenuClick && (
				<button
					type="button"
					aria-label={`Course options for ${course.title}`}
					data-testid="course-menu-trigger"
					onClick={(e) => {
						e.stopPropagation();
						onMenuClick(e);
					}}
					className="m3-icon-button m3-target mr-2 inline-flex shrink-0 items-center justify-center text-muted-foreground hover:bg-container-high hover:text-foreground"
				>
					<MoreHorizontalIcon className="size-5" />
				</button>
			)}
		</div>
	);
}

/** What the open menu is about: a course (its folder list or its actions) or a folder header. */
type MenuState =
	| { kind: "course"; id: string; view: CourseMenuView }
	| { kind: "folder"; name: string; archived: boolean };

/** The last list read, so coming back to the page shows it at once, where it was. */
let lastCourses: CourseSummary[] | null = null;

export function CoursesSection({
	onCourses,
	query = "",
	visible = true,
	page = false,
}: {
	/** On the Courses page: the page scrolls and has its own New button. */
	page?: boolean;
	onCourses?: (courses: CourseSummary[]) => void;
	query?: string;
	visible?: boolean;
}) {
	const router = useRouter();
	const pathname = usePathname();
	const [courses, setCourses] = useState(lastCourses);
	const onCoursesRef = useRef(onCourses);
	onCoursesRef.current = onCourses;
	const [swipedId, setSwipedId] = useState<string | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<CourseSummary | null>(null);
	const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
	const [menu, setMenu] = useState<MenuState | null>(null);
	const menuAnchorRef = useRef<HTMLElement | null>(null);
	const menuOpenedAtRef = useRef(0);

	// Collapse state: per device, read after mount so server render and first client render agree.
	// With the last list at hand (below) this is no first render, and the page must stand as it was at once.
	const [hasSavedClosedPref, setHasSavedClosedPref] = useState(() => !lastCourses || readClosedFoldersState().saved);
	const [closedFolders, setClosedFolders] = useState<Set<string>>(() => lastCourses ? readClosedFoldersState().set : new Set());
	const [archivedOpen, setArchivedOpen] = useState(() => lastCourses !== null && readArchivedOpen());
	useEffect(() => {
		const state = readClosedFoldersState();
		setHasSavedClosedPref(state.saved);
		setClosedFolders(state.set);
		setArchivedOpen(readArchivedOpen());
	}, []);

	const persistClosedFolders = (next: Set<string>) => {
		setHasSavedClosedPref(true);
		setClosedFolders(next);
		remember(CLOSED_FOLDERS_KEY, JSON.stringify([...next]));
	};

	const toggleArchivedOpen = () => {
		const next = !archivedOpen;
		setArchivedOpen(next);
		remember(ARCHIVED_OPEN_KEY, next ? "1" : "0");
	};

	// Drag and drop: mouse and stylus only, so it never collides with touch swipe or long-press menu.
	const [canDrag, setCanDrag] = useState(false);
	const [dropTarget, setDropTarget] = useState<string | null>(null);
	useEffect(() => setCanDrag(!globalThis.matchMedia?.("(pointer: coarse)").matches), []);

	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/courses", { cache: "no-store" });
			const d = (await res.json()) as { courses: CourseSummary[] };
			lastCourses = d.courses;
			setCourses(d.courses);
			onCoursesRef.current?.(d.courses);
		} catch {
			setCourses((prev) => prev ?? []);
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh, pathname]);

	const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const schedule = () => {
		if (debounceRef.current) clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			debounceRef.current = undefined;
			void refresh();
		}, 250);
	};
	useServerEvent("courses-changed", schedule);
	useServerEvent("turn-settled", schedule);
	useServerEvent("chats-changed", schedule);
	useServerResync(() => void refresh());
	useEffect(() => () => debounceRef.current && clearTimeout(debounceRef.current), []);

	const commitRename = async (id: string, next: string) => {
		setRenamingId(null);
		const title = next.trim();
		const current = courses?.find((c) => c.id === id)?.title;
		if (!title || title === current) return;
		try {
			await fetch(`/api/courses/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title }),
			});
		} catch (err) {
			console.error("could not rename the course:", err);
		}
		void refresh();
	};

	/** Put a course in a folder, or (null) take it out of its folder. */
	const moveCourse = async (id: string, folder: string | null) => {
		setMenu(null);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ folder }),
			});
			if (!res.ok) console.error("could not move the course:", res.status);
		} catch (err) {
			console.error("could not move the course:", err);
		}
		void refresh();
	};

	const toggleArchiveCourse = async (id: string, archived: boolean) => {
		setMenu(null);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ archived }),
			});
			if (!res.ok) console.error("could not update course archive state:", res.status);
		} catch (err) {
			console.error("could not update course archive state:", err);
		}
		void refresh();
	};

	const changeFolders = async (
		body:
			| { action: "rename"; from: string; to: string }
			| { action: "remove"; name: string }
			| { action: "archive"; name: string }
			| { action: "unarchive"; name: string },
	) => {
		try {
			const res = await fetch("/api/courses/folders", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			if (!res.ok) console.error("could not change the folder:", res.status);
		} catch (err) {
			console.error("could not change the folder:", err);
		}
		void refresh();
	};

	const commitFolderRename = (from: string, next: string) => {
		setRenamingFolder(null);
		const to = next.trim();
		if (to && to !== from) void changeFolders({ action: "rename", from, to });
	};

	const newCourse = () => {
		router.push("/course/new");
	};

	const openMenu = (state: MenuState, anchor: Element | null) => {
		if (!(anchor instanceof HTMLElement)) return;
		menuOpenedAtRef.current = performance.now();
		menuAnchorRef.current = anchor;
		setMenu(state);
	};
	const courseAnchor = (id: string) => document.querySelector(`[data-course-id="${CSS.escape(id)}"]`);

	if (!visible) return null;

	const searching = query.trim() !== "";
	const { active: activeCourses, archived: archivedCourses } = splitArchivedCourses(courses ?? []);
	const activeGroupsAll = groupCourses(activeCourses);
	const activeGroups = filterGroups(activeGroupsAll, query);
	const archivedGroups = filterGroups(groupCourses(archivedCourses), query);
	const allFolders = folderNames(activeCourses);
	const menuCourse = menu?.kind === "course" ? courses?.find((c) => c.id === menu.id) : undefined;

	// First-load smart expansion: when no preference is saved yet and there are 2+ active folders,
	// keep only the newest folder (index 0, highest name) expanded.
	const effectiveClosed =
		hasSavedClosedPref || activeGroupsAll.folders.length < 2
			? closedFolders
			: new Set(activeGroupsAll.folders.slice(1).map((f) => folderKey(f.name)));

	const toggleFolder = (name: string) => {
		const key = folderKey(name);
		const next = new Set(effectiveClosed);
		if (!next.delete(key)) next.add(key);
		persistClosedFolders(next);
	};

	const anyActiveFolderOpen = activeGroupsAll.folders.some((f) => !effectiveClosed.has(folderKey(f.name)));
	const toggleAllFolders = () => {
		if (anyActiveFolderOpen) {
			const next = new Set(effectiveClosed);
			for (const f of activeGroupsAll.folders) next.add(folderKey(f.name));
			persistClosedFolders(next);
		} else {
			const next = new Set(effectiveClosed);
			for (const f of activeGroupsAll.folders) next.delete(folderKey(f.name));
			persistClosedFolders(next);
		}
	};

	const dropOn = (e: React.DragEvent, folder: string | null) => {
		setDropTarget(null);
		const id = e.dataTransfer.getData(DRAG_TYPE);
		if (!id) return;
		e.preventDefault();
		const course = courses?.find((c) => c.id === id);
		if (!course) return;
		if (folder === null ? course.folder === undefined : course.folder !== undefined && folderKey(course.folder) === folderKey(folder)) return;
		void moveCourse(id, folder);
	};

	const dropProps = (target: string, folder: string | null) =>
		canDrag
			? {
					onDragOver: (e: React.DragEvent) => {
						if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
						e.preventDefault();
						e.stopPropagation();
						e.dataTransfer.dropEffect = "move";
						if (dropTarget !== target) setDropTarget(target);
					},
					onDragLeave: (e: React.DragEvent) => {
						if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
						setDropTarget((t) => (t === target ? null : t));
					},
					onDrop: (e: React.DragEvent) => {
						e.stopPropagation();
						dropOn(e, folder);
					},
				}
			: {};

	const renderCourse = (c: CourseSummary, isArchived = false) =>
		renamingId === c.id ? (
			<CourseRenameRow key={c.id} course={c} onCommit={(next) => void commitRename(c.id, next)} onCancel={() => setRenamingId(null)} />
		) : (
			<SwipeRow
				key={c.id}
				id={c.id}
				openId={swipedId}
				onOpenChange={setSwipedId}
				actions={
					isArchived
						? [
								{ key: "unarchive", label: "Unarchive", onPress: () => void toggleArchiveCourse(c.id, false) },
								{ key: "delete", label: "Delete", tone: "danger", onPress: () => setDeleting(c) },
							]
						: [
								{ key: "folder", label: "Folder", onPress: () => openMenu({ kind: "course", id: c.id, view: "folders" }, courseAnchor(c.id)) },
								{ key: "archive", label: "Archive", onPress: () => void toggleArchiveCourse(c.id, true) },
								{ key: "delete", label: "Delete", tone: "danger", onPress: () => setDeleting(c) },
							]
				}
			>
				<CourseRow
					course={c}
					muted={isArchived}
					active={pathname === `/course/${c.id}`}
					onOpen={() => {
						if (performance.now() - menuOpenedAtRef.current < RELEASE_GUARD_MS) return;
						router.push(`/course/${c.id}`);
					}}
					onContextMenu={(e) => {
						e.preventDefault();
						openMenu({ kind: "course", id: c.id, view: "main" }, e.currentTarget);
					}}
					onMenuClick={(e) => openMenu({ kind: "course", id: c.id, view: "main" }, e.currentTarget)}
					draggable={canDrag && !isArchived}
					onDragStart={(e) => {
						e.dataTransfer.setData(DRAG_TYPE, c.id);
						e.dataTransfer.effectAllowed = "move";
					}}
					onDragEnd={() => setDropTarget(null)}
				/>
			</SwipeRow>
		);

	const renderFolder = (f: { name: string; courses: CourseSummary[] }, isArchived = false) => {
		const key = folderKey(f.name);
		const targetKey = isArchived ? `archived-folder:${key}` : `folder:${key}`;
		const open = searching || !effectiveClosed.has(key);
		const folderDue = !isArchived ? f.courses.reduce((sum, c) => sum + c.needsReview, 0) : 0;
		return (
			<div
				key={`${isArchived ? "arch:" : ""}${key}`}
				data-testid="course-folder"
				data-folder={f.name}
				{...(!isArchived ? dropProps(targetKey, f.name) : {})}
				className={cn(
					"mb-1 rounded-xl transition-colors",
					dropTarget === targetKey && "bg-accent/35 ring-1 ring-primary/50",
				)}
			>
				{renamingFolder !== null && folderKey(renamingFolder) === key ? (
					<FolderRenameRow name={f.name} onCommit={(next) => commitFolderRename(f.name, next)} onCancel={() => setRenamingFolder(null)} />
				) : (
					<div className="group flex items-center gap-0.5 rounded-lg pr-1">
						<button
							type="button"
							data-testid="course-folder-header"
							aria-expanded={open}
							onClick={() => {
								if (performance.now() - menuOpenedAtRef.current < RELEASE_GUARD_MS) return;
								if (!searching) toggleFolder(f.name);
							}}
							onContextMenu={(e) => {
								e.preventDefault();
								openMenu({ kind: "folder", name: f.name, archived: isArchived }, e.currentTarget);
							}}
							className={cn(
								"lh-touch flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-medium transition-colors hover:bg-accent/60 hover:text-foreground",
								isArchived ? "text-muted-foreground" : "text-foreground/85",
							)}
						>
							{open ? (
								<ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
							) : (
								<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
							)}
							{open ? (
								<FolderOpenIcon className="size-3.5 shrink-0 text-muted-foreground/75" />
							) : (
								<FolderIcon className="size-3.5 shrink-0 text-muted-foreground/75" />
							)}
							<span className="min-w-0 flex-1 truncate">{f.name}</span>
							{!open && folderDue > 0 && (
								<span className="shrink-0 rounded-full bg-review-container px-2.5 py-1 text-xs font-semibold leading-none tabular-nums text-on-review-container">
									{folderDue} due
								</span>
							)}
							<span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground/60">{f.courses.length}</span>
						</button>
						<button
							type="button"
							aria-label={`Folder options for ${f.name}`}
							data-testid="folder-menu-trigger"
							onClick={(e) => {
								e.stopPropagation();
								openMenu({ kind: "folder", name: f.name, archived: isArchived }, e.currentTarget);
							}}
							className="m3-target inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground/60 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 [@media(pointer:coarse)]:opacity-70"
						>
							<MoreHorizontalIcon className="size-3.5" />
						</button>
					</div>
				)}
				<Leave>{open && <div data-motion={searching ? undefined : "fold"}><div className="pt-1 pl-4">{f.courses.map((c) => renderCourse(c, isArchived))}</div></div>}</Leave>
			</div>
		);
	};

	const activeMatchCount = activeGroups.unfiled.length + activeGroups.folders.reduce((n, f) => n + f.courses.length, 0);
	const archivedMatchCount = archivedGroups.unfiled.length + archivedGroups.folders.reduce((n, f) => n + f.courses.length, 0);
	const showArchivedSection = archivedCourses.length > 0 && (!searching || archivedMatchCount > 0);
	const archivedExpanded = archivedOpen || searching;

	return (
		<div className="flex min-h-0 flex-1 flex-col" data-testid="courses-section">
			<div className={cn("mb-1.5 flex shrink-0 items-center justify-between gap-2", page ? "empty:hidden" : "mx-3")}>
				{!searching && activeGroupsAll.folders.length >= 2 ? (
					<button
						type="button"
						data-testid="courses-toggle-all"
						onClick={toggleAllFolders}
						{...dropProps("section", null)}
						className={cn(
							"m3-target rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
							dropTarget === "section" && "bg-accent text-foreground ring-1 ring-primary/50",
						)}
					>
						{anyActiveFolderOpen ? "Collapse all" : "Expand all"}
					</button>
				) : (
					<span
						data-testid="courses-toggle"
						{...dropProps("section", null)}
						className={cn(
							"rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground/75 transition-colors",
							dropTarget === "section" && "bg-accent text-foreground ring-1 ring-primary/50",
						)}
					>
						{searching ? `${activeMatchCount + archivedMatchCount} matching` : page ? null : activeCourses.length > 0 ? "Active" : "Courses"}
					</span>
				)}
				{!page && (
				<button
					type="button"
					data-testid="new-course"
					title="New course"
					onClick={() => void newCourse()}
					className="m3-target lh-press inline-flex items-center gap-1 rounded-full bg-container-high px-2.5 py-1 text-sm font-semibold text-muted-foreground transition-colors hover:bg-container-highest hover:text-foreground"
				>
					<PlusIcon className="size-3.5 shrink-0" />
					New
				</button>
				)}
			</div>

			<div className={page ? "pb-2" : "min-h-0 flex-1 overflow-y-auto px-2 pb-2"} data-testid="courses-list">
				{courses !== null && courses.length === 0 && (
					<div className="px-2 py-4 text-xs text-muted-foreground">No courses yet.</div>
				)}
				{courses !== null && courses.length > 0 && searching && activeMatchCount === 0 && archivedMatchCount === 0 && (
					<div className="px-2 py-4 text-xs text-muted-foreground">No courses match.</div>
				)}
				{courses !== null && activeCourses.length === 0 && archivedCourses.length > 0 && !searching && (
					<div className="px-2 py-3 text-xs text-muted-foreground">All courses are archived.</div>
				)}
				{activeGroups.unfiled.map((c) => renderCourse(c, false))}
				{activeGroups.folders.map((f) => renderFolder(f, false))}

				{showArchivedSection && (
					<div className="mt-3 border-t border-border/35 pt-2" data-testid="courses-archived-section">
						<button
							type="button"
							data-testid="courses-archived-toggle"
							aria-expanded={archivedExpanded}
							onClick={() => {
								if (!searching) toggleArchivedOpen();
							}}
							className="lh-touch mb-1 flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
						>
							<ArchiveIcon className="size-3.5 shrink-0" />
							Archived
							<span className="text-xs font-normal tabular-nums text-muted-foreground/60">
								{searching ? archivedMatchCount : archivedCourses.length}
							</span>
							{archivedExpanded ? (
								<ChevronDownIcon className="ml-auto size-3.5 shrink-0" />
							) : (
								<ChevronRightIcon className="ml-auto size-3.5 shrink-0" />
							)}
						</button>
						<Leave>{archivedExpanded && (
							<div data-motion={searching ? undefined : "fold"}>
								<div className="pt-0.5">
									{archivedGroups.unfiled.map((c) => renderCourse(c, true))}
									{archivedGroups.folders.map((f) => renderFolder(f, true))}
								</div>
							</div>
						)}</Leave>
					</div>
				)}
			</div>

			{menu?.kind === "course" && menuCourse && (
				<CourseMenu
					key={`${menu.id}:${menu.view}`}
					anchorRef={menuAnchorRef}
					initialView={menu.view}
					folders={allFolders}
					current={menuCourse.folder}
					archived={Boolean(menuCourse.archived)}
					onRename={() => {
						setMenu(null);
						setRenamingId(menu.id);
					}}
					onToggleArchive={() => void toggleArchiveCourse(menu.id, !menuCourse.archived)}
					onDelete={() => {
						setMenu(null);
						setDeleting(menuCourse);
					}}
					onMove={(folder) => void moveCourse(menu.id, folder)}
					onClose={() => setMenu(null)}
				/>
			)}
			{menu?.kind === "folder" && (
				<FolderMenu
					anchorRef={menuAnchorRef}
					archived={menu.archived}
					onRename={() => {
						setRenamingFolder(menu.name);
						setMenu(null);
					}}
					onToggleArchive={() => {
						const name = menu.name;
						const nextArchived = !menu.archived;
						setMenu(null);
						void changeFolders({ action: nextArchived ? "archive" : "unarchive", name });
					}}
					onRemove={() => {
						const name = menu.name;
						setMenu(null);
						void changeFolders({ action: "remove", name });
					}}
					onClose={() => setMenu(null)}
				/>
			)}
			<DeleteCourseDialog
				course={deleting}
				onClose={() => setDeleting(null)}
				onDeleted={(id) => {
					setDeleting(null);
					if (pathname === `/course/${id}`) router.push("/courses");
					void refresh();
				}}
			/>
		</div>
	);
}
