"use client";

import { useEffect, useRef, useState } from "react";
import { ArchiveIcon, ArchiveRestoreIcon, Loader2Icon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { LESSON_LANGUAGES, type CourseRecord, type LessonLanguage, type Pace } from "@/src/core";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { useInteractionLayer } from "@/components/interaction-layers";
import { CoursePace } from "@/components/course-pace";
import { DeleteCourseDialog } from "@/components/course-row-actions";
import { useExamActions } from "@/components/exam-plan";
import { cn } from "@/lib/utils";

/**
 * Slide-over Course Settings sheet (bottom sheet on phone):
 * Basics (title, folder, language, pace), Exam planning (date, weighing status,
 * manual Weigh again fallback), Skill map & calibration (Re-draft, Placement test),
 * and Danger zone (styled DeleteCourseDialog).
 */

const BTN =
	"lh-touch lh-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50";

export function CourseSettingsSheet({
	open,
	course,
	folders,
	globalPace,
	hasSkills,
	materialCount,
	drafting,
	weighing,
	busy,
	onClose,
	onChanged,
	onRedraft,
	onPlacement,
	onDeleted,
}: {
	open: boolean;
	course: CourseRecord;
	folders: readonly string[];
	globalPace?: Pace;
	hasSkills: boolean;
	materialCount: number;
	drafting: boolean;
	weighing: boolean;
	busy: boolean;
	onClose: () => void;
	onChanged: () => void;
	onRedraft: () => void;
	onPlacement: () => void;
	onDeleted: () => void;
}) {
	const [title, setTitle] = useState(course.title);
	const [newFolder, setNewFolder] = useState("");
	const [addingFolder, setAddingFolder] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	const { error: examError, starting: weighingStarting, patch: patchExam, weigh } = useExamActions(course.id, onChanged);

	const rootRef = useRef<HTMLDivElement>(null);
	const backdropDismiss = useBackdropDismiss(() => {
		if (!confirmDelete) onClose();
	});
	useInteractionLayer({
		kind: "modal",
		enabled: open && !confirmDelete,
		rootRef,
		onClose: () => {
			onClose();
			return "closed";
		},
	});

	useEffect(() => {
		if (open) {
			setTitle(course.title);
			setSaveError(null);
			setAddingFolder(false);
			setNewFolder("");
		}
	}, [open, course.title]);

	if (!open) return null;

	const patchCourse = async (body: Record<string, unknown>): Promise<boolean> => {
		setSaving(true);
		setSaveError(null);
		try {
			const res = await fetch(`/api/courses/${course.id}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			if (!res.ok) {
				setSaveError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Save failed (${res.status}).`);
				return false;
			}
			onChanged();
			return true;
		} catch {
			setSaveError("Could not reach the server — try again.");
			return false;
		} finally {
			setSaving(false);
		}
	};

	const commitTitle = () => {
		const trimmed = title.trim();
		if (!trimmed) {
			setTitle(course.title);
			return;
		}
		if (trimmed !== course.title) {
			void patchCourse({ title: trimmed });
		}
	};

	const commitNewFolder = async () => {
		const trimmed = newFolder.trim();
		if (!trimmed) {
			setAddingFolder(false);
			return;
		}
		const ok = await patchCourse({ folder: trimmed });
		if (ok) {
			setNewFolder("");
			setAddingFolder(false);
		}
	};

	const hasWeights = Boolean(course.weightsAt);
	const canWeigh = hasSkills && materialCount > 0 && !drafting;

	return (
		<>
			<div ref={rootRef} className="fixed inset-0 z-50 flex justify-end bg-background/60 backdrop-blur-[2px] max-sm:items-end" {...backdropDismiss}>
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Course settings"
					data-testid="course-settings-sheet"
					onClick={(e) => e.stopPropagation()}
					className={cn(
						"flex h-full w-full flex-col border-border bg-card shadow-2xl",
						"sm:w-[440px] sm:max-w-[92vw] sm:border-l sm:pt-[var(--lh-safe-top)] sm:pb-[var(--lh-safe-bottom)] sm:pr-[var(--lh-safe-right)]",
						"max-sm:h-auto max-sm:max-h-[88dvh] max-sm:rounded-t-2xl max-sm:border-t max-sm:pb-[calc(1rem+var(--lh-safe-bottom))]",
					)}
				>
					<div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />

					<div className="flex items-center justify-between border-b border-border/45 px-4 py-3.5">
						<h2 className="text-base font-semibold text-foreground">Course settings</h2>
						<button
							type="button"
							aria-label="Close course settings"
							data-testid="course-settings-close"
							onClick={onClose}
							className="m3-icon-button m3-target lh-press -mr-1 inline-flex items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						>
							<XIcon className="size-4" />
						</button>
					</div>

					<div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
						{/* Course details */}
						<section className="space-y-3">
							<h3 className="text-sm font-medium text-muted-foreground">Basics</h3>

							<label className="block space-y-1.5 text-xs text-muted-foreground">
								Course name
								<input
									value={title}
									onChange={(e) => setTitle(e.target.value)}
									onBlur={commitTitle}
									onKeyDown={(e) => {
										if (e.key === "Enter") e.currentTarget.blur();
									}}
									data-testid="settings-course-title"
									className="lh-input w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
								/>
							</label>

							<div className="space-y-1.5 text-xs text-muted-foreground">
								<label htmlFor="settings-course-folder">Folder</label>
								{!addingFolder ? (
									<div className="flex gap-2">
										<select
											id="settings-course-folder"
											value={course.folder ?? ""}
											disabled={saving}
											data-testid="settings-course-folder"
											onChange={(e) => {
												if (e.target.value === "__new__") {
													setAddingFolder(true);
													return;
												}
												void patchCourse({ folder: e.target.value === "" ? null : e.target.value });
											}}
											className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
										>
											<option value="">No folder</option>
											{folders.map((f) => (
												<option key={f} value={f}>
													{f}
												</option>
											))}
											{course.folder && !folders.includes(course.folder) && <option value={course.folder}>{course.folder}</option>}
											<option value="__new__">+ New folder…</option>
										</select>
									</div>
								) : (
									<div className="flex gap-2">
										<input
											value={newFolder}
											onChange={(e) => setNewFolder(e.target.value)}
											placeholder="Folder name (e.g. 2026 Fall)"
											autoFocus
											onKeyDown={(e) => {
												if (e.key === "Enter") {
													e.preventDefault();
													void commitNewFolder();
												}
												if (e.key === "Escape") {
													setAddingFolder(false);
													setNewFolder("");
												}
											}}
											className="lh-input min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
										/>
										<button type="button" className={BTN} disabled={saving} onClick={() => void commitNewFolder()}>
											<PlusIcon className="size-3.5" />
											Save
										</button>
									</div>
								)}
							</div>

							<label className="block space-y-1.5 text-xs text-muted-foreground">
								Teaching language
								<select
									value={course.language ?? "en"}
									disabled={saving}
									data-testid="settings-course-language"
									onChange={(e) => void patchCourse({ language: e.target.value as LessonLanguage })}
									className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
								>
									{LESSON_LANGUAGES.map((l) => (
										<option key={l.id} value={l.id}>
											{l.label}
										</option>
									))}
								</select>
							</label>

							<CoursePace courseId={course.id} pace={course.pace} globalPace={globalPace} onSaved={onChanged} />
						</section>

						{/* Exam planning */}
						<section className="space-y-3 border-t border-border/60 pt-5" data-testid="course-exam-settings">
							<h3 className="text-sm font-medium text-muted-foreground">Exam planning</h3>
							<div className="flex flex-wrap items-center gap-2">
								<input
									type="date"
									aria-label="Exam date"
									data-testid="course-exam-date"
									value={course.examDate ?? ""}
									onChange={(e) => void patchExam({ examDate: e.target.value === "" ? null : e.target.value })}
									className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
								/>
								{course.examDate && (
									<button type="button" className={BTN} data-testid="course-exam-date-clear" onClick={() => void patchExam({ examDate: null })}>
										Clear
									</button>
								)}
							</div>

							<div className="space-y-2.5 rounded-xl border border-border/45 bg-background/50 p-3.5">
								<div className="flex items-center justify-between gap-3">
									<div className="min-w-0 font-prose text-xs text-muted-foreground">
										{weighing || weighingStarting ? (
											<span className="inline-flex items-center gap-1.5 text-foreground">
												<Loader2Icon className="size-3.5 shrink-0 animate-spin" />
												Weighing skills from your materials…
											</span>
										) : hasWeights ? (
											<div className="space-y-0.5">
												<div>Last weighed {course.weightsAt?.slice(0, 10) ?? ""}</div>
												{course.pastExams !== undefined && (
													<div className="text-muted-foreground/80">
														{course.pastExams} past exam{course.pastExams === 1 ? "" : "s"}
													</div>
												)}
											</div>
										) : (
											<span>Skills weigh automatically after approval and when new materials are added.</span>
										)}
									</div>
									<button
										type="button"
										className="lh-press m3-target inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/60 bg-background/70 px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
										disabled={!canWeigh || weighing || weighingStarting || busy}
										data-testid="course-weigh-button"
										onClick={() => void weigh()}
									>
										{hasWeights ? "Weigh again" : "Weigh now"}
									</button>
								</div>
								{hasWeights && course.weightsSummary && (
									<p className="font-prose text-xs leading-relaxed text-muted-foreground" data-testid="course-weights-found">
										{course.weightsSummary}
									</p>
								)}
								{(course.weightsError || examError) && (
									<p className="font-prose text-xs text-error" role="alert">
										{examError ?? `Weighing failed: ${course.weightsError}`}
									</p>
								)}
							</div>
						</section>

						{/* Skill map & calibration */}
						<section className="space-y-3 border-t border-border/60 pt-5">
							<h3 className="text-sm font-medium text-muted-foreground">Skill map &amp; calibration</h3>
							<div className="flex flex-wrap gap-2">
								<button
									type="button"
									className={BTN}
									disabled={busy || drafting || materialCount === 0}
									data-testid="course-draft-button"
									onClick={() => {
										onClose();
										onRedraft();
									}}
								>
									{drafting ? (
										<>
											<Loader2Icon className="size-3.5 shrink-0 animate-spin" />
											Drafting…
										</>
									) : hasSkills ? (
										"Re-draft skill map"
									) : (
										"Draft skill map"
									)}
								</button>
								{hasSkills && (
									<button
										type="button"
										className={BTN}
										disabled={busy}
										data-testid="course-placement"
										onClick={() => {
											onClose();
											onPlacement();
										}}
									>
										Take placement test
									</button>
								)}
							</div>
							{materialCount === 0 && (
								<p className="text-xs text-muted-foreground">Add curriculum sources in the Notes &amp; Sources tab to draft or re-draft the skill map.</p>
							)}
						</section>

						{saveError && (
							<p role="alert" className="text-xs text-error">
								{saveError}
							</p>
						)}

						{/* Archive */}
						<section className="space-y-2.5 border-t border-border/60 pt-5">
							<h3 className="text-sm font-medium text-muted-foreground">Archive</h3>
							<p className="font-prose text-xs text-muted-foreground">
								{course.archived
									? "Archived courses stay accessible here and in your sidebar's Archived section, with all learned skills preserved."
									: "Move this course out of Today, the Knowledge Graph, and your active sidebar list. You can unarchive it any time."}
							</p>
							<button
								type="button"
								disabled={saving}
								data-testid="course-archive-toggle"
								onClick={() => void patchCourse({ archived: !course.archived })}
								className={BTN}
							>
								{course.archived ? (
									<>
										<ArchiveRestoreIcon className="size-3.5 shrink-0" />
										Unarchive course
									</>
								) : (
									<>
										<ArchiveIcon className="size-3.5 shrink-0" />
										Archive course
									</>
								)}
							</button>
						</section>

						{/* Danger zone */}
						<section className="space-y-2.5 border-t border-border/60 pt-5">
							<h3 className="text-sm font-medium text-destructive">Danger zone</h3>
							<p className="text-xs text-muted-foreground">
								Deletes this course and its uploaded materials. Your learned skills stay saved.
							</p>
							<button
								type="button"
								data-testid="course-delete"
								onClick={() => setConfirmDelete(true)}
								className="lh-touch lh-press inline-flex items-center justify-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
							>
								<Trash2Icon className="size-3.5 shrink-0" />
								Delete course…
							</button>
						</section>
					</div>
				</div>
			</div>

			<DeleteCourseDialog
				course={confirmDelete ? { id: course.id, title: course.title } : null}
				onClose={() => setConfirmDelete(false)}
				onDeleted={() => {
					setConfirmDelete(false);
					onClose();
					onDeleted();
				}}
			/>
		</>
	);
}
