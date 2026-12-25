import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { PATHS } from "../../config.ts";
import type {
	ChatCourseLink,
	ChatRecord,
	RatingChange,
	SessionResult,
	SessionSkillChange,
	CourseDraft,
	CourseMode,
	CourseRecord,
	CourseSkillView,
	CourseSummary,
	CourseView,
	GraphEdge,
	GraphSkillLayer,
	GraphSkillNode,
	LearningPath,
	LearningTrack,
	MissedProblemView,
	OrderMode,
	ScheduleCourseWeek,
	ScheduleDay,
	ScheduleDayCourse,
	ScheduleLessonItem,
	ScheduleWeek,
	Skill,
	TodayStudy,
	UpcomingDeadline,
	TodayCourse,
	TodayOverview,
	TodayUpcomingCourse,
} from "../core/contracts.ts";
import {
	dailyLessonPace,
	examProjectionQueue,
	localDayIndexInWeek,
	localWeekDays,
	projectFutureLessons,
	formatLocalDate,
	type LocalWeekWindow,
} from "../core/schedule.ts";
import { addDays, catchUp, daysBetween, finalDay, fitNow, hasStudyDays, lessonsForDeadlines, mixedDifficulty, planStudy, sanitizeDeadlines, wishedMinutes, type CatchUp, type CourseDeadline, type NowBlock, type PlanCourse, type StudyPlanResult, type StudySettings, type StudyPlanView } from "../core/study-plan.ts";
import { activeMinutes, activeMinutesByDay, firstAnswerMinutes, learnerTimes, problemMinutes, timeSection, type LearnerTimes, type SessionTime } from "../core/study-time.ts";
import { DEFAULT_DIFFICULTY, difficultyInfo, resolveDifficulty, type Difficulty } from "../core/difficulty.ts";
import { DEFAULT_PACE, resolvePace } from "../core/pace.ts";
import { papersLeftOf, removeCoursePapers } from "./papers.ts";
import { refreshCalendars, studyRoom, studySettings, studyTimes, type StudyDayRoom } from "./study.ts";
import { FOLDER_NAME_MAX, archiveFolderChanges, canonicalFolderName, normalizeFolderName, removeFolderChanges, renameFolderChanges } from "../core/course-folders.ts";
import {
	daysUntil,
	examInstant,
	examReadiness,
	examReviewScore,
	examWhen,
	forecast,
	lessonsPerDay,
	lessonsToday,
	localMidnight,
	mergeModelWeights,
	orderNextUp,
	parseExamDate,
	parseWeightValue,
	priorities,
	sanitizeWeights,
	weightOf,
	type CoursePlan,
	type SkillWeights,
} from "../core/exam-plan.ts";
import { approveDraft, draftProblems, type DraftCheckContext } from "../core/course-draft.ts";
import { pickContinue, type ContinueItem } from "../core/continue.ts";
import { derivePlanStatusesLh } from "../core/contracts/plan.ts";
import { concludedOutcomes, sessionProgress } from "../core/session-progress.ts";
import { MAX_PATH_TEXT, autoOrderMode, resolveLearningOrder, sanitizeLearningPath, wantsUnits } from "../core/learning-path.ts";
import {
	finishSummaryOf,
	sessionFinishOf,
	courseFirstMessage,
	coursePromptSection,
	courseSessionTitle,
	newCourseContextMessage,
	type SessionSkill,
	type UnlearnedPrereq,
} from "../core/course-session.ts";
import { chainsForSelection, formatChainLine } from "../core/chains.ts";
import { emit } from "../core/events.ts";
import { getGraph } from "../core/graph.ts";
import {
	courseProgressPercent,
	effectiveCredit,
	foldSkills,
	inCourseEvidence,
	isKnown,
	needsFadingReview,
	needsReview,
	retrievability,
	partitionSkills,
	pickReviewSkills,
	retestSkills,
	REVIEW_SESSION_SIZE,
	reviewAt,
	skillEventsOf,
	understandingOf,
	type SkillState,
	type SkillEvent,
	type SkillPartition,
} from "../core/mastery.ts";
import { DEFAULT_LESSON_LANGUAGE, type LessonLanguage } from "../core/language.ts";
import { materialBlock } from "../core/materials.ts";
import { concludedProblemsOf, missesForSession, openMisses, recentSolvedForSession, skippedLessonPartsOf, type ConcludedProblem, type MissedProblem } from "../core/missed-problems.ts";
import { placementProgressOf, type PlacementSkillInfo } from "../core/placement-frontier.ts";
import { type Pace } from "../core/pace.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { mergeSkillLines } from "../core/skills.ts";
import { piEngineForSpec } from "../agent/models.ts";
import { draftCourse } from "../agent/subagents/course-planner.ts";
import { weighCourse } from "../agent/subagents/exam-weigher.ts";
import { planLearningPath } from "../agent/subagents/path-planner.ts";
import { callUsage } from "../agent/subagents/extraction.ts";
import { materialTools } from "../agent/tools/materials.ts";
import { plannerGraphTools } from "../agent/tools/planner-graph.ts";
import { approveCoverage, carryForward, hasCoreEntries, pruneStaleSkills, readCourseCoverage } from "../core/vocabulary-items.ts";
import type { LessonVocabulary } from "../core/vocabulary-ledger.ts";
import {
	abortCourseTermMapping,
	approvalProposal,
	carriedStamp,
	courseTermMapping,
	coverageGlossary,
	coverageView,
	draftUnassigned,
	hasUnassignedCoreTerms,
	leftAtApprovalReason,
	lessonCoverage,
	listedVocabularyFor,
	sessionVocabulary,
	startCourseTermMapping,
	type ConceptIdReader,
} from "./course-vocabulary.ts";
import { stampNewSession } from "./chats.ts";
import { lectureNoteDigests, removeCourseLectureNotes } from "./lecture-notes.ts";
import { onDigestBatchComplete } from "./material-digest-run.ts";
import { listMaterials, removeMaterial, waitForMaterials } from "./materials.ts";
import { effectiveSettings, stores } from "./stores.ts";

/**
 * Courses — the service seam (fork addition, 2026-10-24; spec:
 * docs/courses.md). Routes (app/api/courses/*) delegate here.
 *
 *   - READS derive everything: skills merge from the ledger, boxes fold
 *     from every course practice session's concluded problems (a skill's
 *     box is global — practice in one course counts in every course that
 *     shares the skill), the route partitions from boxes + requires.
 *   - DRAFTING runs the course planner in the background (one run per
 *     course, through the shared background-LLM permits) and parks its
 *     output on the record for the owner to review.
 *   - APPROVAL is the skills ledger's ONLY writer.
 *   - SESSIONS start from a course with the course link stamped at birth
 *     and a context marker as message[0].
 */

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

// ─── derived reads ───────────────────────────────────────────────────────────

/** Every skill in the graph (merged; dead proposition links dropped). */
function allSkills(nodeIds: ReadonlySet<string>): Map<string, Skill> {
	return new Map(mergeSkillLines(stores.skillStore.readSkillLines(), nodeIds).map((s) => [s.id, s]));
}

/** Derived course evidence for one chat file (never holds the ChatRecord or its messages). */
interface ChatCourseEvidence {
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
export const COURSE_EVIDENCE_CACHE_VERSION = 2;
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
	const time: SessionTime = {
		days: activeMinutesByDay(chat.messages, link.paper?.time),
		problemRatios: link.mode === "learn" || link.mode === "placement" || link.paper ? [] : firstAnswerMinutes(chat.messages).map((m) => m / promised),
		...(finish ? { lesson: { pace: resolvePace(chat.settings), minutes: activeMinutes(chat.messages.filter((m) => m.timestamp <= finish.at)) } } : {}),
	};
	return { link, events, note, problems, time, at: chat.createdAt };
}

/**
 * Read one chat's derived course evidence, reusing the cached extraction while the file's mtime, size, and inode match.
 * Accepted limit: a same-size rewrite within one mtime tick can serve stale data, since the stat key cannot see it.
 */
function chatCourseEvidence(id: string): ChatCourseEvidence | null {
	const file = chatEvidenceFile(id);
	if (!file) return null;
	const state = evidenceCacheState();
	let st: fs.Stats;
	try {
		st = fs.statSync(/* turbopackIgnore: true */ file);
	} catch {
		state.entries.delete(file);
		// Fallback for non-filesystem chat stores in tests without caching.
		return extractChatCourseEvidence(stores.chatStore.getChat(id));
	}
	const hit = state.entries.get(file);
	if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) {
		state.entries.delete(file);
		state.entries.set(file, hit);
		return hit.evidence;
	}
	const evidence = extractChatCourseEvidence(stores.chatStore.getChat(id));
	state.entries.delete(file);
	state.entries.set(file, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, evidence });
	evictOverflow(state);
	return evidence;
}

/** A skill's lesson note: the summary its newest finished lesson gave (core/course-session.ts finishSummaryOf). */
interface LessonNote {
	summary: string;
	at: number;
	chatId: string;
}

/** The course page's list of open misses: newest first, the skills that still exist in the course map, at most 20. */
function missedViews(open: readonly MissedProblem[], ctx: ReadContext): MissedProblemView[] {
	const out: MissedProblemView[] = [];
	for (const m of open) {
		const skills = m.skills.filter((id) => ctx.skills.has(id)).map((id) => ({ id, name: ctx.skills.get(id)!.name }));
		if (skills.length === 0) continue;
		out.push({ id: m.id, at: new Date(m.at).toISOString(), statement: m.statement, how: m.skippedInLesson ? "skipped it in the lesson (not taught yet)" : (MISS_HOW[m.outcome] ?? "missed it"), skills });
		if (out.length >= 20) break;
	}
	return out;
}

/** How a miss is put to the tutor. */
const MISS_HOW: Partial<Record<string, string>> = { surrendered: "gave up", movedOn: "moved on", taught: "was taught the answer", solvedWithHints: "needed hints" };

/** Every course session's skill evidence, by course, and each skill's lesson note, in one pass over the chats (through the per-chat evidence cache). */
function courseEvidence(): { byCourse: Map<string, SkillEvent[]>; notes: Map<string, LessonNote>; problems: Map<string, ConcludedProblem[]>; sessions: Array<{ link: ChatCourseLink; time: SessionTime; at: string }> } {
	const sessions: Array<{ link: ChatCourseLink; time: SessionTime; at: string }> = [];
	const byCourse = new Map<string, SkillEvent[]>();
	const problems = new Map<string, ConcludedProblem[]>();
	const notes = new Map<string, LessonNote>();
	const presentFiles = new Set<string>();
	const courseChats = stores.chatStore.listChats().filter((summary) => Boolean(summary.course));
	const state = evidenceCacheState();
	// Size the LRU cap from the number of course chats in this scan (bounded by [floor, ceiling])
	// so scanning more chats than the floor never thrashes the cache.
	state.maxEntries = computeEvidenceCacheLimit(courseChats.length, state.floor, state.ceiling);
	for (const summary of courseChats) {
		const file = chatEvidenceFile(summary.id);
		if (file) presentFiles.add(file);
		const ev = chatCourseEvidence(summary.id);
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
	return { byCourse, notes, problems, sessions };
}

interface ReadContext {
	graph: ReturnType<typeof getGraph>;
	nodeIds: Set<string>;
	skills: Map<string, Skill>;
	/** A skill's memory state is global: evidence from every course counts. */
	skillStates: Map<string, SkillState>;
	byCourse: Map<string, SkillEvent[]>;
	sessions: ReadonlyArray<{ link: ChatCourseLink; time: SessionTime }>;
	/** The learner's own pace, and the minutes they studied per day. */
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

function readContext(): ReadContext {
	const graph = getGraph(stores.graphStore);
	const nodeIds = new Set(graph.nodes.map((n) => n.id));
	const skills = allSkills(nodeIds);
	const { byCourse, notes, problems, sessions } = courseEvidence();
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
	return { graph, nodeIds, skills, skillStates, byCourse, notes, problems, sessions, times: learnerTimes(sessions.map((s) => s.time)), newlyFinishedToday, todayReviews, weekDays, weekFinishedByDay, weekReviewedByDay, now };
}

function checkContext(ctx = readContext()): DraftCheckContext {
	return { skills: ctx.skills, nodeIds: ctx.nodeIds };
}

/** A skill's propositions: the planner's stored links ∪ every proposition
 *  extracted from a Learn session on the skill (derived, not stored). */
function skillPropositionIds(skill: Skill, ctx: ReadContext, learnChats: ReadonlyMap<string, Set<string>>): string[] {
	const ids = new Set(skill.restsOn);
	const chats = learnChats.get(skill.id);
	if (chats && chats.size > 0) {
		for (const node of ctx.graph.nodes) {
			if (node.provenance.some((pt) => chats.has(pt.chatId))) ids.add(node.id);
		}
	}
	return [...ids].filter((id) => ctx.nodeIds.has(id));
}

/** skill id → the Learn sessions started on it. */
function learnChatsBySkill(): Map<string, Set<string>> {
	const out = new Map<string, Set<string>>();
	for (const chat of stores.chatStore.listChats()) {
		if (chat.course?.mode !== "learn") continue;
		for (const id of chat.course.skillIds) {
			if (!out.has(id)) out.set(id, new Set());
			out.get(id)!.add(chat.id);
		}
	}
	return out;
}

function partitionOf(course: CourseRecord, ctx: ReadContext): SkillPartition {
	const inCourse = inCourseEvidence(ctx.byCourse.get(course.id) ?? [], (id) => ctx.skills.get(id)?.requires ?? []);
	return partitionSkills(course.skills, ctx.skills, ctx.skillStates, ctx.now, inCourse, examInstant(course.examDate, ctx.now));
}

export function listCourseSummaries(): CourseSummary[] {
	const courses = stores.courseStore.listCourses().map(healOrphanDraft);
	if (courses.length === 0) return [];
	const ctx = readContext();
	const coursesWithSessions = new Set(stores.chatStore.listChats().flatMap((c) => (c.course ? [c.course.courseId] : [])));
	return courses.map((course) => {
		const p = partitionOf(course, ctx);
		return {
			id: course.id,
			title: course.title,
			status: course.status,
			updatedAt: course.updatedAt,
			total: p.order.length,
			known: p.known.length,
			progress: courseProgressPercent(p.order.map((id) => {
				const state = p.states.get(id)?.state;
				return state ? understandingOf(state) : 0;
			})),
			needsReview: p.review.length,
			...(course.examDate ? { examDate: course.examDate } : {}),
			...(course.folder ? { folder: course.folder } : {}),
			onboardingCompleted: course.onboardingCompleted === true || (course.status === "active" && coursesWithSessions.has(course.id)),
			...(course.archived ? { archived: true } : {}),
			...(course.archivedAt ? { archivedAt: course.archivedAt } : {}),
		};
	});
}

/** The knowledge graph's skills layer (owner, 2026-10-25): every skill the
 *  learner holds (learned or known), its prerequisite arrows among the
 *  held skills, an arrow from each proposition it rests on (the course
 *  page's derivation), and one region per course. Undefined when nothing
 *  is held. */
export function graphSkillLayer(): GraphSkillLayer | undefined {
	const ctx = readContext();
	const courses = stores.courseStore.listCourses().filter((c) => !c.archived);
	const coursesOf = new Map<string, Array<{ id: string; title: string }>>();
	for (const course of courses) {
		for (const id of course.skills) coursesOf.set(id, [...(coursesOf.get(id) ?? []), { id: course.id, title: course.title }]);
	}
	const learnChats = learnChatsBySkill();
	const nodes: GraphSkillNode[] = [];
	for (const [id, state] of ctx.skillStates) {
		const skill = ctx.skills.get(id);
		if (!skill) continue;
		nodes.push({
			id,
			name: skill.name,
			statement: skill.statement,
			understanding: understandingOf(state),
			known: isKnown(state),
			needsReview: needsReview(state, ctx.now),
			courses: coursesOf.get(id) ?? [],
			propositions: skillPropositionIds(skill, ctx, learnChats),
		});
	}
	if (nodes.length === 0) return undefined;
	nodes.sort((a, b) => b.understanding - a.understanding || a.name.localeCompare(b.name));
	const held = new Set(nodes.map((n) => n.id));
	const edges: GraphEdge[] = [];
	for (const n of nodes) {
		for (const req of ctx.skills.get(n.id)!.requires) if (held.has(req)) edges.push({ from: req, to: n.id });
		for (const p of n.propositions) edges.push({ from: p, to: n.id });
	}
	const regions = courses
		.map((course) => ({ id: course.id, label: course.title, members: nodes.filter((n) => n.courses[0]?.id === course.id).map((n) => n.id) }))
		.filter((r) => r.members.length > 0);
	return { nodes, edges, regions };
}

/** Courses whose path planner (agent/subagents/path-planner.ts) is running. */
const PATH_RUNS_KEY = Symbol.for("lh.coursePathRuns");
function pathRuns(): Map<string, AbortController> {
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
function examPlanOf(
	course: CourseRecord,
	p: SkillPartition,
	ctx: ReadContext,
): { plan: CoursePlan; nextUp: string[]; notExamined: string[]; priority: Map<string, number>; order: CourseView["order"]; trackBySkill: Map<string, string> } {
	const weights = sanitizeWeights(course.skillWeights);
	const priority = priorities(p.order, (id) => ctx.skills.get(id)?.requires ?? [], weights);
	const requiresOf = (id: string) => ctx.skills.get(id)?.requires ?? [];
	const events = ctx.byCourse.get(course.id) ?? [];
	const daysLeft = course.examDate ? daysUntil(course.examDate, ctx.now) : undefined;
	// the learning order (2026-12-21, core/learning-path.ts): My path or Exam priority
	const examAtForCredit = examInstant(course.examDate, ctx.now) ?? ctx.now;
	const readiness = examReadiness(
		p.order.map((id) => ({ priority: priority.get(id) ?? 1, credit: effectiveCredit(p.states.get(id)?.state ?? null, examAtForCredit) })),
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

/** The review pick's ranking for a course with an upcoming exam (core/exam-plan.ts examReviewScore); undefined without one,
 *  which leaves the pick exactly as it was (the lowest understanding first). */
function examReviewScoreOf(course: CourseRecord, p: SkillPartition, ctx: ReadContext): ((id: string) => number) | undefined {
	const examAt = examInstant(course.examDate, ctx.now);
	if (examAt === undefined) return undefined;
	const priority = priorities(p.order, (id) => ctx.skills.get(id)?.requires ?? [], sanitizeWeights(course.skillWeights));
	return (id) => {
		const state = p.states.get(id)?.state;
		return state ? examReviewScore(priority.get(id) ?? 1, course.pastExams, retrievability(state, examAt)) : 0;
	};
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function dueThisWeekCount(p: SkillPartition, now: number): number {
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

function progressOfPartition(p: SkillPartition): number {
	return courseProgressPercent(p.order.map((id) => {
		const state = p.states.get(id)?.state;
		return state ? understandingOf(state) : 0;
	}));
}

/** The big card of the start screen (core/continue.ts), with how far the chosen session got: the one record read in full. */
function continueOf(today: readonly TodayCourse[], active: readonly CourseRecord[]): ContinueItem | null {
	const item = pickContinue({ chats: stores.chatStore.listChats(), today, courseTitles: new Map(active.map((c) => [c.id, c.title])), now: Date.now() });
	if (item?.kind !== "session") return item;
	const chat = stores.chatStore.getChat(item.chatId);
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

interface Gathered {
	course: CourseRecord;
	p: SkillPartition;
	exam: ReturnType<typeof examPlanOf>;
	/** The exam is over: the course asks for nothing more on its own. */
	over: boolean;
	/** Every lesson left, in the order to take them. */
	queue: string[];
}

function gather(course: CourseRecord, ctx: ReadContext): Gathered {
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

const activeCourses = (): CourseRecord[] => stores.courseStore.listCourses().filter((c) => !c.archived && c.status === "active" && c.skills.length > 0);

const defaultDifficulty = (): Difficulty => stores.settingsStore.readSettings()?.general?.difficulty ?? DEFAULT_DIFFICULTY;
const paceOf = (course: CourseRecord): Pace => course.pace ?? stores.settingsStore.readSettings()?.general?.pace ?? DEFAULT_PACE;
/** The minutes one reviewed skill takes: a larger problem covers several. */
const reviewMinutesOf = (ctx: ReadContext, difficulty = defaultDifficulty()): number => problemMinutes(difficulty, ctx.times.factor) / difficultyInfo(difficulty).maxSkills;

const deadlinesOf = (course: CourseRecord): CourseDeadline[] => sanitizeDeadlines(course.deadlines, course.skills);

function planInputOf(g: Gathered, ctx: ReadContext): PlanCourse {
	const { course, p, exam, queue } = g;
	const today = ctx.weekDays.todayDate;
	const weights = sanitizeWeights(course.skillWeights);
	const minutes = ctx.times.lesson[paceOf(course)];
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
function studyOf(gathered: readonly Gathered[], ctx: ReadContext): StudyState | null {
	const settings = studySettings();
	if (!hasStudyDays(settings)) return null;
	void refreshCalendars().catch(() => {});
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

function todayStudy(state: StudyState, ctx: ReadContext): TodayStudy {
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
	const ctx = readContext();
	const today = ctx.weekDays.todayDate;
	const gathered = courses.map((c) => gather(c, ctx));
	const state = studyOf(gathered, ctx);
	const view: StudyPlanView = {
		settings: studySettings(),
		today,
		courses: courses.map((c) => ({
			id: c.id, title: c.title, ...(c.examDate ? { examDate: c.examDate } : {}), pace: paceOf(c),
			skills: c.skills.flatMap((id) => (ctx.skills.has(id) ? [{ id, name: ctx.skills.get(id)!.name }] : [])),
			deadlines: deadlinesOf(c),
		})),
		basis: { lessonMinutes: ctx.times.lesson[stores.settingsStore.readSettings()?.general?.pace ?? DEFAULT_PACE], lessonMeasured: ctx.times.lessonMeasured, factor: ctx.times.factor, problems: ctx.times.problems },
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
	const help = catchUp(state.rooms.map((r) => ({ date: r.date, minutes: r.minutes })), state.inputs, state.plan.fit, (m) => m * 0.62, (date) => {
		// more time only helps where the calendar has room for it
		const room = state.rooms.find((r) => r.date === date);
		return room ? room.free.reduce((n, s) => n + s.end - s.start, 0) / 60_000 : 0;
	});
	return { ...view, study: todayStudy(state, ctx), weeks, fit: state.plan.fit, ...(help ? { catchUp: help } : {}) };
}

/** The plan's coming sessions and dates, as entries for a calendar file. */
export function studyPlanEntries(days = 28): Array<{ id: string; title: string; note?: string; span?: { start: number; end: number }; date?: string }> {
	const courses = activeCourses();
	const ctx = readContext();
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

/** "I have 20 minutes": what to do with them, best first (core/study-plan.ts fitNow). */
export function studyNow(minutes: number): NowBlock[] {
	const ctx = readContext();
	const gathered = activeCourses().map((c) => gather(c, ctx)).filter((g) => !g.over && g.exam.plan.daysLeft !== 0);
	const state = studyOf(gathered, ctx);
	// the plan's own order for today, else the soonest exam first
	const planned = state?.plan.days[0]?.blocks.map((b) => b.courseId) ?? [];
	const rank = (g: Gathered) => { const at = planned.indexOf(g.course.id); return at < 0 ? 1000 + (g.exam.plan.daysLeft ?? 900) : at; };
	const reviewMinutes = reviewMinutesOf(ctx);
	return fitNow(minutes, gathered.sort((a, b) => rank(a) - rank(b)).map((g) => {
		const due = lessonsForDeadlines(g.queue, deadlinesOf(g.course), ctx.weekDays.todayDate, (id) => ctx.skills.get(id)?.requires ?? [])[0]?.id;
		const { plan, priority } = g.exam;
		return {
			courseId: g.course.id, title: g.course.title, reviewDue: plan.reviewDue, reviewMinutes,
			...(plan.daysLeft !== undefined ? { daysLeft: plan.daysLeft } : {}),
			...(due ? { lesson: { skillId: due, name: ctx.skills.get(due)?.name ?? due, weight: priority.get(due) ?? 1, minutes: ctx.times.lesson[paceOf(g.course)], efficient: ctx.times.lesson.efficient, crash: ctx.times.lesson.crash } } : {}),
			practice: g.p.learning.length + g.p.known.length,
			...(plan.final && !plan.final.done ? { final: { kind: plan.final.kind, lessons: plan.lessons.length > 0 ? "all" as const : "none" as const, maxLessons: plan.lessons.length }, ...(plan.final.paper ? { paper: plan.final.paper } : {}) } : {}),
		};
	}));
}

/** Set a course's tests and hand-ins (the whole list). */
export function setCourseDeadlines(courseId: string, raw: unknown): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (!Array.isArray(raw)) return { ok: false, status: 400, error: "deadlines must be a list" };
	const deadlines = sanitizeDeadlines(raw, course.skills);
	if (deadlines.length !== raw.length) return { ok: false, status: 400, error: "Every date needs a title and a day like 2026-12-12" };
	const updated = stores.courseStore.updateCourse(courseId, { deadlines: deadlines.length > 0 ? deadlines : undefined })!;
	emit("courses-changed", {});
	return { ok: true, value: updated };
}

/** Daily and weekly study overview (GET /api/today and GET /api/schedule). */
export function todayOverview(): TodayOverview {
	const courses = activeCourses();
	const ctx = readContext();
	const { weekDays } = ctx;
	if (courses.length === 0) {
		return {
			continue: continueOf([], courses),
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

	return {
		continue: continueOf(today, courses),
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
	};
}

/** The sidebar's Today list (GET /api/today, owner 2026-11-13): per active course with something to do, the reviews
 *  that are due and the lessons to take today. Courses with the soonest exam first, then the rest by recent use. */
export function todayCourses(): TodayCourse[] {
	return todayOverview().courses;
}

export function courseView(courseId: string): CourseView | null {
	const found = stores.courseStore.getCourse(courseId);
	if (!found) return null;
	const course = healOrphanDraft(found);
	const ctx = readContext();
	const p = partitionOf(course, ctx);
	const learnChats = learnChatsBySkill();
	const titles = new Map(stores.chatStore.listChats().map((c) => [c.id, c.title]));
	const nodes = new Map(ctx.graph.nodes.map((n) => [n.id, n]));
	const exam = examPlanOf(course, p, ctx);
	const examAt = examInstant(course.examDate, ctx.now);
	const weights = sanitizeWeights(course.skillWeights);
	const pinnedIndex = new Map(exam.order.path.pinned.map((id, i) => [id, i]));
	const skills: CourseSkillView[] = p.order.map((id) => {
		const skill = ctx.skills.get(id)!;
		const s = p.states.get(id)!;
		return {
			id,
			name: skill.name,
			statement: skill.statement,
			requires: skill.requires.filter((r) => ctx.skills.has(r)),
			understanding: s.state ? understandingOf(s.state) : 0,
			learned: s.learned,
			known: s.known,
			needsReview: s.needsReview,
			reviewAt: s.state ? new Date(reviewAt(s.state)).toISOString() : null,
			stability: s.state ? s.state.stability : null,
			examCredit: effectiveCredit(s.state, examAt ?? ctx.now),
			lastReview: s.state ? new Date(s.state.lastReview).toISOString() : null,
			missing: s.missing,
			...(pinnedIndex.has(id) ? { pinnedIndex: pinnedIndex.get(id)! } : {}),
			...(exam.trackBySkill.has(id) ? { trackLabel: exam.trackBySkill.get(id)! } : {}),
			...(ctx.notes.get(id) ? { lessonNote: { summary: ctx.notes.get(id)!.summary, at: new Date(ctx.notes.get(id)!.at).toISOString(), chatId: ctx.notes.get(id)!.chatId } } : {}),
			weight: weightOf(weights, id),
			...(weights?.[id] ? { weightBy: weights[id]!.by } : {}),
			...(weights?.[id]?.reason ? { weightReason: weights[id]!.reason } : {}),
			priority: exam.priority.get(id) ?? weightOf(weights, id),
			propositions: skillPropositionIds(skill, ctx, learnChats).map((nid) => {
				const node = nodes.get(nid)!;
				const sessions = [...new Set(node.provenance.map((pt) => pt.chatId))]
					.filter((cid) => titles.has(cid))
					.map((cid) => ({ id: cid, title: titles.get(cid)! }));
				return { id: nid, name: node.name, statement: node.statement, sessions };
			}),
		};
	});
	const sessions = stores.chatStore
		.listChats()
		.filter((c) => c.course?.courseId === courseId)
		.map((c) => ({
			id: c.id,
			title: c.title,
			mode: c.course!.mode,
			updatedAt: c.updatedAt,
			// listChats already folded this (sessionFinishOf over the record) while it had the
			// record open — re-reading the chat file here only to ask again cost a full parse.
			...(c.finished ? { finished: true } : {}),
		}));
	const reused: CourseView["reused"] = {};
	for (const d of course.draft?.skills ?? []) {
		const existing = d.reuse ? ctx.skills.get(d.reuse) : undefined;
		if (existing) reused[existing.id] = { name: existing.name, statement: existing.statement };
	}
	return {
		course,
		skills,
		review: p.review,
		reviewBatch: Math.min(p.review.length, REVIEW_SESSION_SIZE),
		nextUp: exam.nextUp,
		notExamined: exam.notExamined,
		order: exam.order,
		plan: exam.plan,
		learning: p.learning,
		locked: p.locked,
		known: p.known,
		contextCheck: p.contextCheck,
		missed: missedViews(openMisses(ctx.problems.get(courseId) ?? []), ctx),
		sessions,
		reused,
		// vocabulary coverage (WP5): absent when the class has no indexed core term and no mapping
		...((v) => (v ? { coverage: v } : {}))(coverageView(course, courseLanguage(course), courseTermMapping(courseId))),
	};
}

// ─── create / rename / delete ────────────────────────────────────────────────

/** A course's language: its own stamp, else the CURRENT default language (a course made before
 *  languages has none) — unlike a lesson, whose missing stamp means English. */
function courseLanguage(course: CourseRecord): LessonLanguage {
	return course.language ?? stores.settingsStore.readSettings()?.general?.language ?? DEFAULT_LESSON_LANGUAGE;
}

/** A new course, stamped with the chosen (or default) language and optional onboarding settings. */
export function createCourse(
	title: string,
	opts?: { language?: LessonLanguage; folder?: string; examDate?: string; pace?: Pace },
): CourseRecord {
	const created = stores.courseStore.createCourse(title);
	const folder =
		opts?.folder === undefined
			? undefined
			: canonicalFolderName(opts.folder, stores.courseStore.listCourses().flatMap((c) => (c.folder ? [c.folder] : [])));
	const patch: Partial<Omit<CourseRecord, "id" | "createdAt">> = {
		language: opts?.language ?? courseLanguage(created),
		...(folder !== undefined ? { folder } : {}),
		...(opts?.examDate !== undefined ? { examDate: opts.examDate } : {}),
		...(opts?.pace !== undefined ? { pace: opts.pace } : {}),
	};
	return stores.courseStore.updateCourse(created.id, patch) ?? created;
}

/** Persist whether the course's onboarding wizard is complete (syncs across devices). */
export function setCourseOnboardingCompleted(courseId: string, completed: boolean): CourseRecord | null {
	return stores.courseStore.updateCourse(courseId, { onboardingCompleted: completed });
}

/** Discard a pending skill-map draft (e.g. when cancelling a re-draft on an active course). */
export function discardCourseDraft(courseId: string): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (draftRuns().has(courseId)) return { ok: false, status: 409, error: "The skill map is still being drafted" };
	const updated = stores.courseStore.updateCourse(courseId, {
		draft: undefined,
		status: course.skills.length > 0 ? "active" : "new",
		error: undefined,
	})!;
	return { ok: true, value: updated };
}

/** Set a course's language: read by its next draft and stamped on the sessions started from it. */
export function setCourseLanguage(courseId: string, language: LessonLanguage): CourseRecord | null {
	return stores.courseStore.updateCourse(courseId, { language });
}

export function renameCourse(courseId: string, title: string): CourseRecord | null {
	return stores.courseStore.updateCourse(courseId, { title: title.trim() || "Untitled course" });
}

/** Set or clear (undefined) a course's default pace (fork addition, 2026-11-09 — core/pace.ts). Cleared = the global default. */
export function setCoursePace(courseId: string, pace: Pace | undefined): CourseRecord | null {
	return stores.courseStore.updateCourse(courseId, { pace });
}

/** Parse the PATCH body's `folder`: a valid name, or null (or blank text) to take the course out of its folder. */
export function parseFolderField(raw: unknown): { ok: true; folder: string | undefined } | { ok: false; error: string } {
	if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, folder: undefined };
	const name = normalizeFolderName(raw);
	return name ? { ok: true, folder: name } : { ok: false, error: `folder must be 1 to ${FOLDER_NAME_MAX} characters, or null` };
}

/** Put a course in a folder, or take it out (undefined). The name takes the spelling an existing folder already has
 *  (core/course-folders.ts), so two devices never make two folders of "2026 Høst" and "2026 høst". */
export function setCourseFolder(courseId: string, folder: string | undefined): CourseRecord | null {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return null;
	const named = folder === undefined ? undefined : canonicalFolderName(folder, stores.courseStore.listCourses().flatMap((c) => (c.folder ? [c.folder] : [])));
	return stores.courseStore.updateCourse(courseId, { folder: named });
}

/** Archive or unarchive a course. Unarchiving clears both fields so active JSON records stay clean. */
export function setCourseArchived(courseId: string, archived: boolean): CourseRecord | null {
	return stores.courseStore.updateCourse(
		courseId,
		archived ? { archived: true, archivedAt: new Date().toISOString() } : { archived: undefined, archivedAt: undefined },
	);
}

/** Rename a folder (every course in it moves, merging into a folder of the new name), remove it (its courses leave it;
 *  none is deleted), or archive/unarchive every course in it. Returns how many courses changed. */
export function changeCourseFolders(
	action:
		| { action: "rename"; from: string; to: string }
		| { action: "remove"; name: string }
		| { action: "archive"; name: string }
		| { action: "unarchive"; name: string },
): Result<{ changed: number }> {
	const courses = stores.courseStore.listCourses();
	if (action.action === "archive" || action.action === "unarchive") {
		const archived = action.action === "archive";
		const changes = archiveFolderChanges(courses, action.name, archived);
		const now = new Date().toISOString();
		for (const change of changes) {
			stores.courseStore.updateCourse(
				change.id,
				change.archived ? { archived: true, archivedAt: now } : { archived: undefined, archivedAt: undefined },
			);
		}
		return { ok: true, value: { changed: changes.length } };
	}
	const changes = action.action === "rename" ? renameFolderChanges(courses, action.from, action.to) : removeFolderChanges(courses, action.name);
	if (changes === null) return { ok: false, status: 400, error: `a folder name is 1 to ${FOLDER_NAME_MAX} characters` };
	for (const change of changes) stores.courseStore.updateCourse(change.id, { folder: change.folder });
	return { ok: true, value: { changed: changes.length } };
}

/** Parse the PATCH body's `examDate`: a real calendar date, or null to clear it. */
export function parseExamDateField(raw: unknown): { ok: true; date: string | undefined } | { ok: false; error: string } {
	if (raw === null || raw === "") return { ok: true, date: undefined };
	const date = parseExamDate(raw);
	return date ? { ok: true, date } : { ok: false, error: "examDate must be a date like 2026-12-12, or null" };
}

/** Set or clear a course's exam date (fork addition, 2026-11-13 — core/exam-plan.ts). */
export function setCourseExamDate(courseId: string, examDate: string | undefined): CourseRecord | null {
	return stores.courseStore.updateCourse(courseId, { examDate });
}

/** Parse the PATCH body's `weights`: { skillId: 0-3 | null }, null clearing a skill's entry. */
export function parseWeightsField(raw: unknown): { ok: true; weights: Record<string, number | null> } | { ok: false; error: string } {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "weights must be an object of skill id to 0-3 or null" };
	const out: Record<string, number | null> = {};
	for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
		if (value === null) out[id] = null;
		else if (parseWeightValue(value) !== null) out[id] = value as number;
		else return { ok: false, error: `the weight of ${id} must be 0, 1, 2, 3 or null` };
	}
	return { ok: true, weights: out };
}

/** The learner sets (or clears) skills' exam weights by hand; a hand edit survives a re-weigh. Only the course's own skills. */
export function setCourseSkillWeights(courseId: string, edits: Record<string, number | null>): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	const own = new Set(course.skills);
	const stranger = Object.keys(edits).find((id) => !own.has(id));
	if (stranger) return { ok: false, status: 400, error: `${stranger} is not a skill of this course` };
	const next: SkillWeights = { ...(sanitizeWeights(course.skillWeights) ?? {}) };
	for (const [id, value] of Object.entries(edits)) {
		if (value === null) delete next[id];
		else next[id] = { w: parseWeightValue(value)!, by: "learner" };
	}
	const updated = stores.courseStore.updateCourse(courseId, { skillWeights: Object.keys(next).length > 0 ? next : undefined })!;
	return { ok: true, value: updated };
}

/** Delete a course: its record and its material. Its skills stay in the
 *  graph (shared, with their history); its sessions stay, unlabelled. */
export function deleteCourse(courseId: string): boolean {
	if (!stores.courseStore.getCourse(courseId)) return false;
	const timer = autoWeighTimers().get(courseId);
	if (timer) clearTimeout(timer);
	autoWeighTimers().delete(courseId);
	autoWeighPending().delete(courseId);
	const termMapTimer = autoTermMapTimers().get(courseId);
	if (termMapTimer) clearTimeout(termMapTimer);
	autoTermMapTimers().delete(courseId);
	autoTermMapPending().delete(courseId);
	draftRuns().get(courseId)?.abort();
	weighRuns().get(courseId)?.abort();
	pathRuns().get(courseId)?.abort();
	abortCourseTermMapping(courseId);
	for (const m of stores.materialStore.list(courseId)) removeMaterial(courseId, m.id);
	stores.materialStore.removeAll(courseId);
	removeCourseLectureNotes(courseId);
	removeCoursePapers(courseId);
	return stores.courseStore.deleteCourse(courseId);
}

// ─── drafting ────────────────────────────────────────────────────────────────

const RUNS_KEY = Symbol.for("lh.courseDraftRuns");
function draftRuns(): Map<string, AbortController> {
	const g = globalThis as Record<symbol, Map<string, AbortController> | undefined>;
	g[RUNS_KEY] ??= new Map();
	return g[RUNS_KEY];
}

/** How many courses are being drafted right now (the idle check reads this). */
export function courseDraftCount(): number {
	return draftRuns().size;
}

/** Is a drafting run live for this course? */
export function courseDrafting(courseId: string): boolean {
	return draftRuns().has(courseId);
}

// ─── weighing by exams (owner, 2026-11-13 — agent/subagents/exam-weigher.ts) ─

const WEIGH_KEY = Symbol.for("lh.courseWeighRuns");
const AUTO_WEIGH_TIMERS_KEY = Symbol.for("lh.courseAutoWeighTimers");
const AUTO_WEIGH_PENDING_KEY = Symbol.for("lh.courseAutoWeighPending");
const AUTO_TERM_MAP_TIMERS_KEY = Symbol.for("lh.courseAutoTermMapTimers");
const AUTO_TERM_MAP_PENDING_KEY = Symbol.for("lh.courseAutoTermMapPending");

function autoTermMapTimers(): Map<string, ReturnType<typeof setTimeout>> {
	const g = globalThis as Record<symbol, Map<string, ReturnType<typeof setTimeout>> | undefined>;
	g[AUTO_TERM_MAP_TIMERS_KEY] ??= new Map();
	return g[AUTO_TERM_MAP_TIMERS_KEY];
}

function autoTermMapPending(): Set<string> {
	const g = globalThis as Record<symbol, Set<string> | undefined>;
	g[AUTO_TERM_MAP_PENDING_KEY] ??= new Set();
	return g[AUTO_TERM_MAP_PENDING_KEY];
}

function weighRuns(): Map<string, AbortController> {
	const g = globalThis as Record<symbol, Map<string, AbortController> | undefined>;
	g[WEIGH_KEY] ??= new Map();
	return g[WEIGH_KEY];
}

function autoWeighTimers(): Map<string, ReturnType<typeof setTimeout>> {
	const g = globalThis as Record<symbol, Map<string, ReturnType<typeof setTimeout>> | undefined>;
	g[AUTO_WEIGH_TIMERS_KEY] ??= new Map();
	return g[AUTO_WEIGH_TIMERS_KEY];
}

function autoWeighPending(): Set<string> {
	const g = globalThis as Record<symbol, Set<string> | undefined>;
	g[AUTO_WEIGH_PENDING_KEY] ??= new Set();
	return g[AUTO_WEIGH_PENDING_KEY];
}

/** How many weighing passes are running (the idle check reads this, so the Android shell does not rest the server mid-pass). */
export function courseWeighCount(): number {
	return weighRuns().size;
}

/** Is a weighing pass live for this course? */
export function courseWeighing(courseId: string): boolean {
	return weighRuns().has(courseId);
}

/** Fail-soft automatic exam weighing: coalesces rapid uploads and skips silently when no planner model is configured. */
export function scheduleAutoWeigh(courseId: string, opts?: { delayMs?: number }): boolean {
	const course = stores.courseStore.getCourse(courseId);
	if (!course || course.archived || course.status !== "active" || course.skills.length === 0) return false;
	if (listMaterials(courseId).length === 0) return false;
	if (!resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings())) return false;
	const timers = autoWeighTimers();
	const prev = timers.get(courseId);
	if (prev) clearTimeout(prev);
	timers.delete(courseId);
	const trigger = () => {
		timers.delete(courseId);
		const fresh = stores.courseStore.getCourse(courseId);
		if (!fresh || fresh.archived || fresh.status !== "active" || fresh.skills.length === 0) return;
		if (listMaterials(courseId).length === 0) return;
		if (!resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings())) return;
		if (weighRuns().has(courseId)) {
			autoWeighPending().add(courseId);
			return;
		}
		startCourseWeighing(courseId);
	};
	const delay = opts?.delayMs ?? 350;
	if (delay <= 0) {
		trigger();
		return true;
	}
	const timer = setTimeout(trigger, delay);
	if (typeof timer.unref === "function") timer.unref();
	timers.set(courseId, timer);
	return true;
}

/** Start the "Weigh by exams" pass. Returns at once; the run writes the weights on the record and announces it. */
export function startCourseWeighing(courseId: string): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (course.skills.length === 0) return { ok: false, status: 400, error: "Approve the skill map first" };
	if (weighRuns().has(courseId)) return { ok: false, status: 409, error: "The skills are already being weighed" };
	if (listMaterials(courseId).length === 0) return { ok: false, status: 400, error: "Add the curriculum first (past exams count most)" };
	const controller = new AbortController();
	weighRuns().set(courseId, controller);
	const updated = stores.courseStore.updateCourse(courseId, { weightsError: undefined })!;
	void runWeigh(courseId, controller).finally(() => {
		weighRuns().delete(courseId);
		if (autoWeighPending().delete(courseId)) {
			const fresh = stores.courseStore.getCourse(courseId);
			if (fresh && fresh.status === "active" && fresh.skills.length > 0 && listMaterials(courseId).length > 0) {
				startCourseWeighing(courseId);
			}
		}
	});
	return { ok: true, value: updated };
}

async function runWeigh(courseId: string, controller: AbortController): Promise<void> {
	const settle = (patch: Partial<CourseRecord>) => {
		if (stores.courseStore.getCourse(courseId)) stores.courseStore.updateCourse(courseId, patch);
	};
	try {
		await waitForMaterials(courseId);
		const course = stores.courseStore.getCourse(courseId);
		if (!course || controller.signal.aborted) return;
		const spec = resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings());
		if (!spec) {
			settle({ weightsError: "No model is configured for the course planner (Settings → Models and agent: the strong slot or a Course planner override)" });
			return;
		}
		const materials = listMaterials(courseId);
		const materialsSection = `<curriculum>\n${materials.map((m) => materialBlock(m, stores.materialStore.filePath(courseId, m))).join("\n\n")}\n</curriculum>`;
		const ctx = readContext();
		const skills = course.skills
			.map((id) => ctx.skills.get(id))
			.filter((s): s is Skill => s !== undefined)
			.map((s) => ({ id: s.id, name: s.name, statement: s.statement }));
		const result = await weighCourse(
			{ title: course.title, materialsSection, skills, language: courseLanguage(course) },
			{
				engine: piEngineForSpec(spec),
				signal: controller.signal,
				tools: materialTools({ chatId: courseId, store: stores.materialStore }),
				onStep: () => {},
				courseId,
			},
		);
		const fresh = stores.courseStore.getCourse(courseId);
		if (!fresh) return; // deleted mid-run
		// a hand edit made while the pass ran (or before it) stays: the pass only fills in the model's weights
		const merged = mergeModelWeights(sanitizeWeights(fresh.skillWeights), result.weights, fresh.skills);
		settle({ skillWeights: merged, weightsSummary: result.summary, weightsAt: new Date().toISOString(), pastExams: result.pastExams, weightsError: undefined });
	} catch (err) {
		if (controller.signal.aborted) return;
		settle({ weightsError: err instanceof Error ? err.message : String(err) });
	}
}

// ─── the learning path (2026-12-21, core/learning-path.ts, agent/subagents/path-planner.ts) ─

/** A Path sheet edit (PATCH /api/courses/[id]/path). `mode: null` clears the learner's choice (the automatic default
 *  applies again: Undo of a first choice); `tracks: null` drops the prediction. */
export interface LearningPathPatch {
	mode?: OrderMode | null;
	pinned?: string[];
	tracks?: LearningTrack[] | null;
	summary?: string | null;
}

/** The body of PATCH /api/courses/[id]/path, read loosely; an error names the first bad field. */
export function parseLearningPathPatch(raw: unknown): { ok: true; patch: LearningPathPatch } | { ok: false; error: string } {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "Send a JSON object" };
	const body = raw as Record<string, unknown>;
	const patch: LearningPathPatch = {};
	if ("mode" in body) {
		if (body.mode !== null && body.mode !== "path" && body.mode !== "exam") return { ok: false, error: "mode must be \"path\", \"exam\" or null" };
		patch.mode = body.mode;
	}
	if ("pinned" in body) {
		if (!Array.isArray(body.pinned) || !body.pinned.every((id) => typeof id === "string")) return { ok: false, error: "pinned must be a list of skill ids" };
		patch.pinned = body.pinned as string[];
	}
	if ("tracks" in body) {
		if (body.tracks === null) patch.tracks = null;
		else if (
			!Array.isArray(body.tracks) ||
			!body.tracks.every(
				(t) => typeof t === "object" && t !== null && typeof (t as { label?: unknown }).label === "string" && Array.isArray((t as { skillIds?: unknown }).skillIds) && ((t as { skillIds: unknown[] }).skillIds).every((id) => typeof id === "string"),
			)
		) return { ok: false, error: "tracks must be a list of { label, skillIds } or null" };
		else patch.tracks = body.tracks as LearningTrack[];
	}
	if ("summary" in body) {
		if (body.summary !== null && typeof body.summary !== "string") return { ok: false, error: "summary must be text or null" };
		patch.summary = body.summary;
	}
	return { ok: true, patch };
}

/** The course's stored path, cleaned, or an empty one. */
function storedPath(course: CourseRecord, now: string): LearningPath {
	return sanitizeLearningPath(course.learningPath, course.skills, now) ?? { pinned: [], updatedAt: now };
}

/** The learner changes the mode, the pinned queue or the tracks. Only the course's own skills. */
export function setCourseLearningPath(courseId: string, patch: LearningPathPatch): Result<LearningPath> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	const own = new Set(course.skills);
	const named = [...(patch.pinned ?? []), ...(patch.tracks ?? []).flatMap((t) => t.skillIds)];
	const stranger = named.find((id) => !own.has(id));
	if (stranger) return { ok: false, status: 400, error: `${stranger} is not a skill of this course` };
	const now = new Date().toISOString();
	const prev = storedPath(course, now);
	const merged: Record<string, unknown> = { ...prev, updatedAt: now };
	if (patch.mode !== undefined) merged.mode = patch.mode ?? undefined;
	if (patch.pinned !== undefined) merged.pinned = patch.pinned;
	if (patch.tracks !== undefined) merged.tracks = patch.tracks ?? undefined;
	if (patch.summary !== undefined) merged.summary = patch.summary ?? undefined;
	const next = sanitizeLearningPath(merged, course.skills, now)!;
	stores.courseStore.updateCourse(courseId, { learningPath: next });
	return { ok: true, value: next };
}

/** Run the path planner ("Follow my course", "Re-predict"): waits for it, stores the result and returns it with the path
 *  it replaced (the client's Undo sends that back through setCourseLearningPath). New pins go first; earlier pins the
 *  planner did not pick stay after them. */
export async function planCoursePath(
	courseId: string,
	opts: { prompt?: string; lectureNoteIds?: string[]; predictOnly?: boolean; /** The app's own pass, not the learner's: noted, so it happens once. */ auto?: boolean },
): Promise<Result<{ learningPath: LearningPath; previous: LearningPath }>> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (course.skills.length === 0) return { ok: false, status: 400, error: "Approve the skill map first" };
	if (pathRuns().has(courseId)) return { ok: false, status: 409, error: "The learning path is already being planned" };
	const spec = resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings());
	if (!spec) return { ok: false, status: 400, error: "No model is configured for the course planner (Settings → Models and agent: the strong slot or a Course planner override)" };
	const controller = new AbortController();
	pathRuns().set(courseId, controller);
	stores.courseStore.updateCourse(courseId, {});
	const prompt = opts.prompt?.trim().slice(0, MAX_PATH_TEXT);
	try {
		const ctx = readContext();
		const p = partitionOf(course, ctx);
		const previous = storedPath(course, course.updatedAt);
		const lessons = (ctx.byCourse.get(courseId) ?? []).filter((e) => e.outcome === "finished").sort((a, b) => b.at - a.at);
		const recentlyLearned = [...new Set(lessons.map((e) => e.skillId))].filter((id) => p.order.includes(id)).slice(0, 5);
		const planned = await planLearningPath(
			{
				title: course.title,
				language: courseLanguage(course),
				skills: p.order.map((id) => {
					const s = ctx.skills.get(id)!;
					return { id, name: s.name, statement: s.statement, requires: s.requires.filter((r) => p.order.includes(r)), learned: p.states.get(id)?.learned ?? false };
				}),
				pinned: previous.pinned,
				recentlyLearned,
				...(prompt ? { prompt } : {}),
				...(opts.lectureNoteIds && opts.lectureNoteIds.length > 0 ? { lectureNotes: lectureNoteDigests(courseId, opts.lectureNoteIds) } : {}),
				...(opts.predictOnly ? { predictOnly: true } : {}),
			},
			{
				engine: piEngineForSpec(spec),
				signal: controller.signal,
				tools: materialTools({ chatId: courseId, store: stores.materialStore }),
				onStep: () => {},
				courseId,
			},
		);
		const fresh = stores.courseStore.getCourse(courseId);
		if (!fresh) return { ok: false, status: 404, error: "Unknown course" };
		const now = new Date().toISOString();
		// the learner may have pinned while the pass ran: read the queue again
		const current = storedPath(fresh, now);
		const pinned = [...planned.pinned, ...current.pinned.filter((id) => !planned.pinned.includes(id))];
		const learningPath = sanitizeLearningPath(
			{ ...current, pinned, tracks: planned.tracks, summary: planned.summary, ...(prompt ? { sourceNote: prompt } : {}), error: undefined, updatedAt: now, ...(opts.auto ? { autoPlannedAt: now } : {}) },
			fresh.skills,
			now,
		)!;
		stores.courseStore.updateCourse(courseId, { learningPath: learningPath });
		return { ok: true, value: { learningPath, previous } };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		const fresh = stores.courseStore.getCourse(courseId);
		if (fresh && !controller.signal.aborted) {
			const now = new Date().toISOString();
			stores.courseStore.updateCourse(courseId, { learningPath: { ...storedPath(fresh, now), error: message.slice(0, MAX_PATH_TEXT), updatedAt: now, ...(opts.auto ? { autoPlannedAt: now } : {}) } });
		}
		return { ok: false, status: 502, error: message };
	} finally {
		pathRuns().delete(courseId);
	}
}

/** After an approval: predict the tracks in the background (no pins), when a planner model is configured. Fail-soft. */
export function scheduleAutoPathPlan(courseId: string): boolean {
	const course = stores.courseStore.getCourse(courseId);
	if (!course || course.archived || course.status !== "active" || course.skills.length === 0) return false;
	if (!resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings())) return false;
	if (pathRuns().has(courseId)) return false;
	void planCoursePath(courseId, { predictOnly: true, auto: true }).catch(() => {});
	return true;
}

/** The course page was opened: sort the course into units in the background if that never happened (core/learning-path.ts
 *  wantsUnits). Without a planner model nothing is noted, so it starts once there is one. */
export function ensureCourseUnits(courseId: string): boolean {
	const course = stores.courseStore.getCourse(courseId);
	return course !== null && course !== undefined && wantsUnits(course) && scheduleAutoPathPlan(courseId);
}

/** A course left "drafting" by a run that no longer exists (the process
 *  restarted or crashed mid-draft — the status is on disk, the run only in
 *  memory) would spin forever with its Draft button disabled. Settle it
 *  the way a failed draft settles, and say what happened. */
function healOrphanDraft(course: CourseRecord): CourseRecord {
	if (course.status !== "drafting" || draftRuns().has(course.id)) return course;
	return (
		stores.courseStore.updateCourse(course.id, {
			status: course.skills.length > 0 ? "active" : course.draft ? "draft" : "error",
			error: "Drafting was interrupted (the app restarted) — draft again.",
		}) ?? course
	);
}

/** Start drafting (or re-drafting with the owner's feedback). Returns at
 *  once; the run parks its draft on the record and announces it. */
export function startCourseDraft(courseId: string, feedback?: string): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (draftRuns().has(courseId)) return { ok: false, status: 409, error: "The skill map is already being drafted" };
	if (listMaterials(courseId).length === 0) return { ok: false, status: 400, error: "Add the curriculum first (PDFs, notes or links)" };
	const changeRequest = feedback?.trim();
	if (changeRequest && !course.draft) return { ok: false, status: 400, error: "There is no draft to change — draft the skill map first" };
	const controller = new AbortController();
	draftRuns().set(courseId, controller);
	const updated = stores.courseStore.updateCourse(courseId, { status: "drafting", error: undefined })!;
	void runDraft(courseId, changeRequest || undefined, controller).finally(() => draftRuns().delete(courseId));
	return { ok: true, value: updated };
}

async function runDraft(courseId: string, feedback: string | undefined, controller: AbortController): Promise<void> {
	const startedAt = Date.now();
	const steps: ReturnType<typeof callUsage>[] = [];
	let model = "unknown";
	const settle = (patch: Partial<CourseRecord>) => {
		const current = stores.courseStore.getCourse(courseId);
		if (!current) return; // deleted mid-run
		const usage = steps.length > 0
			? [...(current.drafts ?? []), { startedAt, at: new Date().toISOString(), durationMs: Date.now() - startedAt, planner: { model, steps } }]
			: current.drafts;
		stores.courseStore.updateCourse(courseId, { ...patch, ...(usage ? { drafts: usage } : {}) });
	};
	try {
		await waitForMaterials(courseId);
		const course = stores.courseStore.getCourse(courseId);
		if (!course || controller.signal.aborted) return;
		const spec = resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings());
		if (!spec) {
			settle({ status: course.skills.length > 0 ? "active" : "error", error: "No model is configured for the course planner (Settings → Models and agent: the strong slot or a Course planner override)" });
			return;
		}
		const materials = listMaterials(courseId);
		const materialsSection = `<curriculum>\n${materials
			.map((m) => materialBlock(m, stores.materialStore.filePath(courseId, m)))
			.join("\n\n")}\n</curriculum>`;
		const ctx = readContext();
		const approved = course.skills
			.map((id) => ctx.skills.get(id))
			.filter((s): s is Skill => s !== undefined)
			.map((s) => ({ id: s.id, name: s.name, statement: s.statement }));
		const tools: Record<string, AgentTool<any>> = {
			...materialTools({ chatId: courseId, store: stores.materialStore }),
			...plannerGraphTools({ chatStore: stores.chatStore, graphStore: stores.graphStore }),
		};
		// The planner's model requests pass the process-wide worker-request admission (agent/worker-request-admission.ts),
		// the one background-LLM pool: no wrapper of its own.
		const result = await draftCourse(
			{
				title: course.title,
				materials: materials.map((m) => ({ id: m.id, name: m.name })),
				materialsSection,
				...(feedback && course.draft ? { previous: { draft: course.draft, feedback } } : {}),
				...(approved.length > 0 ? { approved } : {}),
				language: courseLanguage(course),
				// the class glossary (WP5): the planner maps its core terms when it has any
				glossary: coverageGlossary(courseId),
			},
			{
				engine: piEngineForSpec(spec),
				signal: controller.signal,
				checkContext: () => checkContext(),
				tools,
				courseId,
				onStep: (usage, m) => {
					model = m;
					steps.push(callUsage(usage));
				},
			},
		);
		// WP5: a re-draft keeps the class's earlier vocabulary decisions (carried into the proposal the student reviews)
		const glossaryNow = coverageGlossary(courseId);
		const before = readCourseCoverage(stores.courseStore.getCourse(courseId)?.coverage);
		const coverage =
			before && (result.coverage || hasCoreEntries(glossaryNow))
				? {
						dropped: result.coverage?.dropped ?? [],
						incomplete: result.coverage?.incomplete ?? (glossaryNow?.incomplete ?? []).map((m) => m.name),
						shown: result.coverage?.shown ?? { full: 0, names: 0, omitted: 0 },
						...carryForward(before, result.coverage, result.skills, glossaryNow),
						// the carry is advice for the page: approval carries again if the approved map changes (review 2, finding 7)
						...carriedStamp(before),
					}
				: result.coverage;
		const draft: CourseDraft = {
			createdAt: new Date().toISOString(),
			summary: result.summary,
			...(feedback ? { feedback } : {}),
			skills: result.skills,
			...(coverage ? { coverage } : {}),
		};
		const fresh = stores.courseStore.getCourse(courseId);
		settle({ status: (fresh?.skills.length ?? 0) > 0 ? "active" : "draft", draft, error: undefined });
	} catch (err) {
		if (controller.signal.aborted) return;
		const current = stores.courseStore.getCourse(courseId);
		settle({
			status: (current?.skills.length ?? 0) > 0 ? "active" : current?.draft ? "draft" : "error",
			error: err instanceof Error ? err.message : String(err),
		});
	}
}

// ─── approval (the skills ledger's ONLY writer) ──────────────────────────────

/** A draft of the shape approval reads: an object whose skills each have a key, a name, a statement and their lists. */
function readableDraft(draft: unknown): draft is CourseDraft {
	if (!draft || typeof draft !== "object" || Array.isArray(draft)) return false;
	const skills = (draft as { skills?: unknown }).skills;
	return (
		Array.isArray(skills) &&
		skills.every((s) => {
			const r = s as Record<string, unknown> | null;
			return !!r && typeof r === "object" && typeof r.key === "string" && typeof r.name === "string" && typeof r.statement === "string" && Array.isArray(r.requires) && Array.isArray(r.restsOn) && (r.reuse === undefined || typeof r.reuse === "string");
		})
	);
}

/** Approve the pending draft. When the class glossary has core terms NOW (WP5, ported 2026-12-03), core terms with no
 *  decision stay unassigned (never refused), unless `leaveUnassigned` (the student's explicit "leave N terms unassigned") makes each one excluded with
 *  the reason "left out at approval". The class's earlier decisions are carried forward (core/vocabulary-items.ts
 *  carryForward) and the ones that could not be kept are listed on the page. A class whose glossary has no core term
 *  approves as before, its stored mapping (if any) only cleared of skills no longer in the map. */
export function approveCourse(courseId: string, opts: { leaveUnassigned?: boolean } = {}): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (draftRuns().has(courseId)) return { ok: false, status: 409, error: "The skill map is still being drafted" };
	if (!course.draft) return { ok: false, status: 409, error: "There is no draft to approve" };
	// a synced or hand-edited draft of the wrong shape is refused, never a thrown request (WP5 review 3)
	if (!readableDraft(course.draft)) return { ok: false, status: 422, error: "The draft cannot be read — ask for changes to re-draft it" };
	const ctx = checkContext();
	const problems = draftProblems(course.draft.skills, ctx);
	if (problems.length > 0) {
		return { ok: false, status: 422, error: `The draft no longer fits the graph — ask for changes to re-draft it: ${problems.join("; ")}` };
	}
	// refused BEFORE anything is written (no silent drop in either direction); the vocabulary part never throws out of
	// approval (WP5 review 3): a proposal that cannot be read refuses it
	// the draft's vocabulary proposal must be readable; unassigned core terms never block approval (owner, 2026-12-03):
	// they stay unassigned, shown on the course page
	try {
		draftUnassigned(course);
	} catch {
		return { ok: false, status: 409, error: "The draft's vocabulary mapping could not be read — ask for changes to re-draft it" };
	}
	const now = new Date().toISOString();
	const mint = () => `sk_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
	const { lines, skillIds, idOf } = approveDraft(course.draft, ctx, mint, now);
	let coverage = readCourseCoverage(course.coverage);
	const glossary = coverageGlossary(courseId);
	if (hasCoreEntries(glossary)) {
		let proposal: ReturnType<typeof approvalProposal>;
		try {
			proposal = approvalProposal(course, glossary);
		} catch {
			return { ok: false, status: 409, error: "The draft's vocabulary mapping could not be read — ask for changes to re-draft it" };
		}
		const approved = approveCoverage(proposal, (key) => idOf[key], glossary, opts.leaveUnassigned ? leftAtApprovalReason(courseLanguage(course)) : null, now, { keepUnresolved: true });
		if (!approved.ok) return { ok: false, status: 409, error: `Core terms are unassigned: ${approved.unassigned.map((e) => e.term).join(", ")}` };
		coverage = approved.coverage;
	}
	// no stale skill id stays in a stored mapping after an approval
	if (coverage) {
		const pruned = pruneStaleSkills(coverage, new Set(skillIds));
		const displaced = [...(coverage.displaced ?? []), ...pruned.displaced];
		coverage = { ...coverage, ...pruned.mapping, updatedAt: now, ...(displaced.length > 0 ? { displaced } : {}) };
	}
	stores.skillStore.appendSkillLines(lines);
	const updated = stores.courseStore.updateCourse(courseId, { skills: skillIds, draft: undefined, status: "active", error: undefined, ...(coverage ? { coverage } : {}) })!;
	return { ok: true, value: updated };
}

/** Fail-soft automatic term mapping: coalesces digest completions and skips silently when unconfigured or nothing is unassigned. */
export function scheduleAutoTermMap(courseId: string, opts?: { delayMs?: number }): boolean {
	const course = stores.courseStore.getCourse(courseId);
	if (!course || course.archived || course.status !== "active" || course.skills.length === 0) return false;
	if (draftRuns().has(courseId)) return false;
	if (!resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings())) return false;
	if (!hasUnassignedCoreTerms(course)) return false;
	const timers = autoTermMapTimers();
	const prev = timers.get(courseId);
	if (prev) clearTimeout(prev);
	timers.delete(courseId);
	const trigger = () => {
		timers.delete(courseId);
		const fresh = stores.courseStore.getCourse(courseId);
		if (!fresh || fresh.archived || fresh.status !== "active" || fresh.skills.length === 0) return;
		if (draftRuns().has(courseId)) return;
		if (!resolveRoleSpec("coursePlanner", stores.settingsStore.readSettings())) return;
		if (!hasUnassignedCoreTerms(fresh)) return;
		if (courseTermMapping(courseId)) {
			autoTermMapPending().add(courseId);
			return;
		}
		startCourseTermMapping(courseId, courseLanguage(fresh), "approved", {
			onFinish: () => {
				if (autoTermMapPending().delete(courseId)) scheduleAutoTermMap(courseId, { delayMs: 0 });
			},
		});
	};
	const delay = opts?.delayMs ?? 350;
	if (delay <= 0) {
		trigger();
		return true;
	}
	const timer = setTimeout(trigger, delay);
	if (typeof timer.unref === "function") timer.unref();
	timers.set(courseId, timer);
	return true;
}

const DIGEST_HOOK_KEY = Symbol.for("lh.courseAutoTermMapDigestHook");
const gHook = globalThis as Record<symbol, boolean | undefined>;
if (!gHook[DIGEST_HOOK_KEY]) {
	gHook[DIGEST_HOOK_KEY] = true;
	onDigestBatchComplete((ownerId) => {
		scheduleAutoTermMap(ownerId);
	});
}

/** "Map the class's terms" (WP5): the planner's mapping-only pass on the approved map, or on the pending draft
 *  (`target`), in the class's language. It only adds assignments for terms with no decision; its exclusions and links
 *  become suggestions. Returns at once (server/course-coverage.ts). */
export function startCourseTermMap(courseId: string, target: "approved" | "draft" = "approved"): Result<CourseRecord> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (draftRuns().has(courseId)) return { ok: false, status: 409, error: "The skill map is being drafted" };
	return startCourseTermMapping(courseId, courseLanguage(course), target);
}

// ─── sessions from a course ──────────────────────────────────────────────────

function sessionSkill(id: string, ctx: ReadContext): SessionSkill {
	const skill = ctx.skills.get(id)!;
	const state = ctx.skillStates.get(id);
	return {
		id,
		name: skill.name,
		statement: skill.statement,
		understanding: state ? understandingOf(state) : 0,
		learned: state !== undefined,
		known: state !== undefined && isKnown(state),
		needsReview: state !== undefined && needsReview(state, ctx.now),
		...(ctx.notes.get(id) ? { note: ctx.notes.get(id)!.summary } : {}),
	};
}

/** What each concluded problem of a course practice, review or check session did to its skills' understanding
 *  (owner, 2026-11-13): the memory model folded over every course's evidence before the problem and with it. Null for
 *  any other session. */
export function ratingChanges(chatId: string): RatingChange[] | null {
	const record = stores.chatStore.getChat(chatId);
	const link = record?.course;
	if (!record || !link || link.mode === "learn" || link.mode === "placement") return null;
	const ctx = readContext();
	const requiresOf = (id: string) => ctx.skills.get(id)?.requires ?? [];
	const all = [...ctx.byCourse.values()].flat();
	const own = skillEventsOf(record.messages, link);
	const clean = new Set<string>();
	for (const m of record.messages) {
		const r = m as { role?: string; toolCallId?: string; isError?: boolean };
		if (r.role === "toolResult" && !r.isError && r.toolCallId) clean.add(r.toolCallId);
	}
	const out: RatingChange[] = [];
	for (const m of record.messages) {
		if ((m as { role?: string }).role !== "assistant") continue;
		const at = (m as { timestamp: number }).timestamp;
		for (const block of (m as unknown as { content: Array<{ type: string; id?: string; name?: string }> }).content) {
			if (block.type !== "toolCall" || block.name !== "conclude" || !block.id || !clean.has(block.id)) continue;
			const ids = [...new Set(own.filter((e) => e.at === at).map((e) => e.skillId))];
			if (ids.length === 0) continue;
			const before = foldSkills(all.filter((e) => e.at < at), requiresOf);
			const after = foldSkills(all.filter((e) => e.at <= at), requiresOf);
			out.push({
				callId: block.id,
				skills: ids.map((id) => {
					const b = before.get(id);
					const a = after.get(id);
					return {
						id,
						name: ctx.skills.get(id)?.name ?? id,
						before: b ? understandingOf(b) : 0,
						after: a ? understandingOf(a) : 0,
						reviewAt: a ? new Date(reviewAt(a)).toISOString() : null,
					};
				}),
			});
		}
	}
	return out;
}

/** The ending of a course session (GET /api/chats/[id]/session-result; owner, 2026-12-22, E4): what it did to its skills,
 *  how its problems went, what a placement found, and the one next step (F4). Null when the chat has no course. */
export function sessionResult(chatId: string): SessionResult | null {
	const record = stores.chatStore.getChat(chatId);
	const link = record?.course;
	const course = link && stores.courseStore.getCourse(link.courseId);
	if (!record || !link || !course) return null;
	const ctx = readContext();
	const finish = sessionFinishOf(record.messages);
	const p = partitionOf(course, ctx);
	const own = new Set(link.skillIds);
	const lesson = examPlanOf(course, p, ctx).nextUp.find((id) => link.mode !== "learn" || !own.has(id));
	const toLesson = lesson ? { kind: "lesson" as const, skill: { id: lesson, name: ctx.skills.get(lesson)?.name ?? lesson } } : null;
	const toReview = p.review.length > 0 ? { kind: "review" as const, due: p.review.length } : null;
	const base = {
		courseId: course.id,
		courseTitle: course.title,
		mode: link.mode,
		finished: finish !== null,
		summary: finishSummaryOf(record.messages)?.summary ?? null,
		next: (link.mode === "learn" ? (toLesson ?? toReview) : (toReview ?? toLesson)) ?? { kind: "course" as const },
	};
	const nameOf = (id: string) => ctx.skills.get(id)?.name ?? id;
	if (link.mode === "learn") {
		const requiresOf = (id: string) => ctx.skills.get(id)?.requires ?? [];
		const before = finish ? foldSkills([...ctx.byCourse.values()].flat().filter((e) => e.at < finish.at), requiresOf) : ctx.skillStates;
		return {
			...base,
			skills: link.skillIds.filter((id) => ctx.skills.has(id)).map((id) => {
				const was = before.get(id);
				const is = ctx.skillStates.get(id);
				return { id, name: nameOf(id), before: was ? understandingOf(was) : 0, after: is ? understandingOf(is) : 0, reviewAt: is ? new Date(reviewAt(is)).toISOString() : null };
			}),
			// what the lesson covered of the skill's core terms (WP5), as its clean finish recorded it; only a class with a
			// vocabulary mapping has one
			...((c) => (c ? { coverage: c } : {}))(course.coverage ? lessonCoverage(record.messages, courseLanguage(course)) : undefined),
		};
	}
	if (link.mode === "placement") {
		const skills = link.skillIds.filter((id) => ctx.skills.has(id));
		// the priority only orders what is asked next, which is over
		const found = placementProgressOf(record.messages, skills.map((id) => ({ id, name: nameOf(id), requires: ctx.skills.get(id)?.requires ?? [], priority: 1 })));
		const solid = (id: string) => found.credited.has(id) || ["easy", "good"].includes(found.directGrades.get(id) ?? "");
		return {
			...base,
			skills: [],
			placement: {
				solid: skills.filter(solid).map(nameOf),
				notYet: skills.filter((id) => found.directGrades.has(id) && !solid(id)).map(nameOf),
				untested: skills.filter((id) => !found.covered.has(id)).map(nameOf),
			},
		};
	}
	const changes = new Map<string, SessionSkillChange>();
	for (const change of ratingChanges(chatId) ?? []) {
		for (const s of change.skills) changes.set(s.id, { ...s, before: changes.get(s.id)?.before ?? s.before });
	}
	const outcomes = concludedOutcomes(record.messages);
	return {
		...base,
		skills: [...changes.values()],
		problems: {
			total: outcomes.length,
			solved: outcomes.filter((o) => o === "solved").length,
			hinted: outcomes.filter((o) => o === "solvedWithHints").length,
			unsolved: outcomes.filter((o) => o !== "solved" && o !== "solvedWithHints").length,
		},
	};
}

/** A random order of `ids` (Fisher-Yates); a copy, never the input. */
export function shuffled<T>(ids: readonly T[], random: () => number = Math.random): T[] {
	const out = [...ids];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[out[i], out[j]] = [out[j]!, out[i]!];
	}
	return out;
}

/** Create a session from a course (docs/courses.md §4). The client sends
 *  `prompt` as the first learner message. */
export function createCourseSession(
	courseId: string,
	mode: CourseMode,
	skillId?: string,
	/** The Learn dialog's pick (fork addition, 2026-11-09): this session's pace. Else the course's, else the global default. */
	pace?: Pace,
	/** A chosen set to practice (2026-11-14): any course skills, known ones too (no hard locks since 2026-12-21). */
	skillIds?: readonly string[],
	/** A placement RETEST (2026-11-16): only skills not learned yet or learned and due or fading before the exam. */
	retest = false,
	/** The time given (minutes), the most skills a review takes, a mixed session, and the size of its problems. */
	opts: { minutes?: number; size?: number; mixed?: boolean; difficulty?: Difficulty } = {},
): Result<{ id: string; title: string; prompt: string }> {
	const course = stores.courseStore.getCourse(courseId);
	if (!course) return { ok: false, status: 404, error: "Unknown course" };
	if (course.skills.length === 0) return { ok: false, status: 409, error: "Approve the course's skill map first" };
	const ctx = readContext();
	const p = partitionOf(course, ctx);
	if (skillId !== undefined && !p.order.includes(skillId)) return { ok: false, status: 400, error: "That skill is not in this course" };
	if (opts.mixed && mode !== "practice") return { ok: false, status: 400, error: "mixed is only for practice" };
	const difficulty = opts.difficulty ?? (opts.mixed ? mixedDifficulty(opts.minutes ?? 45) : defaultDifficulty());
	if (retest && mode !== "placement") return { ok: false, status: 400, error: "retest is only for the placement test" };
	let chosen: string[] | undefined;
	if (skillIds !== undefined) {
		if (mode !== "practice") return { ok: false, status: 400, error: "skillIds is only for practice" };
		chosen = [...new Set(skillIds)];
		if (chosen.length === 0) return { ok: false, status: 400, error: "Choose at least one skill to practice" };
		if (chosen.some((id) => !p.order.includes(id))) return { ok: false, status: 400, error: "A chosen skill is not in this course" };
		// no hard locks (2026-12-21): a skill that builds on unlearned prerequisites can be practiced anytime
	}
	let ids: string[];
	switch (mode) {
		case "learn":
			if (skillId === undefined) return { ok: false, status: 400, error: "Learn needs a skill" };
			ids = [skillId];
			break;
		case "practice":
			// "Practice all" practices what is learned but not known yet
			// "Practice all" mixes its order (owner, 2026-11-13): practice that interleaves skills holds better than a block
			// a chosen set (any learned or next-up skill) is mixed the same way
			ids = chosen !== undefined ? shuffled(chosen) : skillId !== undefined ? [skillId] : opts.mixed ? mixedSkills(course, p, ctx) : shuffled(p.learning.length > 0 || opts.minutes === undefined ? p.learning : p.known);
			// a session with a set length takes what fits in it
			if (opts.minutes !== undefined && !opts.mixed && chosen === undefined) ids = ids.slice(0, Math.max(1, Math.round(opts.minutes / reviewMinutesOf(ctx, difficulty))));
			if (ids.length === 0) return { ok: false, status: 409, error: "Nothing to practice yet — finish a lesson first" };
			break;
		case "review":
			// one session's worth: the weakest, the stalest, a morale skill;
			// the rest stay due for the next session
			ids = pickReviewSkills(p, opts.size, examReviewScoreOf(course, p, ctx), ctx.now);
			if (ids.length === 0) return { ok: false, status: 409, error: "Nothing needs review right now" };
			break;
		case "placement":
			if (retest) {
				// a retest asks only about what is not learned or needs review (owner, 2026-11-16)
				if (!p.order.some((id) => p.states.get(id)?.learned)) return { ok: false, status: 409, error: "Nothing to retest yet — take the placement test or finish a lesson first" };
				ids = retestSkills(p);
				if (ids.length === 0) return { ok: false, status: 409, error: "Nothing to retest — every skill is held well" };
				break;
			}
			// skills already had from another course get their own context
			// check — the placement test does not spend questions on them
			ids = p.order.filter((id) => !p.contextCheck.includes(id));
			if (ids.length === 0) return { ok: false, status: 409, error: "Every skill is already known from another course — use the context checks" };
			break;
		case "check":
			if (skillId === undefined) return { ok: false, status: 400, error: "A context check needs a skill" };
			if (!ctx.skillStates.has(skillId)) return { ok: false, status: 409, error: "Learn this skill first — a context check is for skills you already have" };
			ids = [skillId];
			break;
	}
	const idSet = new Set(ids);
	const placementWeights = mode === "placement" ? sanitizeWeights(course.skillWeights) : undefined;
	const placementPriorities = placementWeights ? priorities(ids, (id) => ctx.skills.get(id)?.requires ?? [], placementWeights) : undefined;
	const skills = ids.map((id) => {
		const base = sessionSkill(id, ctx);
		if (mode !== "placement") return base;
		const requires = (ctx.skills.get(id)?.requires ?? []).filter((r) => idSet.has(r));
		return {
			...base,
			...(requires.length > 0 ? { requires } : {}),
			...(placementPriorities ? { priority: placementPriorities.get(id) } : {}),
		};
	});
	const background =
		mode === "learn" ? (ctx.skills.get(ids[0]!)?.requires ?? []).filter((r) => ctx.skills.has(r)).map((r) => sessionSkill(r, ctx)) : [];
	const learnChats = learnChatsBySkill();
	const propIds = [...new Set(ids.flatMap((id) => skillPropositionIds(ctx.skills.get(id)!, ctx, learnChats)))].slice(0, 64);
	const byId = new Map(ctx.graph.nodes.map((n) => [n.id, n]));
	const picked = propIds.map((id) => byId.get(id)!).filter(Boolean);
	const chains = chainsForSelection(picked, ctx.graph.chains).map((c) => formatChainLine(c, Object.fromEntries(byId)));
	// WP5: the vocabulary items this session is listed (and, for Learn, owes) are fixed now and stored with it
	const vocabSkill = mode === "learn" || (mode === "practice" && ids.length === 1) ? ids[0] : undefined;
	const listed = vocabSkill ? listedVocabularyFor(course, vocabSkill) : undefined;
	const link: ChatCourseLink = { courseId, mode, skillIds: ids, ...(retest ? { retest: true } : {}), ...(opts.minutes !== undefined ? { minutes: opts.minutes } : {}), ...(opts.mixed ? { mixed: true as const } : {}), ...(listed ? { vocabulary: listed } : {}) };
	const title = opts.mixed ? `Mixed problems: ${course.title}` : courseSessionTitle(mode, course.title, skills, retest);
	// Learn and the placement test are conversation sessions (the teacher;
	// the placement tester); practice and review are practice sessions.
	const chat = stores.chatStore.createChat(title, mode === "learn" || mode === "placement" ? undefined : "practice", link);
	// pace: the dialog's pick, else the course's default; absent, stampNewSession falls back to the global default
	const sessionPace = pace ?? course.pace;
	stampNewSession(chat.id, { language: courseLanguage(course), ...(sessionPace ? { pace: sessionPace } : {}), ...(opts.mixed || opts.difficulty ? { difficulty } : {}), learnerProfile: mode !== "placement" });
	stores.chatStore.saveMessages(chat.id, [
		newCourseContextMessage({
			courseTitle: course.title,
			mode,
			skills,
			background,
			propositions: picked.map((n) => ({ id: n.id, name: n.name, statement: n.statement })),
			chains,
		}),
	]);
	// a course's activity order follows its sessions
	stores.courseStore.updateCourse(courseId, {});
	return { ok: true, value: { id: chat.id, title: chat.title, prompt: opts.mixed ? (courseLanguage(course) === "nb" ? `Blandede oppgaver i ${course.title}` : `Mixed problems in ${course.title}`) : courseFirstMessage(mode, course.title, skills, courseLanguage(course), retest) } };
}

/** Skills as a session's context lists them, for a session another module starts (exam-papers.ts). */
export function courseSessionSkills(ids: readonly string[]) {
	const ctx = readContext();
	return ids.filter((id) => ctx.skills.has(id)).map((id) => sessionSkill(id, ctx));
}
export const courseLanguageOf = (course: CourseRecord): LessonLanguage => courseLanguage(course);

const MIXED_SECTION = `<mixed>
MIXED PROBLEMS before an exam. Pose problems the way the course's exams do: each combines several of the session's skills, in no announced order, and the learner has to see for themselves which method it needs. Never name the skill or the method in the statement. After each problem say in one sentence what gave the method away. Do not teach a skill from the start here: a gap that shows is named, repaired briefly, and left for a review.
</mixed>`;

/** The skills of a mixed session: those that would cost most at the exam if left alone, or the weakest without a date; in a
 *  mixed order, so the learner has to see what each problem is about. */
function mixedSkills(course: CourseRecord, p: SkillPartition, ctx: ReadContext): string[] {
	const learned = p.order.filter((id) => p.states.get(id)?.learned);
	const score = examReviewScoreOf(course, p, ctx) ?? ((id: string) => { const s = p.states.get(id)?.state; return s ? 10 - understandingOf(s) : 0; });
	return shuffled([...learned].sort((a, b) => score(b) - score(a)).slice(0, REVIEW_SESSION_SIZE));
}

/** A review or practice course session's course and skills (id + name), for
 *  the tutor's "Learn <skill>" buttons on a concluded problem. Null for any
 *  other session, or when the chat is unknown. */
export function courseSessionSkillNames(chatId: string): { courseId: string; skills: Array<{ id: string; name: string }> } | null {
	const link = stores.chatStore.getChat(chatId)?.course;
	if (!link || (link.mode !== "review" && link.mode !== "practice")) return null;
	const ctx = readContext();
	const skills = link.skillIds.filter((id) => ctx.skills.has(id)).map((id) => ({ id, name: ctx.skills.get(id)!.name }));
	return { courseId: link.courseId, skills };
}

/** Is the vocabulary finish refusal on (Settings → Models and agent → Lessons; off by default, and off when the settings cannot
 *  be read)? */
function refuseFinishSetting(): boolean {
	try {
		return effectiveSettings().general.refuseFinishWithUnintroducedTerms === true;
	} catch {
		return false;
	}
}

/** The direct prerequisites of `skillIds` the learner has not learned yet (2026-12-21, no hard locks), each once, skipping
 *  the session's own skills; the tutor probes them briefly and backfills real gaps. */
function unlearnedPrereqsOf(skillIds: readonly string[], ctx: ReadContext): UnlearnedPrereq[] {
	const own = new Set(skillIds);
	const out = new Map<string, UnlearnedPrereq>();
	for (const id of skillIds) {
		for (const req of ctx.skills.get(id)?.requires ?? []) {
			const skill = ctx.skills.get(req);
			if (!skill || own.has(req) || ctx.skillStates.has(req) || out.has(req)) continue;
			out.set(req, { id: req, name: skill.name, statement: skill.statement });
		}
	}
	return [...out.values()];
}

/** A course session's per-turn pieces: the prompt section, its mode, and
 *  (practice modes, the placement test) the skills its question/problem
 *  tool may tag. Undefined for other sessions, or when the course is gone. */
export function courseForTurn(
	chatId: string,
): {
	section: string;
	mode: CourseMode;
	exam?: string;
	skills?: () => ReadonlyArray<{ id: string; name: string }>;
	placementSkills?: readonly PlacementSkillInfo[];
	lessonSkill?: { id: string; name: string };
	openerSkills?: Array<{ id: string; name: string }>;
	/** The time the session has, and what a mixed session is (core/study-time.ts): the last part of the prompt. */
	notes?: string;
	/** WP5: a Learn session's vocabulary finish check (absent without coverage). */
	vocabulary?: LessonVocabulary;
	/** WP5: reads a question's tags against the class's items (core/vocabulary-ledger.ts resolveConceptId); a tag it does
	 *  not know is counted as unknown in the turn timeline. */
	conceptIds?: ConceptIdReader;
} | undefined {
	const link = stores.chatStore.getChat(chatId)?.course;
	if (!link) return undefined;
	const course = stores.courseStore.getCourse(link.courseId);
	const ctx = readContext();
	const idSet = new Set(link.skillIds);
	const weights = link.mode === "placement" ? sanitizeWeights(course?.skillWeights) : undefined;
	const placementPriorities = link.mode === "placement" ? priorities(link.skillIds, (id) => ctx.skills.get(id)?.requires ?? [], weights) : undefined;
	const skills = link.skillIds.filter((id) => ctx.skills.has(id)).map((id) => {
		const base = sessionSkill(id, ctx);
		if (link.mode !== "placement") return base;
		const requires = (ctx.skills.get(id)?.requires ?? []).filter((r) => idSet.has(r));
		return {
			...base,
			...(requires.length > 0 ? { requires } : {}),
			...(weights && placementPriorities ? { priority: placementPriorities.get(id) } : {}),
		};
	});
	// open misses on this session's skills: practice and review retest each as a variant (owner, 2026-11-16)
	const courseProblems = link.mode === "practice" || link.mode === "review" ? (ctx.problems.get(link.courseId) ?? []) : [];
	const missed = link.mode === "practice" || link.mode === "review" ? missesForSession(openMisses(courseProblems), link.skillIds) : [];
	const recentSolved = link.mode === "practice" || link.mode === "review" ? recentSolvedForSession(courseProblems, link.skillIds) : [];
	const nameOf = (id: string) => ctx.skills.get(id)?.name ?? id;
	// WP5: a Learn session, or a Practice session on one skill, is told the vocabulary its skill owes
	const vocabSkill = (link.mode === "learn" || (link.mode === "practice" && skills.length === 1)) ? skills[0] : undefined;
	// the finish refusal is a setting, off by default, read as the turn's agent is built: a change applies from the next turn
	const refuseFinish = link.mode === "learn" && vocabSkill !== undefined && refuseFinishSetting();
	const vocabulary = course && vocabSkill ? sessionVocabulary(course, chatId, { id: vocabSkill.id, name: vocabSkill.name }, link.mode, link.vocabulary, { refuseFinish }) : undefined;
	const coverageParts: { vocabulary?: LessonVocabulary; conceptIds?: ConceptIdReader; notes?: string } = vocabulary ? { ...(vocabulary.lesson ? { vocabulary: vocabulary.lesson } : {}), conceptIds: vocabulary.known } : {};
	const section = coursePromptSection(
		link.mode,
		course?.title ?? "(deleted course)",
		skills,
		link.retest === true,
		missed.map((m) => ({
			statement: m.statement,
			skillNames: m.skills.filter((s) => link.skillIds.includes(s)).map(nameOf),
			how: m.skippedInLesson ? "skipped it in the lesson (not taught yet)" : (MISS_HOW[m.outcome] ?? "missed it"),
			date: new Date(m.at).toISOString().slice(0, 10),
			...(m.missClass ? { missClass: m.missClass } : {}),
			...(m.rung ? { rung: m.rung } : {}),
			...(m.verdict ? { verdict: m.verdict } : {}),
		})),
		recentSolved.map((s) => ({
			statement: s.statement,
			skillNames: s.skills.filter((id) => link.skillIds.includes(id)).map(nameOf),
			date: new Date(s.at).toISOString().slice(0, 10),
		})),
		vocabulary?.section,
		unlearnedPrereqsOf(link.mode === "learn" || link.mode === "practice" ? link.skillIds : [], ctx),
	);
	// The exam date becomes the teacher's exam line ("12 Dec 2026, 30 days left"), read fresh every turn so a changed
	// date, and each passing day, reach the sessions already running. The course's stored time note is no longer read.
	const exam = examWhen(course?.examDate, Date.now());
	// a lesson's one skill: the final problem is graded for it (core/final-problem.ts)
	const lessonSkill = skills[0] ? { id: skills[0].id, name: skills[0].name } : undefined;
	// the learned prerequisites of the lesson's skill: what its recall opener may test (core/final-problem.ts)
	const openerSkills = link.mode === "learn" && skills[0]
		? (ctx.skills.get(skills[0].id)?.requires ?? []).filter((r) => ctx.skillStates.has(r) && ctx.skills.has(r)).map((r) => ({ id: r, name: ctx.skills.get(r)!.name }))
		: [];
	const chat = stores.chatStore.getChat(chatId);
	const notes = [
		timeSection({
			...(link.minutes !== undefined ? { minutes: link.minutes, used: activeMinutes(chat?.messages ?? []) } : {}),
			...(link.mode === "practice" || link.mode === "review" ? { difficulty: resolveDifficulty(chat?.settings), times: ctx.times } : {}),
		}),
		link.mixed ? MIXED_SECTION : "",
	].filter(Boolean).join("\n\n");
	if (notes) coverageParts.notes = notes;
	if (link.mode === "learn") return { section, mode: link.mode, ...(exam ? { exam } : {}), ...(lessonSkill ? { lessonSkill } : {}), ...(openerSkills.length > 0 ? { openerSkills } : {}), ...coverageParts };
	const tags = skills.map((s) => ({ id: s.id, name: s.name }));
	if (link.mode === "placement") {
		const placementSkills: PlacementSkillInfo[] = skills.map((s) => ({
			id: s.id,
			name: s.name,
			requires: s.requires ?? [],
			priority: placementPriorities?.get(s.id) ?? 1,
		}));
		return { section, mode: link.mode, ...(exam ? { exam } : {}), skills: () => tags, placementSkills };
	}
	return { section, mode: link.mode, ...(exam ? { exam } : {}), skills: () => tags, ...coverageParts };
}
