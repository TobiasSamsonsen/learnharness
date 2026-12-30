"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PlusIcon, MoreHorizontalIcon, PencilLineIcon } from "lucide-react";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { useInteractionLayer } from "@/components/interaction-layers";
import { HEAD_COUNT, SECTION_HEAD } from "@/components/section-heads";
import { LectureNoteView } from "@/components/lecture-note-view";
import { createLectureNote, deleteLectureNote, fetchLectureNotes, thumbnailUrl, updateLectureNote, type LectureNoteItem } from "@/components/lecture-notes-client";
import { useNotifyHub } from "@/components/server-events";
import { defaultNoteTitle, titleShowsDate, todayDate } from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * The Lecture notes row of the course page (owner, 2026-11-19): a Netflix-style strip of the course's lectures, the first card a
 * "+" that starts a note, each card an ink thumbnail with the title and date. A card opens the note on its infinite canvas
 * (?notes=<id> in the address, so a reload comes back to it); its ⋯ renames, redates or deletes it.
 */

const PARAM = "notes";
const PARAM_EVENT = "lh-notes-param";

function subscribeParam(onChange: () => void): () => void {
	window.addEventListener("popstate", onChange);
	window.addEventListener(PARAM_EVENT, onChange);
	return () => {
		window.removeEventListener("popstate", onChange);
		window.removeEventListener(PARAM_EVENT, onChange);
	};
}

/** The open note's id from the address, and a setter that pushes it there (null closes). */
function useOpenNote(): [string | null, (id: string | null) => void] {
	const id = useSyncExternalStore(subscribeParam, () => (window.location ? new URLSearchParams(window.location.search).get(PARAM) : null), () => null);
	const set = useCallback((next: string | null) => {
		if (!window.location) return;
		const url = new URL(window.location.href);
		if (next) url.searchParams.set(PARAM, next);
		else url.searchParams.delete(PARAM);
		window.history.pushState(window.history.state, "", url);
		window.dispatchEvent(new Event(PARAM_EVENT));
	}, []);
	return [id, set];
}

const CARD_W = "w-40 shrink-0 snap-start";

const READ_DOT: Record<LectureNoteItem["read"], { label: string; dot: string } | null> = {
	none: null,
	unread: { label: "Not read to text yet: it is read when 30 minutes have passed since you left it", dot: "bg-warning" },
	reading: { label: "Reading your handwriting…", dot: "animate-pulse bg-primary" },
	read: { label: "Read: the tutor can use this note", dot: "bg-success" },
	error: { label: "Could not be read to text", dot: "bg-error" },
};

export function LectureNotesRow({
	courseId,
	layout = "strip",
	createSignal = 0,
	headless = false,
}: {
	courseId: string;
	/** "strip": horizontal scroll row; "grid": responsive multi-column grid (Materials & Notes tab). */
	layout?: "strip" | "grid";
	/** Increment to open the New lecture note dialog externally (e.g. Overview quick action). */
	createSignal?: number;
	/** Render only the dialogs & open canvas (for ?notes=<id> deep links / external + New note trigger). */
	headless?: boolean;
}) {
	const [notes, setNotes] = useState<LectureNoteItem[] | null>(null);
	const [openId, setOpenId] = useOpenNote();
	const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "edit"; note: LectureNoteItem } | null>(null);
	const lastCreateSignal = useRef(createSignal);

	useEffect(() => {
		if (createSignal > lastCreateSignal.current) {
			lastCreateSignal.current = createSignal;
			setDialog({ kind: "create" });
		}
	}, [createSignal]);

	const refresh = useCallback(() => {
		void fetchLectureNotes(courseId).then(setNotes);
	}, [courseId]);
	useEffect(refresh, [refresh]);
	// the live channel is optional here (an isolated render has none): without it the row simply refetches when it mounts
	const hub = useNotifyHub();
	useEffect(() => {
		const off = hub?.subscribe("courses-changed", refresh);
		return () => {
			off?.();
		};
	}, [hub, refresh]);

	const count = notes?.length ?? 0;
	const cardClass = layout === "grid" ? "min-w-0" : CARD_W;
	return (
		<section data-testid="course-lecture-notes" className={headless ? "contents" : "min-w-0"}>
			{!headless && (
				<>
					<h2 className={SECTION_HEAD}>
						Lecture notes
						{count > 0 && <span className={HEAD_COUNT}>{count}</span>}
					</h2>
					<div
						data-testid={layout === "grid" ? "lecture-notes-grid" : "lecture-notes-strip"}
						className={
							layout === "grid"
								? "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4"
								: "lh-no-scrollbar -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1"
						}
					>
						<button
							type="button"
							data-testid="lecture-note-new"
							aria-label="New lecture note"
							onClick={() => setDialog({ kind: "create" })}
							className={cn(cardClass, "lh-touch flex aspect-[4/3] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/55 bg-card/60 text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-card hover:text-foreground")}
						>
							<PlusIcon className="size-6" />
							<span className="font-prose text-xs font-medium">New note</span>
						</button>
						{(notes ?? []).map((n) => (
							<div key={n.id} data-testid="lecture-note-card" className={cn(cardClass, "group relative")}>
								<button type="button" onClick={() => setOpenId(n.id)} className="block w-full text-left">
									<div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-border/50 bg-[#f6f3ee]">
										{READ_DOT[n.read] && <span data-testid="lecture-note-read" data-read={n.read} title={READ_DOT[n.read]!.label} className={cn("absolute bottom-1.5 right-1.5 size-2.5 rounded-full ring-2 ring-[#f6f3ee]", READ_DOT[n.read]!.dot)} />}
										{n.inkAt > 0 ? (
											// eslint-disable-next-line @next/next/no-img-element
											<img src={thumbnailUrl(courseId, n.id, n.inkAt)} alt="" loading="lazy" className="size-full object-cover" />
										) : (
											<div className="grid size-full place-items-center text-muted-foreground">
												<PencilLineIcon className="size-6" />
											</div>
										)}
									</div>
									<div className="mt-1.5 line-clamp-2 font-prose text-sm font-medium leading-snug text-foreground">{n.title}</div>
									{!titleShowsDate(n) && <div className="text-xs tabular-nums text-muted-foreground">{n.date}</div>}
								</button>
								<button
									type="button"
									data-testid="lecture-note-edit"
									aria-label={`Edit ${n.title}`}
									onClick={() => setDialog({ kind: "edit", note: n })}
									style={{ position: "absolute" }}
									className="m3-target right-2 top-2 grid size-8 place-items-center rounded-full bg-container-low text-foreground shadow-md backdrop-blur transition-colors hover:bg-accent"
								>
									<MoreHorizontalIcon className="size-4" />
								</button>
							</div>
						))}
					</div>
				</>
			)}
			{dialog && (
				<NoteDialog
					courseId={courseId}
					dialog={dialog}
					onClose={() => setDialog(null)}
					onDone={(opened) => {
						setDialog(null);
						refresh();
						if (opened) setOpenId(opened);
					}}
				/>
			)}
			{openId && <LectureNoteView courseId={courseId} noteId={openId} onClose={() => setOpenId(null)} />}
		</section>
	);
}

/** The create / edit dialog: a title and a date; an existing note can also be deleted (after a second press). */
function NoteDialog({
	courseId,
	dialog,
	onClose,
	onDone,
}: {
	courseId: string;
	dialog: { kind: "create" } | { kind: "edit"; note: LectureNoteItem };
	onClose: () => void;
	onDone: (openNoteId?: string) => void;
}) {
	const editing = dialog.kind === "edit" ? dialog.note : null;
	const [date, setDate] = useState(editing?.date ?? todayDate());
	const [title, setTitle] = useState(editing?.title ?? "");
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const backdropDismiss = useBackdropDismiss(onClose);
	useInteractionLayer({ kind: "modal", enabled: true, rootRef, onClose: () => { onClose(); return "closed"; } });

	const save = async () => {
		setBusy(true);
		setError(null);
		if (editing) {
			// the title goes only when it was changed: an unchanged (or emptied) field keeps an automatic title automatic
			const changed = title.trim() !== "" && title.trim() !== editing.title;
			const ok = await updateLectureNote(courseId, editing.id, { ...(changed ? { title: title.trim() } : {}), date });
			if (ok) onDone();
			else setError("Could not save the change.");
		} else {
			const created = await createLectureNote(courseId, { ...(title.trim() ? { title: title.trim() } : {}), date });
			if (created) onDone(created.id);
			else setError("Could not create the note.");
		}
		setBusy(false);
	};
	const remove = async () => {
		if (!editing) return;
		setBusy(true);
		if (await deleteLectureNote(courseId, editing.id)) onDone();
		else {
			setError("Could not delete the note.");
			setBusy(false);
		}
	};

	return (
		<div ref={rootRef} className="contents">
			<div role="dialog" aria-modal="true" aria-label={editing ? "Edit lecture note" : "New lecture note"} data-testid="lecture-note-dialog" data-lh-scrim="" className="fixed inset-0 z-50 flex items-center justify-center" {...backdropDismiss}>
				<form
					data-lh-dialog=""
					className="mx-4 w-full max-w-sm p-6"
					onClick={(e) => e.stopPropagation()}
					onSubmit={(e) => {
						e.preventDefault();
						void save();
					}}
				>
					<h2 className="text-xl font-semibold">{editing ? "Edit lecture note" : "New lecture note"}</h2>
					<label className="mt-3 block text-xs text-muted-foreground">
						Title
						<input
							data-testid="lecture-note-title"
							value={title}
							onChange={(e) => setTitle(e.target.value)}
							placeholder={defaultNoteTitle(date)}
							maxLength={120}
							autoFocus
							className="mt-1.5 h-11 w-full rounded-xl border border-transparent bg-container-high px-3 text-base text-foreground outline-none focus:border-primary"
						/>
					</label>
					<label className="mt-3 block text-xs text-muted-foreground">
						Date
						<input data-testid="lecture-note-date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-transparent bg-container-high px-3 text-base text-foreground outline-none focus:border-primary" />
					</label>
					{error && <p className="mt-2 text-xs text-destructive">{error}</p>}
					<div className="mt-4 flex items-center justify-between gap-2">
						{editing ? (
							<button type="button" data-testid="lecture-note-delete" disabled={busy} onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))} className="lh-press min-h-10 rounded-full px-3 text-sm font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50">
								{confirmDelete ? "Delete lecture and its ink?" : "Delete"}
							</button>
						) : (
							<span />
						)}
						<div className="flex gap-2">
							<button type="button" onClick={onClose} className="lh-press min-h-10 rounded-full px-4 text-sm font-semibold text-muted-foreground hover:bg-accent hover:text-foreground">
								Cancel
							</button>
							<button type="submit" data-testid="lecture-note-save" disabled={busy} className="lh-press min-h-10 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:brightness-110 disabled:pointer-events-none disabled:opacity-50">
								{editing ? "Save" : "Start note"}
							</button>
						</div>
					</div>
				</form>
			</div>
		</div>
	);
}
