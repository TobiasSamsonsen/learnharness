/**
 * CONTINUE (UI overhaul, 2026-12-22, docs/ui-overhaul-plan.md C3): the one thing the start screen's big card offers.
 *
 * Open work first, the most recently used: a lesson that was started and not finished, or any session with an unanswered
 * question or an unsolved problem. A free session with nothing open never shows up (owner), and neither does a practice
 * or review run the learner simply left between two problems. Then the reviews that are due, then the next lesson.
 * Pure: the server passes the lists it already has.
 */

import type { ChatSummary, TodayCourse } from "./contracts.ts";

export type ContinueItem =
	| { kind: "session"; chatId: string; title: string; courseId?: string; courseTitle?: string; waiting: "problem" | "question" | "lesson"; /** 0-1, when the session has a measure. */ progress?: number; /** The skill an open lesson teaches: the day's list leaves it out. */ lessonOn?: string }
	| { kind: "review"; courseId: string; courseTitle: string; due: number; batch: number }
	/** The last week before an exam: mixed problems, or an old paper. */
	| { kind: "mixed"; courseId: string; courseTitle: string; daysLeft: number; minutes?: number }
	| { kind: "paper"; courseId: string; courseTitle: string; daysLeft: number; paperId: string; name: string; minutes: number }
	| { kind: "lesson"; courseId: string; courseTitle: string; skillId: string; name: string; track?: string };

/** Work left alone longer than this is no longer what the learner is in the middle of (it stays in Sessions). */
export const CONTINUE_MAX_AGE_MS = 21 * 24 * 60 * 60 * 1000;

type ChatFacts = Pick<ChatSummary, "id" | "title" | "updatedAt" | "messageCount" | "pendingQuestion" | "pendingProblem" | "finished" | "course">;

/** What a session still waits for, or null when it has nothing open. */
export function openWork(chat: ChatFacts): "problem" | "question" | "lesson" | null {
	if (chat.finished || chat.messageCount === 0) return null;
	if (chat.pendingProblem) return "problem";
	if (chat.pendingQuestion) return "question";
	return chat.course?.mode === "learn" ? "lesson" : null;
}

export function pickContinue(input: {
	chats: readonly ChatFacts[];
	/** Today's courses in their order (soonest exam first). */
	today: readonly TodayCourse[];
	/** Titles of the courses in use; a session of an archived or deleted course is not offered. */
	courseTitles: ReadonlyMap<string, string>;
	now: number;
}): ContinueItem | null {
	const open = input.chats
		.filter((c) => (!c.course || input.courseTitles.has(c.course.courseId)) && input.now - Date.parse(c.updatedAt) <= CONTINUE_MAX_AGE_MS)
		.flatMap((c) => {
			const waiting = openWork(c);
			return waiting ? [{ c, waiting }] : [];
		})
		.sort((a, b) => b.c.updatedAt.localeCompare(a.c.updatedAt))[0];
	if (open) {
		const { c, waiting } = open;
		return {
			kind: "session", chatId: c.id, title: c.title, waiting,
			...(c.course ? { courseId: c.course.courseId, courseTitle: input.courseTitles.get(c.course.courseId)! } : {}),
			// about one skill: its lesson is not offered beside it as well
			...(c.course?.skillIds[0] && (c.course.mode === "learn" || c.course.skillIds.length === 1) ? { lessonOn: c.course.skillIds[0] } : {}),
		};
	}
	const review = input.today.find((c) => c.reviewDue > 0);
	if (review) return { kind: "review", courseId: review.courseId, courseTitle: review.title, due: review.reviewDue, batch: review.reviewBatch };
	const last = input.today.find((c) => c.final && !c.final.done);
	if (last?.final) {
		const base = { courseId: last.courseId, courseTitle: last.title, daysLeft: last.daysLeft ?? 0 };
		return last.final.kind === "paper" && last.final.paper
			? { kind: "paper", ...base, paperId: last.final.paper.id, name: last.final.paper.title, minutes: last.final.minutes ?? last.final.paper.minutes }
			: { kind: "mixed", ...base, ...(last.final.minutes ? { minutes: last.final.minutes } : {}) };
	}
	const lesson = input.today.find((c) => c.lessons.length > 0);
	if (!lesson) return null;
	const next = lesson.lessons[0]!;
	return { kind: "lesson", courseId: lesson.courseId, courseTitle: lesson.title, skillId: next.skillId, name: next.name, ...(lesson.activeTrack ? { track: lesson.activeTrack } : {}) };
}
