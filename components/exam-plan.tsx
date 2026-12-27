"use client";

import { createContext, useContext, useState } from "react";
import { CheckIcon, Loader2Icon } from "lucide-react";
import { examDateLabel, forecastLine, readinessBasis, readinessStep, understandingColor, type Readiness, SKILL_WEIGHTS, type CoursePlan, type CourseMode, type CourseSkillView, type CourseView, type SkillWeightValue } from "@/src/core";
import { cn } from "@/lib/utils";
import { shortDate } from "@/components/short-date";
import { PAGE_HEAD, SECTION_HEAD } from "@/components/section-heads";
import { LectureNotesRow } from "@/components/lecture-notes-row";
import { priorityHint, priorityLabel, priorityShort } from "@/components/course-labels";
import { ACTION } from "@/components/ui/styles";

/**
 * The exam plan on the course page (owner, 2026-11-13 — core/exam-plan.ts): today's list and the exam card (the
 * countdown, the forecast, "Weigh by exams"), the exam's settings, plus the weight chip and the hand-edit control a
 * skill row shows.
 */

const BTN = ACTION;

/** A skill's plain-English exam priority chip, shown when someone set it or it is not the default (Low). Pure. */
export function weightChip(skill: Pick<CourseSkillView, "weight" | "weightBy">): string | null {
	return skill.weightBy !== undefined || skill.weight !== 1 ? priorityShort(skill.weight) : null;
}

// ─── the hand edit, reached by the skill rows through a context ─────────────

/** Set (0-3) or clear (null) one skill's exam weight; absent outside a course page. */
export const WeightEditContext = createContext<((skillId: string, weight: SkillWeightValue | null) => void) | null>(null);

export function WeightChip({ skill, hideModelLow = false }: { skill: Pick<CourseSkillView, "id" | "weight" | "weightBy">; hideModelLow?: boolean }) {
	if (hideModelLow && skill.weight === 1 && skill.weightBy !== "learner") return null;
	const text = weightChip(skill);
	if (!text) return null;
	return (
		<span
			data-testid={`weight-chip-${skill.id}`}
			title={`${priorityLabel(skill.weight)}: ${priorityHint(skill.weight)}`}
			className={cn(
				"rounded-full border px-2 py-0.5 text-xs font-medium leading-none",
				skill.weight === 3
					? "border-transparent bg-primary-container text-on-primary-container"
					: skill.weight === 2
						? "border-transparent bg-container-high text-foreground"
						: "border-transparent bg-container-high text-muted-foreground",
			)}
		>
			{text === "High" ? "High priority" : text}
		</span>
	);
}

/** Plain-English exam priority selector: Not examined / Low / Medium / High + Reset for hand edits. */
export function WeightEditor({ skill }: { skill: Pick<CourseSkillView, "id" | "weight" | "weightBy" | "priority"> }) {
	const edit = useContext(WeightEditContext);
	const meaning = priorityHint(skill.weight);
	return (
		<div className="space-y-2" data-testid={`weight-editor-${skill.id}`}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-sm font-medium text-muted-foreground">Exam priority</span>
				{edit && skill.weightBy === "learner" && (
					<button type="button" className={cn(BTN, "py-0.5 text-xs")} data-testid={`weight-${skill.id}-reset`} onClick={() => edit(skill.id, null)}>
						Reset
					</button>
				)}
			</div>
			{edit ? (
				<div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="group" aria-label="Exam priority">
					{SKILL_WEIGHTS.map((w) => (
						<button
							key={w}
							type="button"
							aria-pressed={skill.weight === w}
							className={cn(
								BTN,
								"m3-target inline-flex h-8 items-center justify-center rounded-full border-border/60 px-2 py-0 text-center text-xs font-medium leading-tight",
								skill.weight === w ? "border-primary/60 bg-primary/15 text-foreground" : "bg-background/50 text-muted-foreground hover:text-foreground",
							)}
							data-testid={`weight-${skill.id}-${w}`}
							onClick={() => edit(skill.id, w as SkillWeightValue)}
						>
							{priorityShort(w)}
						</button>
					))}
				</div>
			) : (
				<span className="text-sm font-medium text-foreground">{priorityLabel(skill.weight)}</span>
			)}
			<p className="font-prose text-xs text-muted-foreground">
				{meaning}
				{skill.priority > skill.weight ? ` · treated as ${priorityLabel(skill.priority)} because later skills build on it` : ""}
			</p>
		</div>
	);
}

/** The evidence behind a skill's exam priority in plain English. */
export function WeightNote({
	skill,
	compact = false,
}: {
	skill: Pick<CourseSkillView, "id" | "weight" | "weightBy" | "weightReason" | "priority">;
	/** When rendered right below WeightEditor, omit the repeated priority label and propagation note. */
	compact?: boolean;
}) {
	const source = skill.weightBy === "learner" ? "Set by you" : skill.weightBy === "model" ? "From course sources" : "Not weighed yet";
	if (compact) {
		return (
			<p className="font-prose text-xs text-muted-foreground" data-testid={`weight-note-${skill.id}`}>
				{source}
				{skill.weightReason ? ` · ${skill.weightReason}` : ""}
			</p>
		);
	}
	return (
		<p className="font-prose text-xs text-muted-foreground" data-testid={`weight-note-${skill.id}`}>
			{priorityLabel(skill.weight)}
			{skill.weightBy === "learner" ? " · set by you" : skill.weightBy === "model" ? " · from course sources" : " · not weighed yet"}
			{skill.priority > skill.weight ? ` · treated as ${priorityLabel(skill.priority)} because later skills build on it` : ""}
			{skill.weightReason ? ` · ${skill.weightReason}` : ""}
		</p>
	);
}

// ─── the section ────────────────────────────────────────────────────────────

const CARD = "min-w-0 space-y-2.5 rounded-xl bg-container-low p-4";
/** A part inside the Next up box ("Learn today", "More to learn"): below the box heading, above its rows. */
const BOX_HEAD = "mb-0.5 text-xs font-medium text-muted-foreground";
/** How many more next-up skills the box lists after today's lessons. */
export const MORE_NEXT_UP = 4;

/** The exam card's big figure: "30 d", "today", "passed". Pure. */
export function examCountdown(daysLeft: number): string {
	if (daysLeft > 0) return `${daysLeft} d`;
	return daysLeft === 0 ? "today" : "passed";
}

/** "27 skills left", "1 skill left". Pure. */
export function skillsLeftLabel(skillsLeft: number): string {
	return skillsLeft === 1 ? "1 skill left" : `${skillsLeft} skills left`;
}

/**
 * The exam readiness score (owner, 2026-11-14, core/exam-plan.ts examReadiness): the percent, one bar with a tick where the
 * foundation and the most tested skills end, and what the score rests on: the past exams behind the weights, what the learner
 * has shown on the skills, and the last old exam they took (owner, 2026-12-27).
 */
export function ReadinessStrip({ readiness, prominent = false, evidence, lastExam }: { readiness: Readiness; prominent?: boolean; evidence?: string; lastExam?: CourseView["lastExam"] }) {
	const percent = Math.round(readiness.score * 100);
	const key = Math.round(readiness.key * 100);
	return (
		<div className={prominent ? "space-y-2.5" : "space-y-1.5"} data-testid="course-exam-readiness">
			<div className="flex items-baseline justify-between gap-2">
				<span className={cn("font-prose text-muted-foreground", prominent ? "text-sm font-medium" : "text-sm")}>Readiness</span>
				<span className={cn("leading-none tabular-nums text-foreground", prominent ? "text-3xl font-semibold" : "text-xl")}>{percent}%</span>
			</div>
			<span
				role="meter"
				aria-label="Exam readiness"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
				className={cn("relative block w-full rounded-full bg-border/50", prominent ? "h-2.5" : "h-2")}
			>
				<span className="block h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: understandingColor(readinessStep(readiness.score, readiness.key)) ?? "var(--lh-understanding-1)" }} />
				<span aria-hidden className={cn("absolute -top-1 block w-px bg-foreground/70", prominent ? "h-[18px]" : "h-4")} style={{ left: `${key}%` }} data-testid="course-exam-readiness-key" />
			</span>
			<div className="flex items-baseline justify-between gap-2 font-prose text-xs text-muted-foreground">
				<span>{readinessBasis(readiness)}</span>
				<span className="tabular-nums">key skills {key}%</span>
			</div>
			{evidence && (
				<p className="font-prose text-xs text-muted-foreground" data-testid="course-exam-evidence" title="A skill counts fully only once you have solved a problem on it without help">
					{evidence}
				</p>
			)}
			{lastExam && (
				<p className="font-prose text-xs text-foreground" data-testid="course-last-exam">
					Last old exam: {lastExam.percent}% · {lastExam.title}
				</p>
			)}
		</div>
	);
}

/** The exam date's PATCH and the Weigh by exams POST, shared by the card and the settings. */
export function useExamActions(courseId: string, onChanged: () => void) {
	const [error, setError] = useState<string | null>(null);
	const [starting, setStarting] = useState(false);

	const patch = async (body: unknown): Promise<boolean> => {
		setError(null);
		try {
			const res = await fetch(`/api/courses/${courseId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (!res.ok) {
				setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `rejected (${res.status})`);
				return false;
			}
			onChanged();
			return true;
		} catch {
			setError("Could not reach the server — try again.");
			return false;
		}
	};
	const weigh = async () => {
		setError(null);
		setStarting(true);
		try {
			const res = await fetch(`/api/courses/${courseId}/weigh`, { method: "POST" });
			if (!res.ok) setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `could not start (${res.status})`);
		} catch {
			setError("Could not reach the server — try again.");
		} finally {
			setStarting(false);
			onChanged();
		}
	};
	return { error, starting, patch, weigh };
}

export interface ExamPlanSectionProps {
	courseId: string;
	plan: CoursePlan;
	/** Skill names by id, for the lessons. */
	names: ReadonlyMap<string, string>;
	weightOf: (skillId: string) => number;
	/** Next up, by exam priority (the course view's nextUp): the box lists the first few not already in today's lessons. */
	nextUp: readonly string[];
	/** Learned skills not yet known: the box offers to practice them together when there are several. */
	learningCount: number;
	examDate?: string;
	/** The exam readiness score, null while the course has not been weighed (core/exam-plan.ts examReadiness). */
	readiness: Readiness | null;
	/** The course has been weighed (a weighing pass ran), not just edited by hand. */
	hasWeights: boolean;
	weightsError?: string;
	weighing: boolean;
	/** Drafting, no curriculum, or a request in flight: the pass cannot start. */
	canWeigh: boolean;
	busy: boolean;
	onStart: (mode: CourseMode, skillId?: string) => void;
	/** Start a placement RETEST (owner, 2026-11-16); the row shows when `plan.retestCount` > 0. */
	onRetest?: () => void;
	onChanged: () => void;
}

/**
 * Next up and the exam, side by side (owner, 2026-11-14). Next up holds the review due, today's lessons (to hold the
 * pace), the next few skills by exam priority and, with several skills still being learned, one row to practice them
 * together, each with its own button so a bulk session starts without opening a row; it is left out when there is
 * nothing to do. The exam card shows the countdown, the skills left and the forecast. With
 * no exam date it holds the date field; with an exam date the field and Clear sit in the course settings. Before the
 * course is weighed the card holds "Weigh by exams"; afterwards it says so in one line and "Weigh again" is a setting.
 */
export function ExamPlanSection(props: ExamPlanSectionProps) {
	const { courseId, plan, names, weightOf, nextUp, learningCount, examDate, readiness, hasWeights, weightsError, weighing, canWeigh, busy, onStart, onRetest, onChanged } = props;
	const { error, starting, patch, weigh } = useExamActions(courseId, onChanged);

	const f = plan.forecast;
	const more = nextUp.filter((id) => !plan.lessons.includes(id)).slice(0, MORE_NEXT_UP);
	const doneLessons = plan.doneLessons ?? [];
	const reviewDone = plan.reviewDue === 0 && plan.reviewDoneToday === true;
	const practiceAll = learningCount > 1;
	const retest = (plan.retestCount ?? 0) > 0 && onRetest !== undefined;
	const boxHasItems = plan.reviewDue > 0 || plan.lessons.length > 0 || doneLessons.length > 0 || reviewDone || more.length > 0 || practiceAll || retest;
	const learnRow = (id: string, testid: string) => (
		<div key={id} className="flex items-center justify-between gap-2 py-1.5 text-sm" data-testid={testid}>
			<span className="min-w-0 flex-1 line-clamp-2 break-words sm:line-clamp-none sm:block sm:truncate">
				{names.get(id) ?? id}
				{weightOf(id) !== 1 && <span className="ml-2 text-xs text-muted-foreground">w{weightOf(id)}</span>}
			</span>
			<button type="button" className={BTN} disabled={busy} onClick={() => onStart("learn", id)}>
				Learn
			</button>
		</div>
	);
	const doneLearnRow = (id: string, testid: string) => (
		<div key={id} className="flex items-center justify-between gap-2 py-1.5 text-sm text-muted-foreground" data-testid={testid}>
			<span className="min-w-0 flex-1 line-clamp-2 break-words line-through sm:line-clamp-none sm:block sm:truncate">
				{names.get(id) ?? id}
				{weightOf(id) !== 1 && <span className="ml-2 text-xs text-muted-foreground">w{weightOf(id)}</span>}
			</span>
			<CheckIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="Done" />
		</div>
	);
	return (
		<section data-testid="course-exam-plan" className={cn("grid gap-3", boxHasItems && "md:grid-cols-[1.25fr_1fr]")}>
			{boxHasItems && (
				<div data-testid="course-next-up" className={CARD}>
					<div className={PAGE_HEAD}>Next up</div>
					<div className="space-y-3">
						{plan.reviewDue > 0 && (
							<div className="flex items-center justify-between gap-2 text-sm" data-testid="course-today-review">
								<span className="flex flex-wrap items-center gap-x-2">
									<span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: "var(--lh-due)" }} />
									<span className="whitespace-nowrap">{plan.reviewBatch < plan.reviewDue ? `Review · ${plan.reviewBatch} of ${plan.reviewDue}` : `Review · ${plan.reviewDue}`}</span>
									{(plan.reviewFading ?? 0) > 0 && <span className="text-muted-foreground" data-testid="course-review-fading">{`· ${plan.reviewFading} fading before the exam`}</span>}
								</span>
								<button type="button" className={cn(BTN, "border-foreground/40 text-foreground")} disabled={busy} onClick={() => onStart("review")}>
									Start
								</button>
							</div>
						)}
						{(plan.lessons.length > 0 || doneLessons.length > 0) && (
							<div data-testid="course-today">
								<div className={BOX_HEAD}>Learn today</div>
								<div className="divide-y divide-border/50">
									{plan.lessons.map((id) => learnRow(id, `course-today-lesson-${id}`))}
									{doneLessons.map((id) => doneLearnRow(id, `course-today-done-${id}`))}
								</div>
							</div>
						)}
						{reviewDone && (
							<div className="flex items-center justify-between gap-2 text-sm text-muted-foreground" data-testid="course-today-review-done">
								<span className="line-through">Review</span>
								<CheckIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="Done" />
							</div>
						)}
						{more.length > 0 && (
							<div data-testid="course-next-more">
								<div className={BOX_HEAD}>More to learn</div>
								<div className="divide-y divide-border/50">{more.map((id) => learnRow(id, `course-next-more-${id}`))}</div>
							</div>
						)}
						{retest && (
							<div className="flex items-center justify-between gap-2 border-t border-border/50 pt-3 text-sm" data-testid="course-next-retest">
								<span>Retest what I know · {plan.retestCount} to check</span>
								<button type="button" className={BTN} disabled={busy} onClick={() => onRetest?.()}>
									Retest
								</button>
							</div>
						)}
						{practiceAll && (
							<div className="flex items-center justify-between gap-2 border-t border-border/50 pt-3 text-sm" data-testid="course-next-practice">
								<span>Practice · {learningCount} learning</span>
								<button type="button" className={BTN} disabled={busy} onClick={() => onStart("practice")}>
									Practice
								</button>
							</div>
						)}
					</div>
				</div>
			)}
			<div className="min-w-0 space-y-3" data-testid="course-exam-column">
				<div className={CARD}>
					<div className={PAGE_HEAD}>Exam</div>
					{examDate ? (
						<div className="flex items-baseline gap-2" data-testid="course-exam-countdown">
							<span className="tabular-nums text-4xl font-semibold leading-none">{examCountdown(plan.daysLeft ?? 0)}</span>
							<span className="text-sm text-muted-foreground">{examDateLabel(examDate)}</span>
						</div>
					) : (
						<input
							type="date"
							aria-label="Exam date"
							data-testid="course-exam-date"
							value=""
							onChange={(e) => void patch({ examDate: e.target.value === "" ? null : e.target.value })}
							className="rounded-md border bg-background px-2 py-1 text-xs outline-none"
						/>
					)}
					{readiness && <ReadinessStrip readiness={readiness} />}
					{(examDate || plan.skillsLeft > 0) && (
						<p className="text-xs text-muted-foreground" data-testid="course-plan-headline">
							{skillsLeftLabel(plan.skillsLeft)}
						</p>
					)}
					{f && (
						<p className={cn("text-xs", f.status === "behind" ? "text-warning" : "text-muted-foreground")} data-testid="course-plan-forecast">
							{forecastLine(f)}
						</p>
					)}
					{(weighing || starting) && (
						<span className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="course-weighing">
							<Loader2Icon className="size-3.5 animate-spin" />
							Reading the exams…
						</span>
					)}
					{hasWeights && !weighing && (
						<p className="text-xs text-muted-foreground" data-testid="course-weights-summary">
							Skills weighed by exam importance.
						</p>
					)}
					{!hasWeights && !weighing && !starting && (
						<p className="text-xs text-muted-foreground" data-testid="course-exam-readiness-prompt">
							Weigh by exams to get a readiness score.
						</p>
					)}
					{!hasWeights && (
						<button type="button" className={BTN} disabled={!canWeigh || weighing || starting || busy} data-testid="course-weigh-button" onClick={() => void weigh()}>
							Weigh by exams
						</button>
					)}
					{weightsError && !weighing && (
						<p className="text-xs text-error" data-testid="course-weights-error">
							Weighing failed: {weightsError}
						</p>
					)}
					{error && <p className="text-xs text-error">{error}</p>}
				</div>
				<LectureNotesRow courseId={courseId} />
			</div>
		</section>
	);
}

/**
 * The exam's settings, inside the closed Course settings: the date with Clear once one is set (before that the exam
 * card holds the field), and "Weigh again" once the course is weighed (before that the exam card holds "Weigh by
 * exams"), with what the weighing found.
 */
export function ExamSettings(props: Pick<ExamPlanSectionProps, "courseId" | "examDate" | "hasWeights" | "weighing" | "canWeigh" | "busy" | "onChanged"> & { weightsSummary?: string; weightsAt?: string }) {
	const { courseId, examDate, hasWeights, weighing, canWeigh, busy, onChanged, weightsSummary, weightsAt } = props;
	const { error, starting, patch, weigh } = useExamActions(courseId, onChanged);
	if (!examDate && !hasWeights) return null;
	return (
		<div className="space-y-1.5" data-testid="course-exam-settings">
			<div className={SECTION_HEAD}>Exam</div>
			<div className="flex flex-wrap items-center gap-2">
				{examDate && (
					<>
						<input
							type="date"
							aria-label="Exam date"
							data-testid="course-exam-date"
							value={examDate}
							onChange={(e) => void patch({ examDate: e.target.value === "" ? null : e.target.value })}
							className="rounded-md border bg-background px-2 py-1 text-xs outline-none"
						/>
						<button type="button" className={BTN} data-testid="course-exam-date-clear" onClick={() => void patch({ examDate: null })}>
							Clear
						</button>
					</>
				)}
				{hasWeights && (
					<button type="button" className={BTN} disabled={!canWeigh || weighing || starting || busy} data-testid="course-weigh-button" onClick={() => void weigh()}>
						Weigh again
					</button>
				)}
			</div>
			{hasWeights && weightsSummary && (
				<p className="truncate text-xs text-muted-foreground" title={weightsSummary} data-testid="course-weights-found">
					Last weighing{weightsAt ? ` (${shortDate(weightsAt)})` : ""}: {weightsSummary}
				</p>
			)}
			{error && <p className="text-xs text-error">{error}</p>}
		</div>
	);
}
