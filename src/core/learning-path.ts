/**
 * learning-path — the learner's learning order (2026-12-21, docs/learning-order-implementation-plan.md).
 *
 * A course has two orders for what to learn next:
 *
 *   - "exam" (Exam priority): core/exam-plan.ts orderNextUp, highest exam priority first, only skills whose
 *     prerequisites are learned;
 *   - "path" (My path): the learner's pinned queue first, in their order, then the ACTIVE subject track (the track
 *     of the skill they pinned last or finished a lesson on last), then the other tracks. Tracks come from an AI
 *     prediction (agent/subagents/path-planner.ts); without one, a graph-track fallback stays near the anchor skill.
 *
 * No skill is ever locked: `requires` edges only order things. Reviews are not ordered here (they stay global).
 * The default mode, when the learner made no choice, is "path", except "exam" when the exam is close and readiness
 * is low (autoOrderMode). Pure.
 */

import type { CourseRecord, ExamModeCourse, LearningPath, LearningTrack, OrderMode } from "./contracts/course.ts";
import { DEFAULT_WEIGHT, orderNextUp, type SkillWeightValue } from "./exam-plan.ts";

/** The auto rule's window (owner, 2026-12-21): Exam priority by default only this many days before the exam or fewer. */
export const AUTO_EXAM_WINDOW_DAYS = 14;
/** ...and only while exam readiness is below this share (owner, 2026-12-21). */
export const AUTO_EXAM_READINESS = 0.7;

/** Most pinned skills a path keeps. */
export const MAX_PINNED = 200;
/** Longest track label kept. */
export const MAX_TRACK_LABEL = 80;
/** Longest summary / source note kept. */
export const MAX_PATH_TEXT = 4000;

/** The label of the track that collects course skills a prediction left out. */
export const FALLBACK_TRACK_LABEL = "Other skills";

/**
 * The mode that applies: the learner's own choice when they made one; else "exam" when the exam is 0 to
 * AUTO_EXAM_WINDOW_DAYS days away and readiness is below AUTO_EXAM_READINESS, with `auto` saying why; else "path".
 */
export function autoOrderMode(
	path: Pick<LearningPath, "mode"> | undefined,
	daysLeft: number | undefined,
	readiness: number | undefined,
): { mode: OrderMode; auto?: { daysLeft: number; readiness: number } } {
	if (path?.mode) return { mode: path.mode };
	if (daysLeft !== undefined && daysLeft >= 0 && daysLeft <= AUTO_EXAM_WINDOW_DAYS && readiness !== undefined && readiness < AUTO_EXAM_READINESS) {
		return { mode: "exam", auto: { daysLeft, readiness } };
	}
	return { mode: "path" };
}

/** What the exam mode notice says about a course in Exam priority. Pure. */
export function examModeOf(course: { id: string; title: string }, order: { auto?: { daysLeft: number; readiness: number } }, daysLeft: number | undefined): ExamModeCourse {
	return {
		courseId: course.id,
		title: course.title,
		...(daysLeft !== undefined && daysLeft >= 0 ? { daysLeft } : {}),
		...(order.auto ? { readiness: order.auto.readiness } : {}),
	};
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function cleanText(raw: unknown, max: number): string | undefined {
	if (typeof raw !== "string") return undefined;
	const t = raw.trim();
	return t ? t.slice(0, max) : undefined;
}

/** Ids of `raw` that are strings in `known`, each once, in order. */
function cleanIds(raw: unknown, known: ReadonlySet<string>, taken?: Set<string>): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	const seen = taken ?? new Set<string>();
	for (const id of raw) {
		if (typeof id !== "string" || !known.has(id) || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}

/** Tracks with known labels and skills; a skill appears in one track only (the first that lists it); empty tracks dropped. */
export function sanitizeTracks(raw: unknown, known: ReadonlySet<string>): LearningTrack[] {
	if (!Array.isArray(raw)) return [];
	const taken = new Set<string>();
	const out: LearningTrack[] = [];
	for (const t of raw) {
		if (!isObj(t)) continue;
		const label = cleanText(t.label, MAX_TRACK_LABEL);
		if (!label) continue;
		const skillIds = cleanIds(t.skillIds, known, taken);
		if (skillIds.length > 0) out.push({ label, skillIds });
	}
	return out;
}

/** A stored or sent learning path, cleaned against the course's skills: unknown ids dropped, duplicates dropped, texts
 *  trimmed. Undefined when `raw` is not an object. `updatedAt` is kept when it is a string, else `now`. */
export function sanitizeLearningPath(raw: unknown, courseSkillIds: readonly string[], now: string): LearningPath | undefined {
	if (!isObj(raw)) return undefined;
	const known = new Set(courseSkillIds);
	const mode = raw.mode === "path" || raw.mode === "exam" ? raw.mode : undefined;
	const tracks = sanitizeTracks(raw.tracks, known);
	const summary = cleanText(raw.summary, MAX_PATH_TEXT);
	const sourceNote = cleanText(raw.sourceNote, MAX_PATH_TEXT);
	const error = cleanText(raw.error, MAX_PATH_TEXT);
	return {
		...(mode ? { mode } : {}),
		pinned: cleanIds(raw.pinned, known).slice(0, MAX_PINNED),
		...(Array.isArray(raw.tracks) ? { tracks } : {}),
		...(summary ? { summary } : {}),
		...(sourceNote ? { sourceNote } : {}),
		updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : now,
		...(error ? { error } : {}),
		...(typeof raw.autoPlannedAt === "string" && raw.autoPlannedAt ? { autoPlannedAt: raw.autoPlannedAt } : {}),
	};
}

/** Should the app sort this course into units now, unasked? Once per course, the first time it is opened. Pure. */
export function wantsUnits(course: Pick<CourseRecord, "status" | "archived" | "skills" | "draft" | "learningPath">): boolean {
	if (course.status !== "active" || course.archived || course.draft || course.skills.length === 0) return false;
	const path = course.learningPath;
	return !path?.tracks?.length && !path?.autoPlannedAt && !path?.error;
}

/**
 * A path planner's submission, cleaned (agent/subagents/path-planner.ts): unknown ids dropped, every id once across the
 * tracks, and every course skill a track left out appended to a final FALLBACK_TRACK_LABEL track so the tracks always
 * cover the whole course (learned skills included: the active track is found through them). `pinned` keeps only skills
 * not learned yet. Pinned skills stay in their tracks too, so the track of the last pinned skill can be found.
 */
export function sanitizePathPlan(
	raw: unknown,
	courseSkillIds: readonly string[],
	learned: ReadonlySet<string>,
): { pinned: string[]; tracks: LearningTrack[]; summary: string } {
	const obj = isObj(raw) ? raw : {};
	const known = new Set(courseSkillIds);
	const unlearned = new Set(courseSkillIds.filter((id) => !learned.has(id)));
	const pinned = cleanIds(obj.pinned, unlearned).slice(0, MAX_PINNED);
	const tracks = sanitizeTracks(obj.tracks, known);
	const covered = new Set(tracks.flatMap((t) => t.skillIds));
	const left = courseSkillIds.filter((id) => !covered.has(id));
	if (left.length > 0) {
		const existing = tracks.find((t) => t.label === FALLBACK_TRACK_LABEL);
		if (existing) existing.skillIds.push(...left);
		else tracks.push({ label: FALLBACK_TRACK_LABEL, skillIds: left });
	}
	return { pinned, tracks, summary: cleanText(obj.summary, MAX_PATH_TEXT) ?? "" };
}

export interface ResolveOrderInput {
	/** Every course skill, topological order (prerequisites first). */
	allIds: readonly string[];
	/** The skills learned (any evidence). */
	learned: ReadonlySet<string>;
	/** Per skill, the last finished lesson (ms): what the learner chose to learn last. Reviews do not count, so a
	 *  review of an earlier track never switches the active track back. */
	lastLessonBySkill: ReadonlyMap<string, number>;
	/** Per skill, the last review of any kind (ms): the anchor when no lesson was finished yet (placement credit). */
	lastReviewBySkill: ReadonlyMap<string, number>;
	requiresOf: (id: string) => readonly string[];
	/** core/exam-plan.ts priorities. */
	priority: ReadonlyMap<string, SkillWeightValue>;
	path: LearningPath | undefined;
	mode: OrderMode;
	/** core/exam-plan.ts orderNextUp over the skills whose prerequisites are learned: the exam order, and the path
	 *  order's fallback when there is no anchor yet. */
	examOrder: { nextUp: string[]; notExamined: string[] };
}

export interface ResolvedOrder {
	nextUp: string[];
	notExamined: string[];
	/** The label of the track Up next follows (My path with tracks only). */
	activeTrack?: string;
	/** Each skill's track label (from the stored tracks). */
	trackBySkill: Map<string, string>;
}

/** Most recent key of `m` among `ids` (ties: the later in `ids`); undefined when none has one. */
function latest(ids: readonly string[], m: ReadonlyMap<string, number>): string | undefined {
	let best: string | undefined;
	let bestAt = -Infinity;
	for (const id of ids) {
		const at = m.get(id);
		if (at !== undefined && at >= bestAt) {
			best = id;
			bestAt = at;
		}
	}
	return best;
}

/** Kahn's topological sort of `ids` over the `requires` edges among them; among the ready skills the lowest `rank`
 *  goes first. A cycle (never in an approved course) falls back to rank order for what is left. */
function rankedTopo(ids: readonly string[], requiresOf: (id: string) => readonly string[], rank: (a: string, b: string) => number): string[] {
	const inSet = new Set(ids);
	const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
	const dependents = new Map<string, string[]>(ids.map((id) => [id, []]));
	for (const id of ids) {
		for (const req of new Set(requiresOf(id))) {
			if (!inSet.has(req) || req === id) continue;
			indegree.set(id, (indegree.get(id) ?? 0) + 1);
			dependents.get(req)!.push(id);
		}
	}
	const ready = ids.filter((id) => indegree.get(id) === 0);
	const out: string[] = [];
	const done = new Set<string>();
	while (ready.length > 0) {
		ready.sort(rank);
		const id = ready.shift()!;
		out.push(id);
		done.add(id);
		for (const d of dependents.get(id) ?? []) {
			const n = (indegree.get(d) ?? 0) - 1;
			indegree.set(d, n);
			if (n === 0) ready.push(d);
		}
	}
	if (out.length < ids.length) out.push(...[...ids].filter((id) => !done.has(id)).sort(rank));
	return out;
}

/** How many skills of `allIds` transitively build on each skill. */
function fanOuts(allIds: readonly string[], dependents: ReadonlyMap<string, readonly string[]>): Map<string, number> {
	const out = new Map<string, number>();
	for (const id of allIds) {
		const seen = new Set<string>();
		const stack = [...(dependents.get(id) ?? [])];
		while (stack.length > 0) {
			const cur = stack.pop()!;
			if (seen.has(cur)) continue;
			seen.add(cur);
			stack.push(...(dependents.get(cur) ?? []));
		}
		out.set(id, seen.size);
	}
	return out;
}

/** Breadth-first hop distances from `start` along `next`. */
function distances(start: string, next: (id: string) => readonly string[]): Map<string, number> {
	const dist = new Map<string, number>([[start, 0]]);
	const queue = [start];
	while (queue.length > 0) {
		const cur = queue.shift()!;
		const d = dist.get(cur)!;
		for (const n of next(cur)) {
			if (dist.has(n)) continue;
			dist.set(n, d + 1);
			queue.push(n);
		}
	}
	return dist;
}

/**
 * The learning order (Up next, Today's lessons, Get ahead and a finished lesson's "Next" all read it).
 *
 * exam: `examOrder` as it is. path:
 *   1. the pinned skills not learned yet, in the learner's order (even with unlearned prerequisites or weight 0);
 *   2. the anchor: the last pinned skill, else the skill with the latest finished lesson, else the latest review;
 *   3. the other skills not learned yet with priority > 0: with tracks, the anchor's track first and then the others in
 *      their predicted order, each ordered by its prerequisites inside the track (ties: the track's listed order), and
 *      any skill in no track after them by exam order; without tracks, the graph-track fallback (what builds on the
 *      anchor, nearest first; then the rest of the anchor's connected part, nearest first; then everything else), each
 *      group ordered by prerequisites with ties by distance, priority, fan-out and topological order. With neither
 *      tracks nor an anchor, the exam order.
 */
export function resolveLearningOrder(input: ResolveOrderInput): ResolvedOrder {
	const { allIds, learned, requiresOf, priority, path } = input;
	const trackBySkill = new Map<string, string>();
	const inCourse = new Set(allIds);
	const tracks = sanitizeTracks(path?.tracks ?? [], inCourse);
	for (const t of tracks) for (const id of t.skillIds) trackBySkill.set(id, t.label);
	if (input.mode === "exam") return { nextUp: [...input.examOrder.nextUp], notExamined: [...input.examOrder.notExamined], trackBySkill };

	const unlearned = allIds.filter((id) => !learned.has(id));
	const prio = (id: string) => priority.get(id) ?? DEFAULT_WEIGHT;
	// 1. the pinned queue
	const pinned = cleanIds(path?.pinned ?? [], new Set(unlearned));
	const pinnedSet = new Set(pinned);
	const rest = unlearned.filter((id) => !pinnedSet.has(id) && prio(id) > 0);
	const notExamined = unlearned.filter((id) => !pinnedSet.has(id) && prio(id) === 0);
	// 2. the anchor
	const anchor = pinned[pinned.length - 1] ?? latest(allIds, input.lastLessonBySkill) ?? latest(allIds, input.lastReviewBySkill);

	const topoIndex = new Map(allIds.map((id, i) => [id, i]));
	const dependents = new Map<string, string[]>(allIds.map((id) => [id, []]));
	for (const id of allIds) for (const req of requiresOf(id)) if (inCourse.has(req) && req !== id) dependents.get(req)!.push(id);

	// 3a. predicted tracks
	if (tracks.length > 0) {
		const restSet = new Set(rest);
		const anchorTrack = anchor !== undefined ? tracks.findIndex((t) => t.skillIds.includes(anchor)) : -1;
		const orderedTracks = anchorTrack >= 0 ? [tracks[anchorTrack]!, ...tracks.filter((_, i) => i !== anchorTrack)] : tracks;
		const out: string[] = [];
		let activeTrack: string | undefined;
		for (const t of orderedTracks) {
			const members = t.skillIds.filter((id) => restSet.has(id));
			if (members.length === 0) continue;
			activeTrack ??= t.label;
			const listed = new Map(t.skillIds.map((id, i) => [id, i]));
			out.push(...rankedTopo(members, requiresOf, (a, b) => listed.get(a)! - listed.get(b)!));
		}
		const placed = new Set(out);
		const missing = rest.filter((id) => !placed.has(id));
		if (missing.length > 0) out.push(...orderNextUp(missing, priority, requiresOf, allIds).nextUp);
		return { nextUp: [...pinned, ...out], notExamined, ...(activeTrack ? { activeTrack } : {}), trackBySkill };
	}

	// 3b. no tracks, no anchor: the exam order (pinned first)
	if (anchor === undefined) {
		return {
			nextUp: [...pinned, ...input.examOrder.nextUp.filter((id) => !pinnedSet.has(id))],
			notExamined: input.examOrder.notExamined.filter((id) => !pinnedSet.has(id)),
			trackBySkill,
		};
	}

	// 3c. the graph-track fallback around the anchor
	const downstream = distances(anchor, (id) => dependents.get(id) ?? []);
	const undirected = distances(anchor, (id) => [...(dependents.get(id) ?? []), ...requiresOf(id).filter((r) => inCourse.has(r))]);
	const fan = fanOuts(allIds, dependents);
	const bucketOf = (id: string) => (downstream.has(id) ? 0 : undirected.has(id) ? 1 : 2);
	const distOf = (id: string) => (downstream.get(id) ?? undirected.get(id) ?? Infinity);
	// (Infinity - Infinity is NaN, which `||` passes over like a tie)
	const rank = (a: string, b: string) =>
		distOf(a) - distOf(b) || prio(b) - prio(a) || (fan.get(b) ?? 0) - (fan.get(a) ?? 0) || (topoIndex.get(a) ?? 0) - (topoIndex.get(b) ?? 0);
	const out: string[] = [];
	for (const bucket of [0, 1, 2]) out.push(...rankedTopo(rest.filter((id) => bucketOf(id) === bucket), requiresOf, rank));
	return { nextUp: [...pinned, ...out], notExamined, trackBySkill };
}
