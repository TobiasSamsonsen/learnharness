/**
 * Lightweight read-only start-screen & schedule surface (`GET /`, `/api/today`, `/api/schedule`).
 *
 * Kept strictly free of `@earendil-works/pi-ai`, `src/agent/*`, `undici`, `stores.ts`, and `keys.ts`
 * so SSR on `/` never loads provider catalogs, HTTP clients, or LLM planners.
 * Shared course-evidence cache and read helpers are imported by `src/server/courses.ts`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import type {
	ChatCourseLink,
	ChatRecord,
	ChatSettings,
	ChatSummary,
	CourseRecord,
	CourseView,
	ScheduleCourseWeek,
	ScheduleDay,
	ScheduleDayCourse,
	ScheduleLessonItem,
	Skill,
	TodayCards,
	TodayCourse,
	TodayOverview,
	TodayStudy,
	TodayUpcomingCourse,
	UpcomingDeadline,
} from "../core/contracts.ts";
import type { ModelsSettings } from "../core/settings.ts";
import { calendarEvents, freeSpans, placeStudy, type CalendarEvent, type TimeSpan } from "../core/calendar.ts";
import { pickContinue, type ContinueItem } from "../core/continue.ts";
import { derivePlanStatusesLh } from "../core/contracts/plan.ts";
import { finishSummaryOf, sessionFinishOf } from "../core/course-session.ts";
import { DEFAULT_DIFFICULTY, difficultyInfo, resolveDifficulty, type Difficulty } from "../core/difficulty.ts";
import { paperMinutes, scoreOf, takenTasks, type ExamPaper, type PaperAttempt } from "../core/exam-paper.ts";
import {
	daysUntil,
	examInstant,
	examReadiness,
	forecast,
	lessonsPerDay,
	lessonsToday,
	localMidnight,
	orderNextUp,
	priorities,
	sanitizeWeights,
	weightOf,
	type CoursePlan,
} from "../core/exam-plan.ts";
import { autoOrderMode, examModeOf, resolveLearningOrder, sanitizeLearningPath } from "../core/learning-path.ts";
import {
	courseProgressPercent,
	effectiveCredit,
	evidenceBySkill,
	foldSkills,
	inCourseEvidence,
	needsFadingReview,
	needsReview,
	partitionSkills,
	retestSkills,
	REVIEW_SESSION_SIZE,
	reviewAt,
	skillEventsOf,
	understandingOf,
	type SkillEvent,
	type SkillEvidence,
	type SkillPartition,
	type SkillState,
} from "../core/mastery.ts";
import { concludedProblemsOf, skippedLessonPartsOf, type ConcludedProblem } from "../core/missed-problems.ts";
import { DEFAULT_LESSON_MINUTES, lessonMinutesIn, NO_LIMIT, shorterLength } from "../core/lesson-length.ts";
import {
	dailyLessonPace,
	examProjectionQueue,
	formatLocalDate,
	localDayIndexInWeek,
	localWeekDays,
	projectFutureLessons,
	type LocalWeekWindow,
} from "../core/schedule.ts";
import { sessionProgress } from "../core/session-progress.ts";
import { mergeSkillLines } from "../core/skills.ts";
import {
	addDays,
	catchUp,
	clockMinutes,
	daysBetween,
	finalDay,
	fitNow,
	hasStudyDays,
	lessonsForDeadlines,
	planStudy,
	sanitizeDeadlines,
	wishedMinutes,
	type CourseDeadline,
	type NowBlock,
	type PlanCourse,
	type StudyPlanResult,
	type StudyPlanView,
	type StudySettings,
} from "../core/study-plan.ts";
import {
	activeMinutesByDay,
	firstAnswerMinutes,
	learnerTimes,
	lessonTakes,
	measureLesson,
	problemMinutes,
	timedLessons,
	type LearnerTimes,
	type SessionTime,
} from "../core/study-time.ts";
import { chatStore, scanChats, scanChatsAsync, type ChatFileStat, type ChatScanResult } from "../store/chats.ts";
import { courseStore } from "../store/courses.ts";
import { paperStore } from "../store/papers.ts";
import { cardCountsOf } from "./card-courses.ts";
import { settingsStore } from "../store/settings.ts";
import { skillStore } from "../store/skills.ts";
import { readCalendars, readCalendarText, readStudySettings } from "../store/study.ts";

/** First-paint picker display seed only. Pure settings projection — does not import
 *  `pi-ai` or resolve a connection catalog during SSR; the client reads `/api/models`
 *  and populates supported thinking levels when needed. */
export function firstComposerModel(models: ModelsSettings | undefined, session?: ChatSettings) {
	const model = session?.model ?? models?.strong?.model;
	const thinkingLevel = session?.thinkingLevel ?? models?.strong?.thinkingLevel;
	return { model, thinkingLevel };
}

// ─── read-only paper & calendar helpers (no stores.ts / safe-fetch / undici) ──

const yearOf = (title: string): number => Math.max(0, ...(title.match(/(?:19|20)\d\d/g) ?? []).map(Number));
const newestFirst = (a: ExamPaper, b: ExamPaper) => Number(Boolean(a.made)) - Number(Boolean(b.made)) || yearOf(b.title) - yearOf(a.title) || b.addedAt.localeCompare(a.addedAt);

function papersLeftOf(courseId: string, today: string): { left: Array<{ id: string; title: string; minutes: number }>; today: boolean } {
	const papers = paperStore.papers(courseId).filter((p) => p.kind === "exam" && p.status === "ready" && p.tasks.length > 0);
	if (papers.length === 0) return { left: [], today: false };
	const attempts = paperStore.attempts(courseId);
	return {
		left: papers.filter((p) => takenTasks(attempts.filter((a) => a.paperId === p.id)).size < p.tasks.length).sort(newestFirst).map((p) => ({ id: p.id, title: p.title, minutes: paperMinutes(p) })),
		today: attempts.some((a) => a.submittedAt !== undefined && formatLocalDate(new Date(a.submittedAt)) === today && papers.some((p) => p.id === a.paperId)),
	};
}

/** The newest old exam taken whole and graded: its result stands beside the readiness score. A part of one, and a sheet, say too little. */
export function lastExamOf(courseId: string): CourseView["lastExam"] {
	const papers = new Map(paperStore.papers(courseId).filter((p) => p.kind === "exam").map((p) => [p.id, p]));
	const at = (a: PaperAttempt) => a.submittedAt ?? a.updatedAt;
	const whole = paperStore.attempts(courseId).filter((a) => a.status === "graded" && a.taskIds.length > 0 && a.taskIds.length === papers.get(a.paperId)?.tasks.length);
	const last = whole.sort((a, b) => at(b).localeCompare(at(a)))[0];
	const score = last && scoreOf(last);
	return last && score ? { title: papers.get(last.paperId)!.title, percent: score.percent, at: at(last) } : undefined;
}

interface StudyDayRoom {
	date: string;
	weekday: number;
	wished: number;
	minutes: number;
	free: TimeSpan[];
	events: CalendarEvent[];
}

const eventCache = new Map<string, { at: number; from: number; to: number; events: CalendarEvent[] }>();

function eventsBetween(from: number, to: number): CalendarEvent[] {
	return readCalendars().filter((c) => !c.off).flatMap((c) => {
		const { text, at } = readCalendarText(c.id);
		const hit = eventCache.get(c.id);
		if (hit && hit.at === at && hit.from <= from && hit.to >= to) return hit.events.filter((e) => e.end > from && e.start < to);
		let events: CalendarEvent[] = [];
		try {
			events = text ? calendarEvents(text, from, to) : [];
		} catch {
			// a calendar this reader cannot read takes no time; the others still count
		}
		eventCache.set(c.id, { at, from, to, events });
		return events;
	}).sort((a, b) => a.start - b.start || a.end - b.end);
}

const dayAt = (date: string, minutes: number): number => {
	const [y, m, d] = date.split("-").map(Number) as [number, number, number];
	return new Date(y, m - 1, d, 0, minutes).getTime();
};

function studyRoom(settings: StudySettings, start: string, count: number, now: number, doneToday: number): StudyDayRoom[] {
	const today = formatLocalDate(new Date(now));
	const events = eventsBetween(dayAt(start, 0), dayAt(addDays(start, count), 0));
	return Array.from({ length: count }, (_, i) => {
		const date = addDays(start, i);
		const [y, m, d] = date.split("-").map(Number) as [number, number, number];
		const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
		const wished = wishedMinutes(settings, date, weekday);
		const day = { start: dayAt(date, 0), end: dayAt(addDays(date, 1), 0) };
		const own = events.filter((e) => e.end > day.start && e.start < day.end);
		const window = { start: Math.max(dayAt(date, clockMinutes(settings.from)), date === today ? now : 0), end: dayAt(date, clockMinutes(settings.to)) };
		const free = window.end > window.start ? freeSpans(window, own) : [];
		const open = free.reduce((n, s) => n + s.end - s.start, 0) / 60_000;
		const wanted = Math.max(0, wished - (date === today ? doneToday : 0));
		return { date, weekday, wished, minutes: Math.floor(Math.min(wanted, open)), free, events: own };
	});
}

const studyTimes = (room: StudyDayRoom, minutes = room.minutes): TimeSpan[] => (minutes >= 5 ? placeStudy(room.free, minutes) : []);

// ─── course evidence cache & shared read context ──────────────────────────────

/** A skill's lesson note: the summary its newest finished lesson gave (core/course-session.ts finishSummaryOf). */
export interface LessonNote {
	summary: string;
	at: number;
	chatId: string;
}

/** Derived course evidence for one chat file (never holds the ChatRecord or its messages). */
export interface ChatCourseEvidence {
	readonly link: ChatCourseLink;
	readonly events: readonly SkillEvent[];
	readonly note: LessonNote | null;
	readonly problems: readonly ConcludedProblem[];
	/** How long the learner was at it (core/study-time.ts). */
	readonly time: SessionTime;
	readonly at: string;
}

interface EvidenceCacheEntry {
	readonly mtimeMs: number;
	readonly size: number;
	readonly ino: number;
	readonly evidence: ChatCourseEvidence | null;
}

interface EvidenceCacheState {
	entries: Map<string, EvidenceCacheEntry>;
	floor: number;
	ceiling: number;
	maxEntries: number;
}

/** Bump whenever `extractChatCourseEvidence` or `ChatCourseEvidence` changes so dev hot reloads never serve stale cached extractions. */
export const COURSE_EVIDENCE_CACHE_VERSION = 3;
export const COURSE_EVIDENCE_CACHE_KEY = Symbol.for(`lh.courseEvidenceCache.v${COURSE_EVIDENCE_CACHE_VERSION}`);
/** Minimum LRU capacity even for small data directories. */
export const COURSE_EVIDENCE_CACHE_FLOOR = 1_000;
/** Hard memory-minded ceiling (~2–5 KB/entry -> ~40–100 MB worst-case). */
export const COURSE_EVIDENCE_CACHE_CEILING = 20_000;
const EVIDENCE_CACHE_HEADROOM = 1.25;

function computeEvidenceCacheLimit(scannedCourseChats: number, floor: number, ceiling: number): number {
	const target = Math.max(floor, Math.ceil(scannedCourseChats * EVIDENCE_CACHE_HEADROOM));
	return Math.min(ceiling, Math.max(1, target));
}

function evictOverflow(state: EvidenceCacheState): void {
	while (state.entries.size > state.maxEntries) {
		const oldest = state.entries.keys().next().value;
		if (oldest === undefined) break;
		state.entries.delete(oldest);
	}
}

/** Process-shared bounded LRU cache across Next.js route bundles (same pattern as draftRuns/weighRuns). */
function evidenceCacheState(): EvidenceCacheState {
	const g = globalThis as Record<symbol, EvidenceCacheState | undefined>;
	g[COURSE_EVIDENCE_CACHE_KEY] ??= {
		entries: new Map(),
		floor: COURSE_EVIDENCE_CACHE_FLOOR,
		ceiling: COURSE_EVIDENCE_CACHE_CEILING,
		maxEntries: COURSE_EVIDENCE_CACHE_FLOOR,
	};
	return g[COURSE_EVIDENCE_CACHE_KEY];
}

/** Test/diagnostic seam: clear the per-chat course evidence cache. */
export function clearCourseEvidenceCache(): void {
	evidenceCacheState().entries.clear();
}

/** Test/diagnostic seam: current number of cached chat evidence entries. */
export function courseEvidenceCacheSize(): number {
	return evidenceCacheState().entries.size;
}

/** Test/diagnostic seam: active effective cache entry limit. */
export function courseEvidenceCacheLimit(): number {
	return evidenceCacheState().maxEntries;
}

/** Test/diagnostic seam: configure floor and ceiling bounds (restoring defaults when omitted). */
export function setCourseEvidenceCacheBounds(bounds?: { floor?: number; ceiling?: number }): void {
	const state = evidenceCacheState();
	const ceiling = Math.max(1, Math.floor(bounds?.ceiling ?? COURSE_EVIDENCE_CACHE_CEILING));
	const floor = Math.min(ceiling, Math.max(1, Math.floor(bounds?.floor ?? COURSE_EVIDENCE_CACHE_FLOOR)));
	state.ceiling = ceiling;
	state.floor = floor;
	state.maxEntries = Math.min(ceiling, Math.max(floor, state.maxEntries));
	evictOverflow(state);
}

/** Test/diagnostic seam: pin the hard ceiling (or restore default floor/ceiling when omitted). */
export function setCourseEvidenceCacheLimit(maxEntries?: number): void {
	const state = evidenceCacheState();
	if (maxEntries === undefined) {
		state.floor = COURSE_EVIDENCE_CACHE_FLOOR;
		state.ceiling = COURSE_EVIDENCE_CACHE_CEILING;
		state.maxEntries = COURSE_EVIDENCE_CACHE_FLOOR;
		evictOverflow(state);
		return;
	}
	const cap = Math.max(1, Math.floor(maxEntries));
	state.ceiling = cap;
	state.floor = Math.min(state.floor, cap);
	state.maxEntries = Math.min(state.maxEntries, cap);
	evictOverflow(state);
}

function chatEvidenceFile(id: string): string | null {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
	return path.join(/* turbopackIgnore: true */ PATHS.chats, `${id}.json`);
}

function extractChatCourseEvidence(chat: ChatRecord | null): ChatCourseEvidence | null {
	const link = chat?.course;
	if (!chat || !link) return null;
	const events = skillEventsOf(chat.messages, link);
	// a learn session's skipped lesson parts are misses too (core/missed-problems.ts), cached with the rest of the chat
	const problems =
		link.mode === "practice" || link.mode === "review" || link.mode === "check"
			? concludedProblemsOf(chat.messages, chat.id)
			: link.mode === "learn"
				? skippedLessonPartsOf(chat.messages, chat.tree, chat.id, link.skillIds)
				: [];
	const rawNote = link.mode === "learn" ? finishSummaryOf(chat.messages) : null;
	const note = rawNote ? { summary: rawNote.summary, at: rawNote.at, chatId: chat.id } : null;
	const promised = difficultyInfo(resolveDifficulty(chat.settings)).minutes;
	const finish = link.mode === "learn" ? sessionFinishOf(chat.messages) : null;
	// a lesson from before lengths had none, whatever its pace was
	const planned = chat.settings?.lessonMinutes;
	const time: SessionTime = {
		days: activeMinutesByDay(chat.messages, link.paper?.time),
		problemRatios: link.mode === "learn" || link.mode === "placement" || link.paper ? [] : firstAnswerMinutes(chat.messages).map((m) => m / promised),
		...(finish ? { lesson: { ...measureLesson(chat.messages.filter((m) => m.timestamp <= finish.at)), ...(planned ? { planned } : {}) } } : {}),
	};
	return { link, events, note, problems, time, at: chat.createdAt };
}

/**
 * Read one chat's derived course evidence, reusing the cached extraction while the file's mtime, size, and inode match.
 * When `premeasured` and/or `freshRecord` come from `scanChats()`, avoids redundant `statSync` and second `readFileSync`+`JSON.parse`.
 * Accepted limit: a same-size rewrite within one mtime tick can serve stale data, since the stat key cannot see it.
 */
export function chatCourseEvidence(id: string, premeasured?: ChatFileStat, freshRecord?: ChatRecord): ChatCourseEvidence | null {
	const file = chatEvidenceFile(id);
	if (!file) return null;
	const state = evidenceCacheState();
	let st: ChatFileStat;
	if (premeasured) {
		st = premeasured;
	} else {
		try {
			const raw = fs.statSync(/* turbopackIgnore: true */ file);
			st = { mtimeMs: raw.mtimeMs, size: raw.size, ino: raw.ino };
		} catch {
			state.entries.delete(file);
			// Fallback for non-filesystem chat stores in tests without caching.
			return extractChatCourseEvidence(freshRecord ?? chatStore.getChat(id));
		}
	}
	const hit = state.entries.get(file);
	if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) {
		state.entries.delete(file);
		state.entries.set(file, hit);
		return hit.evidence;
	}
	const evidence = extractChatCourseEvidence(freshRecord ?? chatStore.getChat(id));
	state.entries.delete(file);
	state.entries.set(file, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, evidence });
	evictOverflow(state);
	return evidence;
}

function collectCourseEvidence(scan: ChatScanResult): {
	chats: ChatSummary[];
	byCourse: Map<string, SkillEvent[]>;
	notes: Map<string, LessonNote>;
	problems: Map<string, ConcludedProblem[]>;
	sessions: Array<{ link: ChatCourseLink; time: SessionTime; at: string }>;
} {
	const sessions: Array<{ link: ChatCourseLink; time: SessionTime; at: string }> = [];
	const byCourse = new Map<string, SkillEvent[]>();
	const problems = new Map<string, ConcludedProblem[]>();
	const notes = new Map<string, LessonNote>();
	const presentFiles = new Set<string>();
	const courseChats = scan.summaries.filter((summary) => Boolean(summary.course));
	const state = evidenceCacheState();
	// Size the LRU cap from the number of course chats in this scan (bounded by [floor, ceiling])
	// so scanning more chats than the floor never thrashes the cache.
	state.maxEntries = computeEvidenceCacheLimit(courseChats.length, state.floor, state.ceiling);
	for (const summary of courseChats) {
		const file = chatEvidenceFile(summary.id);
		if (file) presentFiles.add(file);
		const ev = chatCourseEvidence(summary.id, scan.stats.get(summary.id), scan.freshCourseRecords.get(summary.id));
		if (!ev) continue;
		const { link, events, note, problems: chatProblems } = ev;
		sessions.push({ link, time: ev.time, at: ev.at });
		byCourse.set(link.courseId, [...(byCourse.get(link.courseId) ?? []), ...events]);
		// a concluding session opens its course's problem list even when it holds none yet
		if (link.mode === "practice" || link.mode === "review" || link.mode === "check" || chatProblems.length > 0) {
			problems.set(link.courseId, [...(problems.get(link.courseId) ?? []), ...chatProblems]);
		}
		if (link.mode !== "learn" || !note) continue;
		for (const skillId of link.skillIds) {
			const held = notes.get(skillId);
			if (!held || held.at < note.at) notes.set(skillId, { ...note });
		}
	}
	const chatsPrefix = PATHS.chats.endsWith(path.sep) ? PATHS.chats : `${PATHS.chats}${path.sep}`;
	for (const key of [...state.entries.keys()]) {
		if (key.startsWith(chatsPrefix) && !presentFiles.has(key)) {
			// Pruning deleted/non-course files keeps memory tight.
			state.entries.delete(key);
		}
	}
	evictOverflow(state);
	sessions.sort((a, b) => a.at.localeCompare(b.at));
	return { chats: scan.summaries, byCourse, notes, problems, sessions };
}

/** Every skill in the graph (merged; dead proposition links dropped when `nodeIds` is supplied). */
export function allSkills(nodeIds?: ReadonlySet<string>): Map<string, Skill> {
	return new Map(mergeSkillLines(skillStore.readSkillLines(), nodeIds).map((s) => [s.id, s]));
}

export interface CourseContext {
	/** Chat summaries captured in the single scan for this read (reused by continueOf / listCourseSummaries without re-scanning). */
	chats: ChatSummary[];
	skills: Map<string, Skill>;
	/** A skill's memory state is global: evidence from every course counts. */
	skillStates: Map<string, SkillState>;
	/** The best evidence behind each skill, from every course (core/mastery.ts evidenceBySkill). */
	evidence: Map<string, SkillEvidence>;
	byCourse: Map<string, SkillEvent[]>;
	sessions: ReadonlyArray<{ link: ChatCourseLink; time: SessionTime }>;
	/** How long this learner's problems and lessons take, and the minutes they studied per day. */
	times: LearnerTimes;
	/** Each skill's newest lesson note. */
	notes: Map<string, LessonNote>;
	/** Per course: its concluded practice, review and check problems (core/missed-problems.ts). */
	problems: Map<string, ConcludedProblem[]>;
	/** Skill ids not learned before local midnight that received a Learn `finished` event today, in finish order. */
	newlyFinishedToday: string[];
	/** Reviews today (`dayStart <= at <= now`) on already-learned skills (`prev !== undefined`). */
	todayReviews: Array<{ skillId: string; prev: SkillState; at: number }>;
	/** Current Mon–Sun local calendar week window. */
	weekDays: LocalWeekWindow;
	/** Per Mon–Sun day (0..6): skill ids not learned before that calendar day that received a Learn `finished` event that day, in finish order. */
	weekFinishedByDay: string[][];
	/** Per Mon–Sun day (0..6): distinct already-learned skill ids reviewed on that day. */
	weekReviewedByDay: Array<Set<string>>;
	now: number;
}

export function buildCourseContext(scan: ChatScanResult, nodeIds?: ReadonlySet<string>): CourseContext {
	const skills = allSkills(nodeIds);
	const { chats, byCourse, notes, problems, sessions } = collectCourseEvidence(scan);
	const now = Date.now();
	const dayStart = localMidnight(now);
	const weekDays = localWeekDays(now);
	const weekStart = weekDays.days[0]!.startMs;
	const learnedBeforeToday = new Set<string>();
	const seenFinishedToday = new Set<string>();
	const newlyFinishedToday: string[] = [];
	const todayReviews: Array<{ skillId: string; prev: SkillState; at: number }> = [];
	const firstEventAt = new Map<string, number>();
	const weekFinishedByDay: string[][] = Array.from({ length: 7 }, () => []);
	const weekFinishedSeen: Array<Set<string>> = Array.from({ length: 7 }, () => new Set<string>());
	const weekReviewedByDay: Array<Set<string>> = Array.from({ length: 7 }, () => new Set<string>());
	const skillStates = foldSkills(
		[...byCourse.values()].flat(),
		(id) => skills.get(id)?.requires ?? [],
		({ skillId, prev, at, event }) => {
			if (!firstEventAt.has(skillId)) firstEventAt.set(skillId, at);
			if (at < dayStart) {
				learnedBeforeToday.add(skillId);
			} else if (at <= now) {
				if (prev !== undefined) todayReviews.push({ skillId, prev, at });
				if (event.outcome === "finished" && event.skillId === skillId && !learnedBeforeToday.has(skillId) && !seenFinishedToday.has(skillId)) {
					seenFinishedToday.add(skillId);
					newlyFinishedToday.push(skillId);
				}
			}
			if (at >= weekStart && at <= now) {
				const dIdx = localDayIndexInWeek(at, weekDays.days);
				if (dIdx >= 0) {
					if (prev !== undefined) weekReviewedByDay[dIdx]!.add(skillId);
					const dayStartMs = weekDays.days[dIdx]!.startMs;
					const earliest = firstEventAt.get(skillId) ?? at;
					if (
						event.outcome === "finished" &&
						event.skillId === skillId &&
						earliest >= dayStartMs &&
						!weekFinishedSeen[dIdx]!.has(skillId)
					) {
						weekFinishedSeen[dIdx]!.add(skillId);
						weekFinishedByDay[dIdx]!.push(skillId);
					}
				}
			}
		},
	);
	return { chats, skills, skillStates, evidence: evidenceBySkill([...byCourse.values()].flat()), byCourse, notes, problems, sessions, times: learnerTimes(sessions.map((s) => s.time)), newlyFinishedToday, todayReviews, weekDays, weekFinishedByDay, weekReviewedByDay, now };
}

export function partitionOf(course: CourseRecord, ctx: CourseContext): SkillPartition {
	const inCourse = inCourseEvidence(ctx.byCourse.get(course.id) ?? [], (id) => ctx.skills.get(id)?.requires ?? []);
	return partitionSkills(course.skills, ctx.skills, ctx.skillStates, ctx.now, inCourse, examInstant(course.examDate, ctx.now));
}

/** Courses whose path planner (agent/subagents/path-planner.ts) is running. */
const PATH_RUNS_KEY = Symbol.for("lh.coursePathRuns");
export function pathRuns(): Map<string, AbortController> {
	const g = globalThis as Record<symbol, Map<string, AbortController> | undefined>;
	g[PATH_RUNS_KEY] ??= new Map();
	return g[PATH_RUNS_KEY];
}
const pathPlanning = { has: (courseId: string) => pathRuns().has(courseId) };

/** How many path planner passes are running (the idle check reads this). */
export function coursePathPlanCount(): number {
	return pathRuns().size;
}

/** The exam plan of a course (core/exam-plan.ts): priorities, the ordered Next up, the countdown, the forecast and today's
 *  lessons. `ids` are the course's skills in topological order. */
export function examPlanOf(
	course: CourseRecord,
	p: SkillPartition,
	ctx: CourseContext,
): { plan: CoursePlan; nextUp: string[]; notExamined: string[]; priority: Map<string, number>; order: CourseView["order"]; trackBySkill: Map<string, string> } {
	const weights = sanitizeWeights(course.skillWeights);
	const priority = priorities(p.order, (id) => ctx.skills.get(id)?.requires ?? [], weights);
	const requiresOf = (id: string) => ctx.skills.get(id)?.requires ?? [];
	const events = ctx.byCourse.get(course.id) ?? [];
	const daysLeft = course.examDate ? daysUntil(course.examDate, ctx.now) : undefined;
	// the learning order (2026-12-21, core/learning-path.ts): My path or Exam priority
	const examAtForCredit = examInstant(course.examDate, ctx.now) ?? ctx.now;
	const readiness = examReadiness(
		p.order.map((id) => ({ priority: priority.get(id) ?? 1, credit: effectiveCredit(p.states.get(id)?.state ?? null, examAtForCredit, ctx.evidence.get(id)) })),
		course.pastExams,
	);
	const learningPath = sanitizeLearningPath(course.learningPath, p.order, course.updatedAt) ?? { pinned: [], updatedAt: course.updatedAt };
	const { mode, auto } = autoOrderMode(learningPath, daysLeft, readiness?.score);
	const lastLessonBySkill = new Map<string, number>();
	for (const e of events) if (e.outcome === "finished" && e.at > (lastLessonBySkill.get(e.skillId) ?? -Infinity)) lastLessonBySkill.set(e.skillId, e.at);
	const lastReviewBySkill = new Map<string, number>();
	for (const id of p.order) {
		const state = p.states.get(id)?.state;
		if (state) lastReviewBySkill.set(id, state.lastReview);
	}
	const resolved = resolveLearningOrder({
		allIds: p.order,
		learned: new Set(p.order.filter((id) => p.states.get(id)?.learned)),
		lastLessonBySkill,
		lastReviewBySkill,
		requiresOf,
		priority,
		path: learningPath,
		mode,
		examOrder: orderNextUp(p.nextUp, priority, requiresOf, p.order),
	});
	const { nextUp, notExamined } = resolved;
	const order: CourseView["order"] = {
		path: learningPath,
		mode,
		...(auto ? { auto } : {}),
		...(resolved.activeTrack ? { activeTrack: resolved.activeTrack } : {}),
		...(pathPlanning.has(course.id) ? { planning: true } : {}),
	};
	// every examined skill not learned yet (My path may list skills with unlearned prerequisites, or pinned weight-0 ones)
	const skillsLeft = p.order.filter((id) => !p.states.get(id)?.learned && (priority.get(id) ?? 1) > 0).length;
	const finishes = events.filter((e) => e.outcome === "finished").map((e) => e.at);
	const firstActivity = events.length > 0 ? Math.min(...events.map((e) => e.at)) : undefined;
	const f = daysLeft === undefined ? undefined : forecast({ skillsLeft, daysLeft, pacePerDay: lessonsPerDay(finishes, ctx.now, firstActivity), learningCount: p.learning.length, reviewDue: p.review.length });
	const inCourse = new Set(p.order);
	const doneLessons = ctx.newlyFinishedToday.filter((id) => inCourse.has(id) && (priority.get(id) ?? 1) > 0);
	const startSkillsLeft = skillsLeft + doneLessons.length;
	const startNeededPerDay = daysLeft === undefined ? null : forecast({ skillsLeft: startSkillsLeft, daysLeft, pacePerDay: 0 }).neededPerDay;
	const quota = lessonsToday(startNeededPerDay, nextUp.length, doneLessons.length, daysLeft);
	// the last week before the exam (core/study-plan.ts): new lessons fade out, mixed problems and old papers take over
	const today = ctx.weekDays.todayDate;
	const examined = p.order.filter((id) => (priority.get(id) ?? 1) > 0).length;
	const canPractice = p.order.some((id) => p.states.get(id)?.learned);
	const papers = papersLeftOf(course.id, today);
	const last = canPractice || papers.left.length > 0 || papers.today ? finalDay(daysLeft, examined > 0 ? 1 - startSkillsLeft / examined : 1, papers.left.length, papers.today) : null;
	const lessons = !last ? nextUp.slice(0, quota)
		: last.lessons === "none" ? []
		: (last.lessons === "important" ? nextUp.filter((id) => (priority.get(id) ?? 1) >= 2) : nextUp).slice(0, Math.min(quota, Math.max(0, last.maxLessons - doneLessons.length)));
	const mixedToday = ctx.sessions.some((s) => s.link.courseId === course.id && s.link.mixed === true && (s.time.days[today] ?? 0) >= 5);
	const final: CoursePlan["final"] = last && (last.kind === "paper" || canPractice)
		? { kind: last.kind, ...(last.kind !== "paper" && (mixedToday || papers.today) ? { done: true as const } : {}), ...(last.kind === "paper" ? { paper: papers.left[0]! } : {}) }
		: undefined;
	const examAt = examInstant(course.examDate, ctx.now);
	const reviewDoneToday =
		p.review.length === 0 &&
		ctx.todayReviews.some((r) => inCourse.has(r.skillId) && (needsReview(r.prev, r.at) || (examAt !== undefined && needsFadingReview(r.prev, r.at, examAt))));
	const plan: CoursePlan = {
		...(course.examDate ? { examDate: course.examDate } : {}),
		...(daysLeft !== undefined ? { daysLeft } : {}),
		skillsLeft,
		...(f ? { forecast: f } : {}),
		reviewDue: p.review.length,
		reviewFading: p.fading.length,
		retestCount: p.order.some((id) => p.states.get(id)?.learned) ? retestSkills(p).length : 0,
		reviewBatch: Math.min(p.review.length, REVIEW_SESSION_SIZE),
		lessons,
		...(final ? { final } : {}),
		...(doneLessons.length > 0 ? { doneLessons } : {}),
		...(reviewDoneToday ? { reviewDoneToday: true } : {}),
	};
	return { plan, nextUp, notExamined, priority, order, trackBySkill: resolved.trackBySkill };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function dueThisWeekCount(p: SkillPartition, now: number): number {
	let count = 0;
	for (const id of p.order) {
		const s = p.states.get(id);
		if (!s?.learned || !s.state) continue;
		const ra = reviewAt(s.state);
		if (s.needsReview || ra <= now) continue;
		if (ra - now <= WEEK_MS) count++;
	}
	return count;
}

export function progressOfPartition(p: SkillPartition): number {
	return courseProgressPercent(p.order.map((id) => {
		const state = p.states.get(id)?.state;
		return state ? understandingOf(state) : 0;
	}));
}

/** The big card of the start screen (core/continue.ts), with how far the chosen session got: the one record read in full. */
function continueOf(today: readonly TodayCourse[], active: readonly CourseRecord[], chats: readonly ChatSummary[]): ContinueItem | null {
	const item = pickContinue({ chats, today, courseTitles: new Map(active.map((c) => [c.id, c.title])), now: Date.now() });
	if (item?.kind !== "session") return item;
	const chat = chatStore.getChat(item.chatId);
	if (!chat?.course) return item;
	const tree = chat.tree ?? null;
	const progress = sessionProgress(chat.course.mode, {
		messages: chat.messages,
		skillCount: chat.course.skillIds.length,
		tree,
		statuses: tree ? derivePlanStatusesLh(tree, chat.messages) : null,
		finished: false,
	});
	// something is still waiting in it: a full bar would say it is done
	return progress > 0 && progress < 1 ? { ...item, progress } : item;
}

// ─── the study plan across courses (docs/student-tools.md 2 to 4) ───────────

export interface Gathered {
	course: CourseRecord;
	p: SkillPartition;
	exam: ReturnType<typeof examPlanOf>;
	/** The exam is over: the course asks for nothing more on its own. */
	over: boolean;
	/** Every lesson left, in the order to take them. */
	queue: string[];
}

export function gather(course: CourseRecord, ctx: CourseContext): Gathered {
	const p = partitionOf(course, ctx);
	const exam = examPlanOf(course, p, ctx);
	const queue = examProjectionQueue({
		allIds: p.order,
		learned: new Set(p.order.filter((id) => p.states.get(id)?.learned)),
		nextUp: exam.nextUp,
		priority: exam.priority as ReadonlyMap<string, 0 | 1 | 2 | 3>,
		requiresOf: (id) => ctx.skills.get(id)?.requires ?? [],
		mode: exam.order.mode,
	});
	return { course, p, exam, queue, over: exam.plan.daysLeft !== undefined && exam.plan.daysLeft < 0 };
}

export const activeCourses = (): CourseRecord[] => courseStore.listCourses().filter((c) => !c.archived && c.status === "active" && c.skills.length > 0);
export const defaultDifficulty = (): Difficulty => settingsStore.readSettings()?.general?.difficulty ?? DEFAULT_DIFFICULTY;
/** The length new lessons start with, and a course's own. */
export const defaultLessonMinutes = (): number => lessonMinutesIn(settingsStore.readSettings()?.general) ?? DEFAULT_LESSON_MINUTES;
export const lessonMinutesOf = (course: CourseRecord): number => lessonMinutesIn(course) ?? defaultLessonMinutes();
/** The minutes one reviewed skill takes: a larger problem covers several. */
export const reviewMinutesOf = (ctx: CourseContext, difficulty = defaultDifficulty()): number => problemMinutes(difficulty, ctx.times.factor) / difficultyInfo(difficulty).maxSkills;
export const deadlinesOf = (course: CourseRecord): CourseDeadline[] => sanitizeDeadlines(course.deadlines, course.skills);

function planInputOf(g: Gathered, ctx: CourseContext): PlanCourse {
	const { course, p, exam, queue } = g;
	const today = ctx.weekDays.todayDate;
	const weights = sanitizeWeights(course.skillWeights);
	const minutes = lessonTakes(lessonMinutesOf(course), ctx.times);
	const reviews: Record<string, number> = { [today]: p.review.length };
	const due = new Set(p.review);
	for (const id of p.order) {
		const s = p.states.get(id);
		if (due.has(id) || !s?.learned || !s.state) continue;
		const date = formatLocalDate(new Date(reviewAt(s.state)));
		if (date > today) reviews[date] = (reviews[date] ?? 0) + 1;
	}
	const examined = p.order.filter((id) => (exam.priority.get(id) ?? 1) > 0);
	const papers = papersLeftOf(course.id, today);
	return {
		courseId: course.id,
		title: course.title,
		...(course.examDate ? { examDate: course.examDate } : {}),
		lessons: lessonsForDeadlines(queue, deadlinesOf(course), today, (id) => ctx.skills.get(id)?.requires ?? []).map((l) => ({
			skillId: l.id, name: ctx.skills.get(l.id)?.name ?? l.id, minutes, weight: exam.priority.get(l.id) ?? weightOf(weights, l.id), ...(l.due ? { due: l.due } : {}),
		})),
		reviews,
		reviewMinutes: reviewMinutesOf(ctx),
		learnedShare: examined.length > 0 ? examined.filter((id) => p.states.get(id)?.learned).length / examined.length : 1,
		deadlines: deadlinesOf(course),
		papers: papers.left,
		paperToday: papers.today,
		canPractice: p.order.some((id) => p.states.get(id)?.learned),
	};
}

/** The plan reaches this far at most, and at least two weeks. */
const PLAN_MAX_DAYS = 180;

interface StudyState { settings: StudySettings; rooms: StudyDayRoom[]; inputs: PlanCourse[]; plan: StudyPlanResult }

/** The study plan from today to the last date of any course; null when the learner has set no study days. */
function studyOf(gathered: readonly Gathered[], ctx: CourseContext): StudyState | null {
	const settings = readStudySettings();
	if (!hasStudyDays(settings)) return null;
	// Only import study.ts (safe-fetch / undici) when a linked remote calendar actually exists.
	if (readCalendars().some((c) => Boolean(c.url))) {
		void import("./study.ts").then(({ refreshCalendars }) => refreshCalendars()).catch(() => {});
	}
	const today = ctx.weekDays.todayDate;
	const open = gathered.filter((g) => !g.over);
	const last = open.flatMap((g) => [g.course.examDate, ...deadlinesOf(g.course).map((d) => d.date)]).filter((d): d is string => d !== undefined).sort().at(-1);
	const count = Math.min(PLAN_MAX_DAYS, Math.max(14, last ? daysBetween(today, last) + 1 : 0));
	const rooms = studyRoom(settings, today, count, ctx.now, ctx.times.days[today] ?? 0);
	const inputs = open.map((g) => planInputOf(g, ctx));
	return { settings, rooms, inputs, plan: planStudy(rooms.map((r) => ({ date: r.date, minutes: r.minutes })), inputs) };
}

/** Every open test and hand-in, soonest first. */
function openDeadlines(courses: readonly CourseRecord[], today: string): UpcomingDeadline[] {
	return courses.flatMap((c) => deadlinesOf(c).filter((d) => !d.done && d.date >= today).map((d) => ({ ...d, courseId: c.id, courseTitle: c.title, daysLeft: daysBetween(today, d.date) })))
		.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

function todayStudy(state: StudyState, ctx: CourseContext): TodayStudy {
	const room = state.rooms[0]!;
	const done = Math.round(ctx.times.days[room.date] ?? 0);
	const week = ctx.weekDays.days.map((d) => wishedMinutes(state.settings, d.date, d.weekday));
	return {
		wished: room.wished,
		done,
		left: room.minutes,
		times: studyTimes(room),
		week: { planned: week.reduce((a, b) => a + b, 0), done: Math.round(ctx.weekDays.days.reduce((n, d) => n + (ctx.times.days[d.date] ?? 0), 0)) },
		short: state.plan.fit.filter((f) => f.status === "short").map((f) => ({ courseId: f.courseId, title: f.title })),
	};
}

export function studyPlanView(): StudyPlanView {
	const courses = activeCourses();
	const ctx = buildCourseContext(scanChats());
	const today = ctx.weekDays.todayDate;
	const gathered = courses.map((c) => gather(c, ctx));
	const state = studyOf(gathered, ctx);
	const view: StudyPlanView = {
		settings: readStudySettings(),
		today,
		courses: courses.map((c) => ({
			id: c.id, title: c.title, ...(c.examDate ? { examDate: c.examDate } : {}), lessonMinutes: lessonMinutesOf(c),
			skills: c.skills.flatMap((id) => (ctx.skills.has(id) ? [{ id, name: ctx.skills.get(id)!.name }] : [])),
			deadlines: deadlinesOf(c),
		})),
		basis: { lessonLength: defaultLessonMinutes(), lessonMinutes: lessonTakes(defaultLessonMinutes(), ctx.times), lessonMeasured: ctx.times.lessonMeasured, factor: ctx.times.factor, problems: ctx.times.problems },
	};
	if (!state) return view;
	const weeks: NonNullable<StudyPlanView["weeks"]> = [];
	state.plan.days.forEach((d, i) => {
		const start = addDays(d.date, -state.rooms[i]!.weekday);
		let week = weeks.at(-1);
		if (week?.start !== start) weeks.push((week = { start, minutes: 0, byCourse: [], exams: [], deadlines: [] }));
		for (const b of d.blocks) {
			week.minutes += b.minutes;
			const own = week.byCourse.find((c) => c.courseId === b.courseId);
			if (own) own.minutes += b.minutes;
			else week.byCourse.push({ courseId: b.courseId, minutes: b.minutes });
		}
		for (const c of courses) {
			if (c.examDate === d.date) week.exams.push({ courseId: c.id, title: c.title, date: d.date });
			for (const x of deadlinesOf(c)) if (x.date === d.date && !x.done) week.deadlines.push({ courseId: c.id, title: x.title, date: d.date });
		}
	});
	const help = catchUp(state.rooms.map((r) => ({ date: r.date, minutes: r.minutes })), state.inputs, state.plan.fit, (courseId, minutes) => {
		const next = shorterLength(lessonMinutesOf(courses.find((c) => c.id === courseId)!));
		return next === undefined ? minutes : Math.min(minutes, lessonTakes(next, ctx.times));
	}, (date) => {
		// more time only helps where the calendar has room for it
		const room = state.rooms.find((r) => r.date === date);
		return room ? room.free.reduce((n, s) => n + s.end - s.start, 0) / 60_000 : 0;
	});
	return { ...view, study: todayStudy(state, ctx), weeks, fit: state.plan.fit, ...(help ? { catchUp: help } : {}) };
}

/** The plan's coming sessions and dates, as entries for a calendar file. */
export function studyPlanEntries(days = 28): Array<{ id: string; title: string; note?: string; span?: { start: number; end: number }; date?: string }> {
	const courses = activeCourses();
	const ctx = buildCourseContext(scanChats());
	const state = studyOf(courses.map((c) => gather(c, ctx)), ctx);
	const entries: ReturnType<typeof studyPlanEntries> = [];
	for (const [i, day] of (state?.plan.days ?? []).slice(0, days).entries()) {
		if (day.blocks.length === 0) continue;
		const titles = [...new Set(day.blocks.map((b) => b.title))];
		const note = day.blocks.map((b) => `${b.title}: ${b.kind === "review" ? `review ${b.skills}` : b.kind === "mixed" ? "mixed problems" : b.name} (${b.minutes} min)`).join("\n");
		studyTimes(state!.rooms[i]!, day.blocks.reduce((n, b) => n + b.minutes, 0)).forEach((span, k) => entries.push({ id: `${day.date}-${k}`, title: `Study: ${titles.join(", ")}`, note, span }));
	}
	for (const c of courses) {
		if (c.examDate && c.examDate >= ctx.weekDays.todayDate) entries.push({ id: `exam-${c.id}`, title: `Exam: ${c.title}`, date: c.examDate });
	}
	for (const d of openDeadlines(courses, ctx.weekDays.todayDate)) entries.push({ id: `deadline-${d.id}`, title: `${d.title} (${d.courseTitle})`, date: d.date });
	return entries;
}

/** The day's cards over the courses whose exam is not over; undefined when none of them has cards. */
function cardsToday(courses: readonly CourseRecord[], ctx: CourseContext): TodayCards | undefined {
	const out: TodayCards = { due: 0, fresh: 0, courses: [] };
	let any = false;
	for (const course of courses) {
		if (course.examDate !== undefined && daysUntil(course.examDate, ctx.now) < 0) continue;
		const n = cardCountsOf(course, ctx);
		if (n.total === 0) continue;
		any = true;
		if (n.answeredToday > 0) out.started = true;
		if (n.due + n.fresh === 0) continue;
		out.due += n.due;
		out.fresh += n.fresh;
		out.courses.push(course.title);
	}
	return any ? out : undefined;
}

/** "I have 20 minutes": what to do with them, best first (core/study-plan.ts fitNow). */
export function studyNow(minutes: number): NowBlock[] {
	const ctx = buildCourseContext(scanChats());
	const gathered = activeCourses().map((c) => gather(c, ctx)).filter((g) => !g.over && g.exam.plan.daysLeft !== 0);
	const state = studyOf(gathered, ctx);
	// the plan's own order for today, else the soonest exam first
	const planned = state?.plan.days[0]?.blocks.map((b) => b.courseId) ?? [];
	const rank = (g: Gathered) => { const at = planned.indexOf(g.course.id); return at < 0 ? 1000 + (g.exam.plan.daysLeft ?? 900) : at; };
	const reviewMinutes = reviewMinutesOf(ctx);
	const cards = cardsToday(activeCourses(), ctx);
	return fitNow(minutes, gathered.sort((a, b) => rank(a) - rank(b)).map((g) => {
		const due = lessonsForDeadlines(g.queue, deadlinesOf(g.course), ctx.weekDays.todayDate, (id) => ctx.skills.get(id)?.requires ?? [])[0]?.id;
		const { plan, priority } = g.exam;
		return {
			courseId: g.course.id, title: g.course.title, reviewDue: plan.reviewDue, reviewMinutes,
			...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
			...(due ? { lesson: { skillId: due, name: ctx.skills.get(due)?.name ?? due, weight: priority.get(due) ?? 1, minutes: lessonTakes(lessonMinutesOf(g.course), ctx.times), lengths: timedLessons(ctx.times) } } : {}),
			practice: g.p.learning.length + g.p.known.length,
			...(plan.final && !plan.final.done ? { final: { kind: plan.final.kind, lessons: plan.lessons.length > 0 ? "all" as const : "none" as const, maxLessons: plan.lessons.length }, ...(plan.final.paper ? { paper: plan.final.paper } : {}) } : {}),
		};
	}), cards ? cards.due + cards.fresh : 0);
}

function buildTodayOverview(courses: readonly CourseRecord[], ctx: CourseContext): TodayOverview {
	const { weekDays } = ctx;
	if (courses.length === 0) {
		return {
			continue: continueOf([], courses, ctx.chats),
			courses: [],
			upcoming: [],
			totalActive: 0,
			week: {
				startDate: weekDays.startDate,
				endDate: weekDays.endDate,
				todayDate: weekDays.todayDate,
				days: weekDays.days.map((d) => ({
					date: d.date,
					weekday: d.weekday,
					relation: d.relation,
					courses: [],
					reviewsDue: 0,
					reviewsDone: 0,
					lessonsPlanned: 0,
					lessonsDone: 0,
					exams: [],
				})),
				courses: [],
			},
		};
	}

	const todayOut: Array<TodayCourse & { updatedAt: string }> = [];
	const upcomingOut: Array<TodayUpcomingCourse & { updatedAt: string }> = [];
	type SortableDayCourse = ScheduleDayCourse & { daysLeft?: number; updatedAt: string };
	const dayCourseBuckets: SortableDayCourse[][] = Array.from({ length: 7 }, () => []);
	const dayExamBuckets: Array<Array<{ courseId: string; title: string }>> = Array.from({ length: 7 }, () => []);
	const weekCoursesOut: Array<ScheduleCourseWeek & { updatedAt: string }> = [];
	const tomorrowStartMs = weekDays.days[weekDays.todayIndex]!.endMs;
	const futureDays = weekDays.days.filter((d) => d.relation === "future");

	const gathered = courses.map((c) => gather(c, ctx));
	const state = studyOf(gathered, ctx);
	const plannedDays = new Map(state?.plan.days.map((d) => [d.date, d.blocks]) ?? []);
	const deadlines = openDeadlines(courses, weekDays.todayDate);

	for (const g of gathered) {
		const { course, p, queue, over: examOver } = g;
		const { plan: coursePlan, nextUp, priority, order } = g.exam;
		const blocksOn = (date: string) => (plannedDays.get(date) ?? []).filter((b) => b.courseId === course.id);
		const workOn = (date: string) => blocksOn(date).flatMap((b) => (b.kind === "work" ? [{ id: b.deadlineId, title: b.name, due: b.due, minutes: b.minutes }] : []));
		// The exam is over: the course asks for nothing more on its own. What was done still counts, and its page still
		// offers its reviews to whoever wants to keep the subject fresh.
		let plan: CoursePlan = examOver ? { ...coursePlan, reviewDue: 0, reviewBatch: 0, lessons: [], final: undefined } : coursePlan;
		if (state && !examOver) {
			// The learner said when they study: today holds what the plan puts in it, across all courses.
			const own = blocksOn(weekDays.todayDate);
			const review = own.find((b) => b.kind === "review");
			const last = own.find((b) => b.kind === "mixed" || b.kind === "paper");
			plan = {
				...plan,
				lessons: own.flatMap((b) => (b.kind === "lesson" ? [b.skillId] : [])),
				...(review?.kind === "review" ? { reviewBatch: review.skills } : { reviewDue: 0, reviewBatch: 0 }),
				final: plan.final?.done ? plan.final : last && plan.final ? { ...plan.final, minutes: last.minutes } : last?.kind === "mixed" ? { kind: "mixed", minutes: last.minutes } : undefined,
			};
		}
		const work = workOn(weekDays.todayDate);
		const doneLessons = plan.doneLessons ?? [];
		const dueThisWeek = dueThisWeekCount(p, ctx.now);
		const known = p.known.length;
		const total = p.order.length;
		const progress = progressOfPartition(p);
		const weights = sanitizeWeights(course.skillWeights);
		const toLessonItems = (ids: readonly string[]): ScheduleLessonItem[] =>
			ids.map((id) => ({ skillId: id, name: ctx.skills.get(id)?.name ?? id, weight: weightOf(weights, id) }));
		const hasToday = !(plan.reviewDue === 0 && plan.lessons.length === 0 && !plan.reviewDoneToday && doneLessons.length === 0 && !plan.final && work.length === 0);
		if (hasToday) {
			todayOut.push({
				courseId: course.id,
				title: course.title,
				...(plan.examDate ? { examDate: plan.examDate } : {}),
				...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
				reviewDue: plan.reviewDue,
				reviewBatch: plan.reviewBatch,
				...(plan.reviewDoneToday ? { reviewDoneToday: true } : {}),
				lessons: toLessonItems(plan.lessons),
				...(order.mode === "path" && order.activeTrack && plan.lessons.length > 0 ? { activeTrack: order.activeTrack } : {}),
				...(doneLessons.length > 0 ? { doneLessons: toLessonItems(doneLessons) } : {}),
				...(plan.final ? { final: plan.final } : {}),
				...(work.length > 0 ? { work } : {}),
				dueThisWeek,
				known,
				total,
				progress,
				updatedAt: course.updatedAt,
			});
		}
		const firstNextId = nextUp[0];
		const nextSkill = firstNextId && !examOver ? { skillId: firstNextId, name: ctx.skills.get(firstNextId)?.name ?? firstNextId } : undefined;
		if (!hasToday && !examOver) {
			upcomingOut.push({
				courseId: course.id,
				title: course.title,
				...(plan.examDate ? { examDate: plan.examDate } : {}),
				...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
				dueThisWeek,
				known,
				total,
				progress,
				...(nextSkill ? { nextSkill } : {}),
				updatedAt: course.updatedAt,
			});
		}

		// Weekly Mon–Sun breakdown for this course
		const inCourse = new Set(p.order);
		const todayReviewIds = new Set(p.review);
		const futureReviewsByDay = Array<number>(7).fill(0);
		for (const id of examOver ? [] : p.order) {
			if (todayReviewIds.has(id)) continue;
			const s = p.states.get(id);
			if (!s?.learned || !s.state) continue;
			const ra = reviewAt(s.state);
			if (ra >= tomorrowStartMs && ra < weekDays.nextWeekStartMs) {
				const dIdx = localDayIndexInWeek(ra, weekDays.days);
				if (dIdx >= 0) futureReviewsByDay[dIdx] = (futureReviewsByDay[dIdx] ?? 0) + 1;
			}
		}

		const startSkillsLeft = plan.skillsLeft + doneLessons.length;
		const startNeededPerDay = plan.daysLeft === undefined ? null : forecast({ skillsLeft: startSkillsLeft, daysLeft: plan.daysLeft, pacePerDay: 0 }).neededPerDay;
		const dailyPace = dailyLessonPace(startNeededPerDay, plan.daysLeft, plan.skillsLeft);
		const projected = projectFutureLessons({
			queue,
			alreadyToday: new Set(plan.lessons),
			dailyPace,
			futureDays,
			...(course.examDate ? { examDate: course.examDate } : {}),
		});

		let reviewsDueWeek = 0;
		let reviewsDoneWeek = 0;
		let lessonsPlannedWeek = 0;
		let lessonsDoneWeek = 0;
		let examThisWeek: string | undefined;

		for (let i = 0; i < 7; i++) {
			const day = weekDays.days[i]!;
			const isExamDay = course.examDate === day.date;
			if (isExamDay) {
				examThisWeek = day.date;
				dayExamBuckets[i]!.push({ courseId: course.id, title: course.title });
			}

			if (day.relation === "past") {
				let reviewsDone = 0;
				for (const id of ctx.weekReviewedByDay[i]!) if (inCourse.has(id)) reviewsDone++;
				const dayDoneIds = ctx.weekFinishedByDay[i]!.filter((id) => inCourse.has(id) && (priority.get(id) ?? 1) > 0);
				reviewsDoneWeek += reviewsDone;
				lessonsDoneWeek += dayDoneIds.length;
				if (isExamDay || reviewsDone > 0 || dayDoneIds.length > 0) {
					dayCourseBuckets[i]!.push({
						courseId: course.id,
						title: course.title,
						...(isExamDay ? { isExamDay: true } : {}),
						reviewsDue: 0,
						reviewsDone,
						lessons: [],
						doneLessons: toLessonItems(dayDoneIds),
						...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
						updatedAt: course.updatedAt,
					});
				}
			} else if (day.relation === "today") {
				let reviewsDone = 0;
				for (const id of ctx.weekReviewedByDay[i]!) if (inCourse.has(id)) reviewsDone++;
				reviewsDueWeek += plan.reviewDue;
				reviewsDoneWeek += reviewsDone;
				lessonsPlannedWeek += plan.lessons.length;
				lessonsDoneWeek += doneLessons.length;
				if (isExamDay || plan.reviewDue > 0 || reviewsDone > 0 || plan.reviewDoneToday || plan.lessons.length > 0 || doneLessons.length > 0 || plan.final || work.length > 0) {
					dayCourseBuckets[i]!.push({
						courseId: course.id,
						title: course.title,
						...(isExamDay ? { isExamDay: true } : {}),
						reviewsDue: plan.reviewDue,
						...(plan.reviewDue > 0 ? { reviewBatch: plan.reviewBatch } : {}),
						reviewsDone,
						...(plan.reviewDoneToday ? { reviewDoneToday: true } : {}),
						lessons: toLessonItems(plan.lessons),
						doneLessons: toLessonItems(doneLessons),
						...(plan.final ? { final: plan.final } : {}),
						...(work.length > 0 ? { work } : {}),
						...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
						updatedAt: course.updatedAt,
					});
				}
			} else {
				const reviewsDue = futureReviewsByDay[i] ?? 0;
				const own = blocksOn(day.date);
				const k = plan.daysLeft === undefined ? undefined : plan.daysLeft - (i - weekDays.todayIndex);
				const ahead = !state && coursePlan.final && k !== undefined ? finalDay(k, 1, 0) : null;
				const futureLessonIds = state ? own.flatMap((b) => (b.kind === "lesson" ? [b.skillId] : [])) : (projected.get(day.date) ?? []).slice(0, ahead ? ahead.maxLessons : undefined);
				const last = own.find((b) => b.kind === "mixed" || b.kind === "paper");
				const final: ScheduleDayCourse["final"] = last
					? { kind: last.kind === "paper" ? "paper" : "mixed", minutes: last.minutes, ...(last.kind === "paper" ? { paper: { id: last.paperId, title: last.name, minutes: last.minutes } } : {}) }
					: ahead ? { kind: ahead.kind } : undefined;
				const dayWork = workOn(day.date);
				reviewsDueWeek += reviewsDue;
				lessonsPlannedWeek += futureLessonIds.length;
				if (isExamDay || reviewsDue > 0 || futureLessonIds.length > 0 || final || dayWork.length > 0) {
					dayCourseBuckets[i]!.push({
						courseId: course.id,
						title: course.title,
						...(isExamDay ? { isExamDay: true } : {}),
						reviewsDue,
						reviewsDone: 0,
						lessons: toLessonItems(futureLessonIds),
						doneLessons: [],
						...(final ? { final } : {}),
						...(dayWork.length > 0 ? { work: dayWork } : {}),
						...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
						updatedAt: course.updatedAt,
					});
				}
			}
		}

		const fitting = state?.plan.fit.find((f) => f.courseId === course.id)?.status;
		const planned = !course.examDate || !fitting || plan.daysLeft === 0 ? undefined : fitting === "short" ? "behind" as const : fitting === "done" ? "done" as const : "on-track" as const;
		weekCoursesOut.push({
			courseId: course.id,
			title: course.title,
			...(plan.examDate ? { examDate: plan.examDate } : {}),
			...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
			...(examThisWeek ? { examThisWeek } : {}),
			known,
			total,
			progress,
			reviewsDueWeek,
			reviewsDoneWeek,
			lessonsPlannedWeek,
			lessonsDoneWeek,
			// with study days set, the plan decides the days and says whether it all fits
			dailyPace: state ? 0 : dailyPace,
			...(planned ? { forecastStatus: planned } : plan.forecast ? { forecastStatus: plan.forecast.status } : {}),
			...(nextSkill ? { nextSkill } : {}),
			updatedAt: course.updatedAt,
		});
	}

	const isUpcomingExam = (c: { daysLeft?: number }): boolean => c.daysLeft !== undefined && c.daysLeft >= 0;
	todayOut.sort((a, b) => {
		if (isUpcomingExam(a) !== isUpcomingExam(b)) return isUpcomingExam(a) ? -1 : 1;
		if (isUpcomingExam(a) && isUpcomingExam(b)) return (a.daysLeft ?? 0) - (b.daysLeft ?? 0);
		return b.updatedAt.localeCompare(a.updatedAt);
	});
	upcomingOut.sort((a, b) => {
		if (isUpcomingExam(a) !== isUpcomingExam(b)) return isUpcomingExam(a) ? -1 : 1;
		if (isUpcomingExam(a) && isUpcomingExam(b)) return (a.daysLeft ?? 0) - (b.daysLeft ?? 0);
		if (a.dueThisWeek !== b.dueThisWeek) return b.dueThisWeek - a.dueThisWeek;
		return b.updatedAt.localeCompare(a.updatedAt);
	});
	const today = todayOut.map(({ updatedAt: _updatedAt, ...rest }) => rest);
	weekCoursesOut.sort((a, b) => {
		if (isUpcomingExam(a) !== isUpcomingExam(b)) return isUpcomingExam(a) ? -1 : 1;
		if (isUpcomingExam(a) && isUpcomingExam(b)) return (a.daysLeft ?? 0) - (b.daysLeft ?? 0);
		const loadA = a.reviewsDueWeek + a.lessonsPlannedWeek > 0 ? 1 : 0;
		const loadB = b.reviewsDueWeek + b.lessonsPlannedWeek > 0 ? 1 : 0;
		if (loadA !== loadB) return loadB - loadA;
		return b.updatedAt.localeCompare(a.updatedAt);
	});

	const studyDayOf = (date: string, weekday: number): NonNullable<ScheduleDay["study"]> => {
		const done = Math.round(ctx.times.days[date] ?? 0);
		const room = state!.rooms.find((r) => r.date === date);
		if (!room) return { wished: wishedMinutes(state!.settings, date, weekday), minutes: 0, done, times: [], events: [] };
		return { wished: room.wished, minutes: room.minutes, done, times: studyTimes(room), events: room.events.map((e) => ({ start: e.start, end: e.end, title: e.title, ...(e.allDay ? { allDay: true as const } : {}) })) };
	};
	const days: ScheduleDay[] = weekDays.days.map((d, i) => {
		const bucket = dayCourseBuckets[i]!;
		bucket.sort((a, b) => {
			if (Boolean(a.isExamDay) !== Boolean(b.isExamDay)) return a.isExamDay ? -1 : 1;
			if (isUpcomingExam(a) !== isUpcomingExam(b)) return isUpcomingExam(a) ? -1 : 1;
			if (isUpcomingExam(a) && isUpcomingExam(b)) return (a.daysLeft ?? 0) - (b.daysLeft ?? 0);
			return b.updatedAt.localeCompare(a.updatedAt);
		});
		const cleaned: ScheduleDayCourse[] = bucket.map(({ daysLeft: _daysLeft, updatedAt: _updatedAt, ...rest }) => rest);
		return {
			date: d.date,
			weekday: d.weekday,
			relation: d.relation,
			courses: cleaned,
			reviewsDue: cleaned.reduce((sum, c) => sum + c.reviewsDue, 0),
			reviewsDone: cleaned.reduce((sum, c) => sum + c.reviewsDone, 0),
			lessonsPlanned: cleaned.reduce((sum, c) => sum + c.lessons.length, 0),
			lessonsDone: cleaned.reduce((sum, c) => sum + c.doneLessons.length, 0),
			exams: dayExamBuckets[i]!,
			...((due) => (due.length > 0 ? { deadlines: due } : {}))(deadlines.filter((x) => x.date === d.date)),
			...(state ? { study: studyDayOf(d.date, d.weekday) } : {}),
		};
	});

	const examMode = gathered
		.flatMap(({ course, exam, over }) => (exam.order.mode === "exam" && !over ? [examModeOf(course, exam.order, exam.plan.daysLeft)] : []))
		.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.title.localeCompare(b.title));

	return {
		continue: continueOf(today, courses, ctx.chats),
		courses: today,
		upcoming: upcomingOut.map(({ updatedAt: _updatedAt, ...rest }) => rest),
		totalActive: courses.length,
		week: {
			startDate: weekDays.startDate,
			endDate: weekDays.endDate,
			todayDate: weekDays.todayDate,
			days,
			courses: weekCoursesOut.map(({ updatedAt: _updatedAt, ...rest }) => rest),
		},
		...(state ? { study: todayStudy(state, ctx) } : {}),
		...(deadlines.length > 0 ? { deadlines } : {}),
		...((cards) => (cards ? { cards } : {}))(cardsToday(courses, ctx)),
		...(examMode.length > 0 ? { examMode } : {}),
	};
}

/** Daily and weekly study overview (GET /api/today and GET /api/schedule). */
export function todayOverview(): TodayOverview {
	const courses = activeCourses();
	const ctx = buildCourseContext(scanChats());
	return buildTodayOverview(courses, ctx);
}

/** Async twin for SSR (`app/page.tsx`): scans `data/chats/` across libuv's thread pool instead of blocking sequentially. */
export async function todayOverviewAsync(): Promise<TodayOverview> {
	const courses = activeCourses();
	const ctx = buildCourseContext(await scanChatsAsync());
	return buildTodayOverview(courses, ctx);
}

/** The sidebar's Today list (GET /api/today, owner 2026-11-13): per active course with something to do, the reviews
 *  that are due and the lessons to take today. Courses with the soonest exam first, then the rest by recent use. */
export function todayCourses(): TodayCourse[] {
	return todayOverview().courses;
}
