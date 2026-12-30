"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, CopyIcon, PencilIcon, PenLineIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react";
import { RichText } from "@/components/rich-text";
import { blockImageUrl, changeNoteBlock, fetchNoteText, rereadNote, type NoteTextView } from "@/components/lecture-notes-client";
import { displayNoteText, unclearPlaces } from "@/components/lecture-note-display.ts";
import { cn } from "@/lib/utils";

/**
 * The Text view of a lecture note (owner plan, 2026-12-30): the lecture's Markdown file as a page to read, the same text the tutor
 * opens. A tap on a passage shows the handwriting it came from (beside it where there is room, above it on a phone); each passage can
 * be corrected, and a correction is never replaced: when its ink changed, both versions stand here until the learner chooses.
 */

type Block = NoteTextView["blocks"][number];

function when(iso: string): string {
	const d = new Date(iso);
	const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

function statusLine(view: NoteTextView): { text: string; warn: boolean } {
	const read = view.readAt ? `Read ${when(view.readAt)}.` : "";
	if (view.status === "reading") return { text: "Reading your handwriting…", warn: false };
	if (view.status === "error") return { text: `Could not be read: ${view.error ?? "unknown error"}. It is tried again by itself.`, warn: true };
	if (view.status === "none") return { text: "Nothing written yet.", warn: false };
	if (view.status === "unread") return { text: `${read ? `${read} Changed since. ` : "Not read yet. "}It is read when 30 minutes have passed since you left the note.`, warn: read !== "" };
	return { text: view.old ? "An older reading: it will be read again as one page." : read, warn: false };
}

const small = "lh-touch inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50";
const solid = "rounded-sm border border-foreground/30 bg-muted px-2.5 py-1 text-xs hover:bg-muted/70 disabled:pointer-events-none disabled:opacity-40";

export function LectureNoteTextPanel({ courseId, noteId, onClose }: { courseId: string; noteId: string; onClose: () => void }) {
	const [view, setView] = useState<NoteTextView | null>(null);
	const [shown, setShown] = useState<string | null>(null);
	const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [query, setQuery] = useState("");
	const list = useRef<HTMLDivElement>(null);

	const refresh = useCallback(() => {
		void fetchNoteText(courseId, noteId).then((v) => v && setView(v));
	}, [courseId, noteId]);
	useEffect(refresh, [refresh]);
	useEffect(() => {
		if (view?.status !== "reading") return;
		const t = setInterval(refresh, 4000);
		return () => clearInterval(t);
	}, [view?.status, refresh]);

	const change = async (id: string, what: { text: string } | { choose: "mine" | "new" }) => {
		setBusy(true);
		const failed = await changeNoteBlock(courseId, noteId, id, what);
		setError(failed);
		if (failed === null) {
			setEditing(null);
			refresh();
		}
		setBusy(false);
	};
	const read = async (what: "changed" | "all" | string[]) => {
		setBusy(true);
		setError((await rereadNote(courseId, noteId, what)) ? null : "Could not start the reading.");
		setBusy(false);
		refresh();
	};
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(view?.markdown ?? "");
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			setError("Could not copy the text.");
		}
	};
	const goTo = (id: string) => list.current?.querySelector(`[data-block="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });

	const reading = view?.status === "reading";
	const locked = busy || reading || view?.old === true;
	const q = query.trim().toLowerCase();
	const hits = useMemo(() => (q === "" ? [] : (view?.blocks ?? []).filter((b) => b.text.toLowerCase().includes(q)).map((b) => b.id)), [q, view]);
	const unclear = useMemo(() => (view?.blocks ?? []).flatMap((b) => unclearPlaces(b.text).map((guess, i) => ({ key: `${b.id}-${i}`, id: b.id, guess }))), [view]);
	const choices = (view?.blocks ?? []).filter((b) => b.mine !== undefined);
	const line = view ? statusLine(view) : null;

	return (
		<div
			data-ink-hole=""
			data-testid="lecture-note-text"
			role="complementary"
			aria-label="Lecture note text"
			className={cn("absolute inset-y-0 right-0 z-30 flex flex-col border-l bg-background text-foreground shadow-xl", shown ? "w-[min(64rem,100%)]" : "w-[min(34rem,100%)]")}
		>
			<div className="space-y-2 border-b px-3 py-2">
				<div className="flex items-start justify-between gap-2">
					<div className="min-w-0">
						<h2 className="text-sm font-semibold">Text of this lecture</h2>
						<p className={cn("text-xs", line?.warn ? "text-warning" : "text-muted-foreground")} data-testid="lecture-note-status">
							{line?.text ?? "Loading…"}
						</p>
					</div>
					<button type="button" aria-label="Close text" onClick={onClose} className="lh-touch grid size-8 shrink-0 place-items-center rounded-full hover:bg-muted">
						<XIcon className="size-4" />
					</button>
				</div>
				{view && view.blocks.length > 0 && (
					<label className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
						<SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
						<input
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							onKeyDown={(e) => e.key === "Enter" && hits[0] && goTo(hits[0])}
							placeholder="Search in this lecture"
							aria-label="Search in this lecture"
							className="min-w-0 flex-1 bg-transparent py-0.5 outline-none"
						/>
						{q !== "" && <span className="shrink-0 text-muted-foreground">{hits.length === 0 ? "No match" : `${hits.length} ${hits.length === 1 ? "part" : "parts"}`}</span>}
					</label>
				)}
				<div className="-mx-2 flex flex-wrap items-center">
					<button type="button" disabled={!view?.markdown} onClick={() => void copy()} className={small}>
						{copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
						{copied ? "Copied" : "Copy"}
					</button>
					{view && view.status !== "none" && (
						<button type="button" disabled={busy || reading} onClick={() => void read(view.status === "read" && !view.old ? "all" : "changed")} data-testid="lecture-note-read-now" className={small}>
							<RefreshCwIcon className={cn("size-3.5", reading && "animate-spin")} />
							{view.status === "read" && !view.old ? "Read all again" : "Read now"}
						</button>
					)}
				</div>
				{error && <p role="alert" className="text-xs text-error">{error}</p>}
			</div>
			<div ref={list} className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
				{view?.blocks.length === 0 && view.status !== "none" && !reading && <p className="text-sm text-muted-foreground">The text appears here once the note has been read.</p>}
				{choices.length > 0 && (
					<p className="rounded-md border border-warning/50 px-2.5 py-1.5 text-xs">
						{choices.length === 1 ? "One passage you corrected has been read again." : `${choices.length} passages you corrected have been read again.`} Choose which version to keep.{" "}
						<button type="button" onClick={() => goTo(choices[0]!.id)} className="underline underline-offset-2">Show</button>
					</p>
				)}
				{unclear.length > 0 && (
					<div className="rounded-md border px-2.5 py-1.5 text-xs" data-testid="lecture-note-unclear">
						<p className="text-muted-foreground">{unclear.length === 1 ? "One unclear place:" : `${unclear.length} unclear places:`}</p>
						<div className="mt-1 flex flex-wrap gap-1.5">
							{unclear.map((u) => (
								<button key={u.key} type="button" onClick={() => { setShown(u.id); goTo(u.id); }} className="lh-touch max-w-full truncate rounded-full border px-2 py-0.5 hover:bg-muted">
									{u.guess}
								</button>
							))}
						</div>
					</div>
				)}
				{view?.blocks.map((b) => (
					<Passage
						key={b.id}
						block={b}
						image={view.old ? null : blockImageUrl(courseId, noteId, b.id, view.readAt ?? "")}
						open={shown === b.id}
						found={hits.includes(b.id)}
						locked={locked}
						draft={editing?.id === b.id ? editing.text : null}
						onToggle={() => setShown((s) => (s === b.id ? null : b.id))}
						onDraft={(text) => setEditing(text === null ? null : { id: b.id, text })}
						onSave={(text) => void change(b.id, { text })}
						onChoose={(choose) => void change(b.id, { choose })}
						onRead={() => void read([b.id])}
					/>
				))}
				{view && view.digest !== "" && (
					<div className="mt-4 space-y-1 border-t pt-3 text-xs text-muted-foreground" data-testid="lecture-note-digest">
						<p className="font-medium text-foreground">In the tutor&apos;s list of lectures</p>
						<p>{view.digest}</p>
						{view.stressed && <p>Stressed: {view.stressed}</p>}
						{view.hard && <p>You found hard: {view.hard}</p>}
					</div>
				)}
			</div>
		</div>
	);
}

function Passage(p: {
	block: Block;
	image: string | null;
	open: boolean;
	found: boolean;
	locked: boolean;
	draft: string | null;
	onToggle: () => void;
	onDraft: (text: string | null) => void;
	onSave: (text: string) => void;
	onChoose: (which: "mine" | "new") => void;
	onRead: () => void;
}) {
	const { block: b, draft } = p;
	return (
		<section data-block={b.id} data-testid="lecture-note-block" className={cn("scroll-mt-2 rounded-md border border-transparent px-2 py-1.5", p.open && "border-border bg-muted/30", p.found && "border-primary/60")}>
			<div className={cn(p.open && "gap-4 md:grid md:grid-cols-2")}>
				{p.open && p.image && (
					// eslint-disable-next-line @next/next/no-img-element -- a private image from the app's own server, of unknown size
					<img src={p.image} alt="Your handwriting of this passage" className="mb-3 max-h-[45vh] w-full self-start rounded-md border bg-white object-contain md:sticky md:top-2 md:mb-0 md:max-h-[75vh]" />
				)}
				<div className="min-w-0">
					{draft !== null ? (
						<>
							<textarea
								value={draft}
								onChange={(e) => p.onDraft(e.target.value)}
								rows={Math.min(20, Math.max(5, draft.split("\n").length + 1))}
								aria-label="Text of this passage"
								className="w-full resize-y rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs leading-relaxed"
							/>
							<div className="flex justify-end gap-2">
								<button type="button" onClick={() => p.onDraft(null)} className={small}>Cancel</button>
								<button type="button" disabled={p.locked} onClick={() => p.onSave(draft)} data-testid="lecture-note-block-save" className={solid}>Save</button>
							</div>
						</>
					) : b.mine !== undefined ? (
						<div className="space-y-3">
							<Version title="Your version" text={b.mine} button="Keep mine" locked={p.locked} onChoose={() => p.onChoose("mine")} />
							<Version title="The new reading" text={b.reading ?? ""} button="Use the new reading" locked={p.locked} onChoose={() => p.onChoose("new")} />
						</div>
					) : (
						<div
							onClick={() => {
								// a tap shows the handwriting; selecting text to copy does not
								if (p.image && (window.getSelection()?.isCollapsed ?? true)) p.onToggle();
							}}
							className={cn("min-w-0", p.image && "cursor-pointer")}
						>
							<RichText prose>{displayNoteText(b.text)}</RichText>
						</div>
					)}
					{b.unread && <p className="mt-1 text-xs text-warning">This part has not been read yet.</p>}
				</div>
			</div>
			{draft === null && p.image && (
				<div className="-mx-1 mt-1 flex flex-wrap items-center justify-end">
					{b.corrected && <span className="mr-auto px-2 text-xs text-muted-foreground">Corrected by you</span>}
					<button type="button" aria-expanded={p.open} onClick={p.onToggle} className={small}>
						<PenLineIcon className="size-3.5" />
						{p.open ? "Hide handwriting" : "Handwriting"}
					</button>
					{b.mine === undefined && (
						<button type="button" disabled={p.locked} onClick={() => p.onDraft(b.text)} data-testid="lecture-note-block-edit" className={small}>
							<PencilIcon className="size-3.5" />
							Edit
						</button>
					)}
					{p.open && (
						<button type="button" disabled={p.locked} onClick={p.onRead} className={small}>
							<RefreshCwIcon className="size-3.5" />
							Read again
						</button>
					)}
				</div>
			)}
		</section>
	);
}

function Version({ title, text, button, locked, onChoose }: { title: string; text: string; button: string; locked: boolean; onChoose: () => void }) {
	return (
		<div className="rounded-md border p-2">
			<div className="mb-1 flex items-center justify-between gap-2">
				<span className="text-xs font-medium">{title}</span>
				<button type="button" disabled={locked} onClick={onChoose} className={solid}>{button}</button>
			</div>
			<RichText prose>{displayNoteText(text)}</RichText>
		</div>
	);
}
