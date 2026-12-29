"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, ChevronDownIcon, Loader2Icon, SparklesIcon } from "lucide-react";
import {
	LESSON_LANGUAGES,
	lessonLengthLabel,
	placementQuestionTarget,
	type CourseRecord,
	type DraftSkill,
	type LessonLanguage,
	type LessonMaterial,
} from "@/src/core";
import { SidebarToggle } from "@/components/sidebar";
import { CourseMaterialsPanel } from "@/components/course-materials-panel";
import { RichLine, RichText } from "@/components/rich-text";
import { isCoarsePointer } from "@/components/enter-submits";
import { LengthOptions } from "@/components/session-setup";
import { cn } from "@/lib/utils";

/**
 * Per-course 4-step onboarding wizard:
 *   1. Basics (at /course/new — course record created on submit)
 *   2. Sources (inline dropzone/files/camera/links; advance once 1+ source added)
 *   3. Skill map (live reading + drafting progress, review, ask for changes, approve)
 *   4. Starting point (placement test vs start from beginning; persisted on CourseRecord)
 *
 * `CourseDraftReview` is also reused when re-drafting an active course's skill map.
 * No vocabulary/glossary UI is rendered here.
 */

const STEPS = [
	{ num: 1, label: "Basics" },
	{ num: 2, label: "Sources" },
	{ num: 3, label: "Skill map" },
	{ num: 4, label: "Starting point" },
] as const;

export function OnboardingSteps({ active }: { active: 1 | 2 | 3 | 4 }) {
	return (
		<nav aria-label="Course setup steps" data-testid="onboarding-steps" className="mb-5">
			<ol className="flex flex-wrap items-center gap-1.5 pb-1 sm:flex-nowrap sm:gap-2 sm:overflow-x-auto">
				{STEPS.map((s, idx) => {
					const done = s.num < active;
					const current = s.num === active;
					return (
						<li key={s.num} className="flex shrink-0 items-center gap-1.5 sm:gap-2">
							<span
								aria-current={current ? "step" : undefined}
								className={cn(
									"inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs font-medium sm:gap-1.5 sm:px-2.5 sm:text-xs",
									current
										? "border-primary/50 bg-primary/15 text-foreground"
										: done
											? "border-border/60 bg-muted/40 text-muted-foreground"
											: "border-border/40 text-muted-foreground",
								)}
							>
								<span
									className={cn(
										"grid size-4 place-items-center rounded-full text-xs",
										current ? "bg-primary text-primary-foreground" : done ? "bg-muted text-foreground" : "border border-border/60",
									)}
								>
									{done ? <CheckIcon className="size-2.5" /> : s.num}
								</span>
								<span>{s.label}</span>
							</span>
							{idx < STEPS.length - 1 && <span aria-hidden className="hidden h-px w-4 bg-border/60 sm:block" />}
						</li>
					);
				})}
			</ol>
		</nav>
	);
}

// ─── Step 1: Basics (/course/new) ────────────────────────────────────────────

export function NewCourseOnboarding({
	folders,
	defaultLanguage,
	defaultLessonMinutes,
}: {
	folders: readonly string[];
	defaultLanguage: LessonLanguage;
	defaultLessonMinutes?: number;
}) {
	const router = useRouter();
	const [title, setTitle] = useState("");
	const titleRef = useRef<HTMLInputElement>(null);
	// not on a touch screen: the keyboard would open by itself. After mounting, because the server cannot know the screen
	useEffect(() => { if (!isCoarsePointer()) titleRef.current?.focus(); }, []);
	const [language, setLanguage] = useState<LessonLanguage>(defaultLanguage);
	const [folder, setFolder] = useState("");
	const [addingFolder, setAddingFolder] = useState(false);
	const [newFolder, setNewFolder] = useState("");
	const [examDate, setExamDate] = useState("");
	const [lessonMinutes, setLessonMinutes] = useState<number | "">("");
	const [moreOpen, setMoreOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = title.trim();
		if (!trimmed) {
			setError("Enter a course name to continue.");
			return;
		}
		setBusy(true);
		setError(null);
		const chosenFolder = addingFolder ? newFolder.trim() : folder.trim();
		try {
			const res = await fetch("/api/courses", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: trimmed,
					language,
					...(chosenFolder ? { folder: chosenFolder } : {}),
					...(examDate ? { examDate } : {}),
					...(lessonMinutes !== "" ? { lessonMinutes } : {}),
				}),
			});
			const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
			if (!res.ok || !body.id) {
				setError(body.error ?? `Could not create course (${res.status}).`);
				setBusy(false);
				return;
			}
			router.replace(`/course/${body.id}`);
		} catch {
			setError("Could not reach the server — try again.");
			setBusy(false);
		}
	};

	return (
		<div className="h-full overflow-y-auto [scrollbar-gutter:stable] bg-background text-foreground" data-testid="onboarding-new-course">
			<header className="lh-drag sticky top-0 z-20 border-b border-border/60 bg-background/90 pb-2 pl-[var(--lh-safe-left)] pr-[var(--lh-safe-right)] pt-[calc(0.5rem+var(--lh-safe-top))] backdrop-blur">
				<div className="mx-auto flex min-h-[56px] max-w-5xl items-center gap-3 px-4 sm:px-6">
					<SidebarToggle />
					<h1 className="font-title text-[26px] leading-tight text-foreground sm:text-[30px]">New course</h1>
				</div>
			</header>

			<div className="mx-auto max-w-2xl px-4 pb-[calc(3rem+var(--lh-safe-bottom))] pt-5 sm:px-6">
				<OnboardingSteps active={1} />

				<div className="rounded-2xl bg-container-low p-5 sm:p-6">
						<h2 className="font-prose text-xl font-semibold text-foreground">Tell us about your course</h2>
						<p className="mt-1 font-prose text-sm text-muted-foreground">
							We&apos;ll use this to build your skill map and schedule reviews. You can change everything later.
						</p>

						<form className="mt-5 space-y-4" onSubmit={(e) => void submit(e)}>
							<label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
								Course name
								<input
									ref={titleRef}
									value={title}
									onChange={(e) => {
										setTitle(e.target.value);
										if (error) setError(null);
									}}
									placeholder="e.g. Calculus II, Linear Algebra, Macroeconomics"
									required
									data-testid="onboarding-title-input"
									className="lh-input w-full rounded-xl border border-transparent bg-container px-3 py-2.5 font-prose text-sm text-foreground outline-none focus:border-primary"
								/>
							</label>

							<div className="grid gap-4 sm:grid-cols-2">
								<label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
									Teaching language
									<select
										value={language}
										onChange={(e) => setLanguage(e.target.value as LessonLanguage)}
										data-testid="onboarding-language-select"
										className="w-full rounded-xl border border-transparent bg-container px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary"
									>
										{LESSON_LANGUAGES.map((l) => (
											<option key={l.id} value={l.id}>
												{l.label}
											</option>
										))}
									</select>
								</label>

								<label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
									Exam date <span className="font-normal text-muted-foreground">(optional)</span>
									<input
										type="date"
										value={examDate}
										onChange={(e) => setExamDate(e.target.value)}
										data-testid="onboarding-exam-date-input"
										className="w-full rounded-xl border border-transparent bg-container px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary"
									/>
								</label>
							</div>

							<div className="space-y-1.5 text-xs font-medium text-muted-foreground">
								<label htmlFor="onboarding-folder">
									Folder <span className="font-normal text-muted-foreground">(optional)</span>
								</label>
								{!addingFolder ? (
									<select
										id="onboarding-folder"
										value={folder}
										data-testid="onboarding-folder-select"
										onChange={(e) => {
											if (e.target.value === "__new__") {
												setAddingFolder(true);
												setFolder("");
											} else {
												setFolder(e.target.value);
											}
										}}
										className="w-full rounded-xl border border-transparent bg-container px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary"
									>
										<option value="">No folder</option>
										{folders.map((f) => (
											<option key={f} value={f}>
												{f}
											</option>
										))}
										<option value="__new__">+ New folder…</option>
									</select>
								) : (
									<div className="flex gap-2">
										<input
											value={newFolder}
											onChange={(e) => setNewFolder(e.target.value)}
											placeholder="e.g. 2026 Fall"
											autoFocus
											data-testid="onboarding-new-folder-input"
											className="lh-input min-w-0 flex-1 rounded-xl border border-transparent bg-container px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary"
										/>
										<button
											type="button"
											onClick={() => {
												setAddingFolder(false);
												setNewFolder("");
											}}
											className="lh-touch inline-flex items-center justify-center rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
										>
											Cancel
										</button>
									</div>
								)}
							</div>

							<div className="border-t border-border/50 pt-3">
								<button
									type="button"
									aria-expanded={moreOpen}
									onClick={() => setMoreOpen((v) => !v)}
									data-testid="onboarding-more-options"
									className="lh-touch inline-flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
								>
									<ChevronDownIcon className={cn("size-3.5 shrink-0 transition-transform", moreOpen && "rotate-180")} />
									More options
								</button>
								{moreOpen && (
									<label className="mt-3 block space-y-1.5 text-xs font-medium text-muted-foreground">
										Lesson length
										<select
											value={lessonMinutes}
											onChange={(e) => setLessonMinutes(e.target.value === "" ? "" : Number(e.target.value))}
											data-testid="onboarding-lesson-length-select"
											className="w-full rounded-xl border border-transparent bg-container px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary"
										>
											<option value="">
												Global default{defaultLessonMinutes !== undefined ? ` (${lessonLengthLabel(defaultLessonMinutes)})` : ""}
											</option>
											<LengthOptions />
										</select>
									</label>
								)}
							</div>

							{error && (
								<p role="alert" className="text-xs text-error">
									{error}
								</p>
							)}

							<div className="flex justify-end pt-2">
								<button
									type="submit"
									disabled={busy}
									data-testid="onboarding-step1-next"
									className="m3-button lh-press m3-target inline-flex items-center justify-center gap-2 bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
								>
									{busy ? <Loader2Icon className="size-4 shrink-0 animate-spin" /> : null}
									Next: Add sources
									<ArrowRightIcon className="size-4 shrink-0" />
								</button>
							</div>
						</form>
					</div>
				</div>
		</div>
	);
}

// ─── Reusable Draft Review (Onboarding Step 3 + Active Re-drafting) ─────────

export function CourseDraftReview({
	course,
	reused,
	drafting,
	readingCount = 0,
	busy,
	error,
	isRedraft = false,
	onDraft,
	onApprove,
	onBackToSources,
	onCancelRedraft,
}: {
	course: CourseRecord;
	reused: Record<string, { name: string; statement: string }>;
	drafting: boolean;
	readingCount?: number;
	busy: boolean;
	error: string | null;
	isRedraft?: boolean;
	onDraft: (feedback?: string) => void;
	onApprove: () => void;
	onBackToSources?: () => void;
	onCancelRedraft?: () => void;
}) {
	const [feedback, setFeedback] = useState("");
	const draft = course.draft;
	const nameOf = (key: string): string => {
		const found = draft?.skills.find((s) => s.key === key);
		return found ? found.name : key;
	};
	const reusedCount = draft ? draft.skills.filter((s) => Boolean(s.reuse)).length : 0;

	if (drafting || course.status === "drafting") {
		return (
			<section
				data-testid="course-drafting"
				className="rounded-2xl bg-container-low p-5 text-center sm:p-6"
			>
				<div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary">
					<Loader2Icon className="size-5 animate-spin" />
				</div>
				<h2 className="font-prose text-lg font-semibold text-foreground">
					{readingCount > 0 ? "Reading your sources & building your skill map…" : "Building your skill map…"}
				</h2>
				<p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
					{readingCount > 0
						? `${readingCount} source${readingCount === 1 ? " is" : "s are"} still being read. As soon as reading finishes, the planner extracts skills and prerequisites.`
						: "Extracting skills, prerequisites, and connections to what you already know."}
				</p>
				<p className="mt-3 text-xs text-muted-foreground">
					Runs in the background — you can leave this page and come back anytime.
				</p>
			</section>
		);
	}

	if (!draft) {
		return (
			<section
				data-testid="course-draft-error"
				className="space-y-4 rounded-2xl border border-error/40 bg-card/50 p-5 sm:p-6"
			>
				<div>
					<h2 className="font-prose text-lg font-semibold text-foreground">Couldn&apos;t build the skill map</h2>
					<p className="mt-1 text-sm text-error">
						{error ?? course.error ?? "Something went wrong while drafting the skill map."}
					</p>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2">
						{onBackToSources && (
							<button
								type="button"
								disabled={busy}
								onClick={onBackToSources}
								className="lh-touch inline-flex items-center justify-center gap-1.5 rounded-full bg-container-high px-4 py-2 text-sm font-semibold text-foreground hover:bg-container-highest disabled:opacity-50"
							>
								<ArrowLeftIcon className="size-3.5 shrink-0" />
								Back to sources
							</button>
						)}
						{isRedraft && onCancelRedraft && (
							<button
								type="button"
								disabled={busy}
								onClick={onCancelRedraft}
								className="lh-touch inline-flex items-center justify-center rounded-lg bg-container px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
							>
								Cancel
							</button>
						)}
					</div>
					<button
						type="button"
						disabled={busy}
						data-testid="course-draft-retry"
						onClick={() => onDraft()}
						className="m3-button lh-press m3-target inline-flex items-center justify-center gap-1.5 bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
					>
						Try again
					</button>
				</div>
			</section>
		);
	}

	return (
		<section data-testid="course-draft-review" className="space-y-5">
			<div className="rounded-2xl bg-container-low p-5 sm:p-6">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="min-w-0 flex-1">
						<h2 className="font-prose text-xl font-semibold text-foreground">
							{isRedraft ? "Review updated skill map" : "Review your skill map"}
						</h2>
						<p className="mt-1 text-xs text-muted-foreground">
							{draft.skills.length} {draft.skills.length === 1 ? "skill" : "skills"}
							{reusedCount > 0 ? ` · ${reusedCount} reused from your graph` : ""}
							{draft.feedback ? " · updated from your feedback" : ""}
						</p>
					</div>
					{isRedraft && onCancelRedraft && (
						<button
							type="button"
							disabled={busy}
							data-testid="draft-cancel-redraft"
							onClick={onCancelRedraft}
							className="lh-touch lh-press inline-flex items-center justify-center rounded-lg bg-container px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
						>
							Cancel &amp; keep current map
						</button>
					)}
				</div>

				{draft.summary && (
					<div className="mt-3 text-sm leading-relaxed text-foreground/90">
						<RichText>{draft.summary}</RichText>
					</div>
				)}
				{course.error && (
					<p className="mt-2 text-xs text-error" role="alert">
						Last re-draft failed: {course.error}
					</p>
				)}
				{error && (
					<p className="mt-2 text-xs text-error" role="alert">
						{error}
					</p>
				)}
			</div>

			<ol className="space-y-2.5" data-testid="draft-skill-list">
				{draft.skills.map((s: DraftSkill, index) => {
					const reusedInfo = s.reuse ? reused[s.reuse] : undefined;
					return (
						<li key={s.key} data-testid={`draft-skill-${s.key}`} className="rounded-xl bg-container-low p-4">
							<div className="flex flex-wrap items-baseline gap-2">
								<span className="tabular-nums text-xs text-muted-foreground">{index + 1}.</span>
								<span className="font-prose text-sm font-semibold text-foreground">
									<RichLine>{s.name}</RichLine>
								</span>
								{s.reuse && (
									<span
										title={reusedInfo?.name ? `Links to existing skill: ${reusedInfo.name}` : "Reuses an existing skill"}
										className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
									>
										Reused
									</span>
								)}
								{s.cite && <span className="ml-auto text-xs text-muted-foreground">{s.cite}</span>}
							</div>
							<div className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
								<RichText>{s.statement}</RichText>
							</div>
							{s.requires.length > 0 && (
								<div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
									<span>Requires:</span>
									{s.requires.map((reqKey) => (
										<span key={reqKey} className="rounded-full border border-border/70 px-2 py-0.5 text-foreground/85">
											<RichLine>{nameOf(reqKey)}</RichLine>
										</span>
									))}
								</div>
							)}
						</li>
					);
				})}
			</ol>

			<div className="space-y-3 rounded-2xl bg-container-low p-5 sm:p-6">
				<label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
					Want any changes? <span className="font-normal text-muted-foreground">(optional)</span>
					<textarea
						value={feedback}
						onChange={(e) => setFeedback(e.target.value)}
						rows={2}
						placeholder="e.g. Split integration techniques into two skills, or drop chapter 1"
						data-testid="draft-feedback"
						className="lh-input w-full rounded-xl border border-transparent bg-container px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
					/>
				</label>

				<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
					<div className="flex flex-wrap items-center gap-2">
						{onBackToSources && !isRedraft && (
							<button
								type="button"
								disabled={busy}
								onClick={onBackToSources}
								className="lh-touch inline-flex items-center justify-center gap-1.5 rounded-full bg-container-high px-4 py-2 text-sm font-semibold text-foreground hover:bg-container-highest disabled:opacity-50"
							>
								<ArrowLeftIcon className="size-3.5 shrink-0" />
								Back to sources
							</button>
						)}
						<button
							type="button"
							disabled={busy || feedback.trim() === ""}
							data-testid="draft-revise"
							onClick={() => {
								const trimmed = feedback.trim();
								if (!trimmed) return;
								setFeedback("");
								onDraft(trimmed);
							}}
							className="lh-touch inline-flex items-center justify-center rounded-full bg-container-high px-4 py-2 text-sm font-semibold text-foreground hover:bg-container-highest disabled:pointer-events-none disabled:opacity-50"
						>
							Ask for changes
						</button>
					</div>

					<button
						type="button"
						disabled={busy}
						data-testid="draft-approve"
						onClick={onApprove}
						className="m3-button lh-press m3-target inline-flex items-center justify-center gap-2 bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
					>
						{busy ? <Loader2Icon className="size-4 shrink-0 animate-spin" /> : <CheckIcon className="size-4 shrink-0" />}
						Approve skill map
					</button>
				</div>
			</div>
		</section>
	);
}

// ─── Steps 2–4: Sources, Skill Map, Starting Point ───────────────────────────

export function CourseOnboarding({
	course,
	reused,
	skillCount,
	allContextCheck,
	drafting,
	weighing,
	busy,
	error,
	materialCount,
	readingCount,
	onMaterialsChange,
	onDraft,
	onApprove,
	onCompleteOnboarding,
}: {
	course: CourseRecord;
	reused: Record<string, { name: string; statement: string }>;
	skillCount: number;
	allContextCheck: boolean;
	drafting: boolean;
	weighing: boolean;
	busy: boolean;
	error: string | null;
	materialCount: number;
	readingCount: number;
	onMaterialsChange: (materials: LessonMaterial[]) => void;
	onDraft: (feedback?: string) => void;
	onApprove: () => void;
	onCompleteOnboarding: (takePlacement: boolean) => void;
}) {
	const [editingSources, setEditingSources] = useState(false);

	// Step 4 auto-completes when every skill is already known from other courses.
	const isStep4 = skillCount > 0;
	useEffect(() => {
		if (isStep4 && allContextCheck) {
			onCompleteOnboarding(false);
		}
	}, [isStep4, allContextCheck, onCompleteOnboarding]);

	const activeStep: 2 | 3 | 4 = isStep4
		? 4
		: !editingSources && (drafting || Boolean(course.draft) || course.status === "drafting" || course.status === "error")
			? 3
			: 2;

	const targetQuestions = placementQuestionTarget(skillCount);

	if (activeStep === 4 && allContextCheck) {
		return null;
	}

	return (
		<div className="mx-auto max-w-2xl px-4 pb-[calc(3rem+var(--lh-safe-bottom))] pt-5 sm:px-6" data-testid={`onboarding-step-${activeStep}`}>
			<OnboardingSteps active={activeStep} />

			{activeStep === 2 && (
				<div className="space-y-5 rounded-2xl bg-container-low p-5 sm:p-6">
					<div>
						<h2 className="font-prose text-xl font-semibold text-foreground">Add your course sources</h2>
						<p className="mt-1 text-sm text-muted-foreground">
							Upload your syllabus, slides, notes, or past exams. You can continue as soon as one source is added — reading finishes in the background.
						</p>
					</div>

					<CourseMaterialsPanel courseId={course.id} onMaterialsChange={onMaterialsChange} />

					{error && (
						<p role="alert" className="text-xs text-error">
							{error}
						</p>
					)}

					<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-4">
						<span className="text-xs text-muted-foreground">
							{materialCount === 0
								? "Add at least 1 source to continue"
								: readingCount > 0
									? `${materialCount} added · ${readingCount} reading in background`
									: `${materialCount} source${materialCount === 1 ? "" : "s"} ready`}
						</span>
						<button
							type="button"
							disabled={busy || drafting || materialCount === 0}
							data-testid="onboarding-build-map"
							onClick={() => {
								setEditingSources(false);
								onDraft();
							}}
							className="m3-button lh-press m3-target inline-flex items-center justify-center gap-2 bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
						>
							<SparklesIcon className="size-4 shrink-0" />
							Build skill map
							<ArrowRightIcon className="size-4 shrink-0" />
						</button>
					</div>
				</div>
			)}

			{activeStep === 3 && (
				<CourseDraftReview
					course={course}
					reused={reused}
					drafting={drafting}
					readingCount={readingCount}
					busy={busy}
					error={error}
					onDraft={onDraft}
					onApprove={onApprove}
					onBackToSources={() => setEditingSources(true)}
				/>
			)}

			{activeStep === 4 && (
				<div className="space-y-5 rounded-2xl bg-container-low p-5 sm:p-6" data-testid="placement-offer">
					<div className="space-y-1.5">
						<div className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
							<CheckIcon className="size-3" />
							Skill map approved · {skillCount} {skillCount === 1 ? "skill" : "skills"}
						</div>
						<h2 className="font-prose text-2xl font-semibold text-foreground">Find your starting point</h2>
						<p className="text-sm text-muted-foreground">
							Take a quick placement test ({targetQuestions === 1 ? "1 short question" : `about ${targetQuestions} short questions`}, hardest first) so we skip what you already know — or start fresh from the beginning.
						</p>
						{weighing && (
							<p className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground" data-testid="onboarding-auto-weighing">
								<Loader2Icon className="size-3.5 animate-spin text-primary" />
								Weighing skills by exam priority in the background…
							</p>
						)}
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<button
							type="button"
							disabled={busy}
							data-testid="placement-take"
							onClick={() => onCompleteOnboarding(true)}
							className="lh-touch lh-press flex flex-col items-start gap-1.5 rounded-xl border border-primary/50 bg-primary/10 p-4 text-left transition-colors hover:bg-primary/20 disabled:opacity-50"
						>
							<span className="text-sm font-semibold text-foreground">Take placement test</span>
							<span className="text-xs leading-relaxed text-muted-foreground">
								Recommended if you already know part of this course. Credit earned right away.
							</span>
						</button>

						<button
							type="button"
							disabled={busy}
							data-testid="placement-skip"
							onClick={() => onCompleteOnboarding(false)}
							className="lh-touch lh-press flex flex-col items-start gap-1.5 rounded-xl bg-container p-4 text-left transition-colors hover:bg-muted disabled:opacity-50"
						>
							<span className="text-sm font-semibold text-foreground">Start from the beginning</span>
							<span className="text-xs leading-relaxed text-muted-foreground">
								Jump straight to your course overview and learn skills in order.
							</span>
						</button>
					</div>

					{error && (
						<p role="alert" className="text-xs text-error">
							{error}
						</p>
					)}
				</div>
			)}
		</div>
	);
}
