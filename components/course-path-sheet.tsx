"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GripVerticalIcon, Loader2Icon, PinIcon, RefreshCwIcon, SparklesIcon, XIcon } from "lucide-react";
import type { CourseSkillView, CourseView, LearningPath, LectureNoteListItem } from "@/src/core";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { useInteractionLayer } from "@/components/interaction-layers";
import { RichLine } from "@/components/rich-text";
import { cn } from "@/lib/utils";

/**
 * The Path sheet (2026-12-21, docs/learning-order-implementation-plan.md step 6): "Follow my course" (a hint, recent
 * lecture notes, the AI matcher with a 1-click Undo), the pinned "Up next" queue (drag the grip by mouse or finger;
 * ↑ / ↓ on the focused grip) and the predicted continuation grouped by track. The My path / Exam priority switch lives on the Overview;
 * this sheet only shows the mode. Right drawer on sm+, bottom sheet on phones (like CourseSkillSheet).
 */

/** Lecture-note chips shown for "Follow my course". */
const RECENT_NOTES = 5;

const BTN =
	"lh-press m3-target inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-3 text-xs font-medium text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-50";
/** An in-row icon action: 32 px like the Learn pill beside it (m3-target still pads the hit area to 48). */
const ICON_BTN =
	"m3-target lh-press inline-flex size-8 shrink-0 rounded-full items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

/** The PATCH body that restores `previous` (Undo of a "Follow my course" run). Pure. */
export function undoPatch(previous: LearningPath): Record<string, unknown> {
	return { mode: previous.mode ?? null, pinned: previous.pinned, tracks: previous.tracks ?? null, summary: previous.summary ?? null };
}

/** `list` with the item at `from` moved to `to` (a copy). Pure. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
	const out = [...list];
	const [item] = out.splice(from, 1);
	if (item === undefined) return out;
	out.splice(Math.max(0, Math.min(to, out.length)), 0, item);
	return out;
}

/** The predicted continuation: Up next without the pinned skills, grouped by track in Up next's order (the active track
 *  first). Skills in no track are grouped under "Other". Pure. */
export function predictedGroups(nextUp: readonly string[], byId: ReadonlyMap<string, CourseSkillView>): Array<{ label: string; skills: CourseSkillView[] }> {
	const groups: Array<{ label: string; skills: CourseSkillView[] }> = [];
	for (const id of nextUp) {
		const s = byId.get(id);
		if (!s || s.pinnedIndex !== undefined) continue;
		const label = s.trackLabel ?? "Other";
		const group = groups.find((g) => g.label === label);
		if (group) group.skills.push(s);
		else groups.push({ label, skills: [s] });
	}
	return groups;
}

export function CoursePathSheet({
	open,
	data,
	busy,
	onClose,
	onChanged,
	onLearn,
}: {
	open: boolean;
	data: Pick<CourseView, "course" | "skills" | "nextUp" | "order">;
	busy: boolean;
	onClose: () => void;
	onChanged: () => void;
	onLearn: (skillId: string) => void;
}) {
	const courseId = data.course.id;
	const [hint, setHint] = useState("");
	const [notes, setNotes] = useState<LectureNoteListItem[]>([]);
	const [pickedNotes, setPickedNotes] = useState<Set<string>>(() => new Set());
	const [running, setRunning] = useState<"match" | "predict" | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [undo, setUndo] = useState<LearningPath | null>(null);
	// drag to reorder the pinned queue, by mouse or finger (pointer events on a grip handle)
	const [dragId, setDragId] = useState<string | null>(null);
	/** The queue as the learner is arranging it (while dragging, and until the saved order comes back). */
	const [preview, setPreview] = useState<string[] | null>(null);
	const listRef = useRef<HTMLOListElement>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const backdropDismiss = useBackdropDismiss(onClose);
	useInteractionLayer({
		kind: "modal",
		enabled: open,
		rootRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	useEffect(() => {
		if (!open) return;
		setError(null);
		let cancelled = false;
		void fetch(`/api/courses/${courseId}/lecture-notes`, { cache: "no-store" })
			.then((r) => (r.ok ? (r.json() as Promise<{ notes: LectureNoteListItem[] }>) : { notes: [] }))
			.then((body) => {
				if (!cancelled) setNotes([...body.notes].sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_NOTES));
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [open, courseId]);

	const byId = useMemo(() => new Map(data.skills.map((s) => [s.id, s])), [data.skills]);
	const pinned = useMemo(() => data.order.path.pinned.filter((id) => byId.has(id) && !byId.get(id)!.learned), [data.order.path.pinned, byId]);
	const groups = useMemo(() => predictedGroups(data.nextUp, byId), [data.nextUp, byId]);
	// the saved order (or a failed save) replaces the arranged one
	const pinnedKey = pinned.join(",");
	useEffect(() => setPreview(null), [pinnedKey]);

	if (!open) return null;

	const disabled = busy || saving || running !== null;

	const patch = async (body: Record<string, unknown>): Promise<boolean> => {
		setSaving(true);
		setError(null);
		try {
			const res = await fetch(`/api/courses/${courseId}/path`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (!res.ok) {
				setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed (${res.status})`);
				return false;
			}
			return true;
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
			return false;
		} finally {
			setSaving(false);
			onChanged();
		}
	};

	/** The whole stored pinned list with the unlearned part replaced by `next` (learned pins stay, after it). */
	const setPinned = (next: string[]) => {
		const learnedPins = data.order.path.pinned.filter((id) => !next.includes(id) && byId.get(id)?.learned);
		void patch({ pinned: [...next, ...learnedPins] }).then((ok) => {
			if (!ok) setPreview(null);
		});
	};
	const shown = preview ?? pinned;
	/** Save an arranged order, keeping it on screen until the saved one comes back. */
	const commitOrder = (next: string[]) => {
		if (next.join(",") === pinnedKey) {
			setPreview(null);
			return;
		}
		setPreview(next);
		setPinned(next);
	};
	/** Keyboard reorder on the grip handle (↑ / ↓). */
	const moveBy = (id: string, delta: number) => {
		const from = shown.indexOf(id);
		const to = from + delta;
		if (from < 0 || to < 0 || to >= shown.length) return;
		commitOrder(moveItem(shown, from, to));
	};
	/** Where the dragged skill lands: before the first other row whose middle is below the pointer. */
	const dragTo = (id: string, clientY: number) => {
		const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-pin-id]") ?? [])].filter((el) => el.dataset.pinId !== id);
		const at = rows.findIndex((el) => {
			const r = el.getBoundingClientRect();
			return clientY < r.top + r.height / 2;
		});
		const others = rows.map((el) => el.dataset.pinId!);
		others.splice(at < 0 ? others.length : at, 0, id);
		setPreview((prev) => ((prev ?? pinned).join(",") === others.join(",") ? prev : others));
	};

	const plan = async (kind: "match" | "predict") => {
		setRunning(kind);
		setError(null);
		try {
			const body =
				kind === "predict"
					? { predictOnly: true }
					: { ...(hint.trim() ? { prompt: hint.trim() } : {}), ...(pickedNotes.size > 0 ? { lectureNoteIds: [...pickedNotes] } : {}) };
			const res = await fetch(`/api/courses/${courseId}/path`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (!res.ok) {
				setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed (${res.status})`);
				return;
			}
			const { previous } = (await res.json()) as { learningPath: LearningPath; previous: LearningPath };
			setUndo(previous);
			if (kind === "match") {
				setHint("");
				setPickedNotes(new Set());
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setRunning(null);
			onChanged();
		}
	};

	const canMatch = hint.trim() !== "" || pickedNotes.size > 0;
	const storedError = data.order.path.error;

	return (
		<div ref={rootRef} className="fixed inset-0 z-50 flex justify-end bg-background/60 backdrop-blur-[2px] max-sm:items-end" {...backdropDismiss}>
			<div
				role="dialog"
				aria-modal="true"
				aria-label="Learning path"
				data-testid="course-path-sheet"
				onClick={(e) => e.stopPropagation()}
				className={cn(
					"flex h-full w-full flex-col border-border bg-card shadow-2xl",
					"sm:w-[440px] sm:max-w-[92vw] sm:border-l sm:pt-[var(--lh-safe-top)] sm:pb-[var(--lh-safe-bottom)] sm:pr-[var(--lh-safe-right)]",
					"max-sm:h-auto max-sm:max-h-[88dvh] max-sm:rounded-t-2xl max-sm:border-t max-sm:pb-[calc(1rem+var(--lh-safe-bottom))]",
				)}
			>
				<div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />

				{/* Header */}
				<div className="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-3.5">
					<div className="min-w-0 flex-1">
						<h2 className="font-prose text-base font-semibold text-foreground">Learning path</h2>
						<p className="mt-0.5 font-prose text-xs text-muted-foreground" data-testid="path-sheet-mode">
							{data.order.mode === "path" ? "My path" : "Exam priority"}
							{data.order.auto ? " (auto)" : ""}
							{data.order.mode === "exam" ? " is on: Up next follows exam priority. Switch to My path on the Overview to use this order." : ""}
						</p>
					</div>
					<button
						type="button"
						aria-label="Close learning path"
						data-testid="path-sheet-close"
						onClick={onClose}
						className="m3-icon-button m3-target lh-press -mr-1 -mt-1 inline-flex shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<XIcon className="size-4" />
					</button>
				</div>

				<div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-3.5">
					{/* Follow my course */}
					<section className="space-y-2.5 rounded-xl border border-border/45 bg-background/50 p-3.5" data-testid="path-follow">
						<h3 className="text-[13px] font-medium text-muted-foreground">Follow my course</h3>
						<textarea
							value={hint}
							onChange={(e) => setHint(e.target.value)}
							rows={3}
							placeholder="e.g. 'Week 3: eigenvalues' or paste a semester plan..."
							data-testid="path-hint"
							className="w-full resize-y rounded-lg border border-border/60 bg-background px-3 py-2 font-prose text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/60"
						/>
						{notes.length > 0 && (
							<div className="flex flex-wrap gap-1.5" role="group" aria-label="Recent lecture notes">
								{notes.map((n) => {
									const on = pickedNotes.has(n.id);
									return (
										<button
											key={n.id}
											type="button"
											aria-pressed={on}
											data-testid={`path-note-${n.id}`}
											onClick={() =>
												setPickedNotes((prev) => {
													const next = new Set(prev);
													if (next.has(n.id)) next.delete(n.id);
													else next.add(n.id);
													return next;
												})
											}
											className={cn(
												"m3-target inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 font-prose text-xs transition-colors",
												on ? "border-primary/50 bg-primary/15 text-foreground" : "border-border/50 bg-background/60 text-muted-foreground hover:bg-accent",
											)}
										>
											<span className="tabular-nums">{n.date}</span>
											<span className="min-w-0 truncate">· {n.topic ?? n.title}</span>
										</button>
									);
								})}
							</div>
						)}
						<div className="flex flex-wrap items-center gap-2">
							<button type="button" disabled={disabled || !canMatch} onClick={() => void plan("match")} data-testid="path-match" className={cn(BTN, "border-primary/45 bg-primary/15")}>
								{running === "match" ? <Loader2Icon className="size-3.5 animate-spin" /> : <SparklesIcon className="size-3.5" />}
								Match &amp; order
							</button>
							{undo && (
								<span className="inline-flex items-center gap-2 font-prose text-xs text-muted-foreground" data-testid="path-undo-banner">
									Path updated.
									<button
										type="button"
										disabled={disabled}
										data-testid="path-undo"
										onClick={() => {
											const previous = undo;
											setUndo(null);
											void patch(undoPatch(previous));
										}}
										className="text-primary underline-offset-2 hover:underline"
									>
										Undo
									</button>
								</span>
							)}
						</div>
						{data.order.path.summary && <p className="font-prose text-xs text-muted-foreground">{data.order.path.summary}</p>}
					</section>

					{(error || storedError) && (
						<p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-prose text-xs text-destructive" data-testid="path-error">
							{error ?? storedError}
						</p>
					)}

					{/* Pinned queue */}
					<section className="space-y-2" data-testid="path-pinned">
						<div className="flex items-center justify-between gap-2">
							<h3 className="text-[13px] font-medium text-muted-foreground">Up next · Pinned</h3>
							{pinned.length > 0 && (
								<button type="button" disabled={disabled} onClick={() => setPinned([])} data-testid="path-clear" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
									Clear
								</button>
							)}
						</div>
						{pinned.length === 0 ? (
							<p className="font-prose text-xs text-muted-foreground">Nothing pinned. Pin skills to learn them first, in your order.</p>
						) : (
							<ol ref={listRef} className="space-y-1.5">
								{shown.map((id, i) => {
									const s = byId.get(id);
									if (!s) return null;
									return (
										<li
											key={id}
											data-testid={`path-pin-${id}`}
											data-pin-id={id}
											className={cn(
												"flex items-center gap-1.5 rounded-xl border bg-background/60 py-1.5 pl-1 pr-2 transition-shadow",
												dragId === id ? "relative z-10 border-primary/50 shadow-lg" : "border-border/45",
											)}
										>
											<button
												type="button"
												aria-label={`Reorder ${s.name}: drag, or press the up and down arrow keys`}
												aria-roledescription="drag handle"
												disabled={disabled}
												data-testid={`path-drag-${id}`}
												onPointerDown={(e) => {
													if (disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
													e.preventDefault();
													try {
														e.currentTarget.setPointerCapture(e.pointerId);
													} catch {
														// the pointer is already gone: moves still reach the handle while it is over it
													}
													setDragId(id);
													setPreview(shown);
												}}
												onPointerMove={(e) => {
													if (dragId === id) dragTo(id, e.clientY);
												}}
												onPointerUp={(e) => {
													if (dragId !== id) return;
													if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
													setDragId(null);
													commitOrder(preview ?? pinned);
												}}
												onPointerCancel={() => {
													setDragId(null);
													setPreview(null);
												}}
												onKeyDown={(e) => {
													if (e.key === "ArrowUp" || e.key === "ArrowDown") {
														e.preventDefault();
														moveBy(id, e.key === "ArrowUp" ? -1 : 1);
													}
												}}
												className={cn(ICON_BTN, "touch-none", dragId === id ? "cursor-grabbing" : "cursor-grab")}
											>
												<GripVerticalIcon className="size-4" />
											</button>
											<span className="w-4 shrink-0 text-center font-mono text-xs tabular-nums text-muted-foreground">{i + 1}</span>
											<span className="min-w-0 flex-1">
												<span className="block font-prose text-sm text-foreground">
													<RichLine>{s.name}</RichLine>
												</span>
												{s.missing.length > 0 && <span className="block whitespace-nowrap text-[11px] text-muted-foreground">Builds on {s.missing.length}</span>}
											</span>
											<span className="flex shrink-0 items-center gap-1">
											<button type="button" aria-label={`Unpin ${s.name}`} disabled={disabled} onClick={() => setPinned(pinned.filter((x) => x !== id))} className={ICON_BTN} data-testid={`path-unpin-${id}`}>
												<XIcon className="size-4" />
											</button>
											<button type="button" disabled={disabled} onClick={() => onLearn(id)} className={BTN} data-testid={`path-learn-${id}`}>
												Learn
											</button>
											</span>
										</li>
									);
								})}
							</ol>
						)}
					</section>

					{/* Predicted continuation */}
					<section className="space-y-2" data-testid="path-predicted">
						<div className="flex items-center justify-between gap-2">
							<h3 className="text-[13px] font-medium text-muted-foreground">Predicted next</h3>
							<button type="button" disabled={disabled} onClick={() => void plan("predict")} data-testid="path-repredict" className={BTN}>
								{running === "predict" || data.order.planning ? <Loader2Icon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
								Re-predict
							</button>
						</div>
						{groups.length === 0 ? (
							<p className="font-prose text-xs text-muted-foreground">Nothing left to learn.</p>
						) : (
							groups.map((g) => {
								const active = data.order.mode === "path" && g.label === data.order.activeTrack;
								return (
									<div key={g.label} className={cn("space-y-1 rounded-xl border p-2.5", active ? "border-primary/40 bg-primary/[0.05]" : "border-border/40")} data-testid="path-track">
										<div className="flex items-center justify-between gap-2 px-0.5">
											<span className="font-prose text-xs font-medium text-foreground">
												{g.label}
												{active && <span className="ml-1.5 text-[11px] font-normal text-primary">current</span>}
											</span>
											<span className="text-[11px] tabular-nums text-muted-foreground">{g.skills.length} left</span>
										</div>
										<ul className="divide-y divide-border/30">
											{g.skills.map((s) => (
												<li key={s.id} className="flex items-center gap-2 py-1.5">
													<span className="min-w-0 flex-1 font-prose text-sm text-foreground">
														<RichLine>{s.name}</RichLine>
													</span>
													<button
														type="button"
														aria-label={`Pin ${s.name}`}
														disabled={disabled}
														onClick={() => setPinned([...pinned, s.id])}
														className={ICON_BTN}
														data-testid={`path-pin-btn-${s.id}`}
													>
														<PinIcon className="size-4" />
													</button>
													<button type="button" disabled={disabled} onClick={() => onLearn(s.id)} className={BTN} data-testid={`path-learn-${s.id}`}>
														Learn
													</button>
												</li>
											))}
										</ul>
									</div>
								);
							})
						)}
					</section>
				</div>
			</div>
		</div>
	);
}
