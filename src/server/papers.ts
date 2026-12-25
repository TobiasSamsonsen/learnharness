import { paperMinutes, takenTasks, type ExamPaper } from "../core/exam-paper.ts";
import { formatLocalDate } from "../core/schedule.ts";
import { paperStore } from "../store/papers.ts";
import { stores } from "./stores.ts";

/** What the course module needs to know of a course's old exams (docs/student-tools.md 1); the rest is in exam-papers.ts. */

const yearOf = (title: string): number => Math.max(0, ...(title.match(/(?:19|20)\d\d/g) ?? []).map(Number));
/** The newest exam first, by the year in its name; the made-up ones after the real ones. */
export const newestFirst = (a: ExamPaper, b: ExamPaper) => Number(Boolean(a.made)) - Number(Boolean(b.made)) || yearOf(b.title) - yearOf(a.title) || b.addedAt.localeCompare(a.addedAt);

export interface PapersLeft { left: Array<{ id: string; title: string; minutes: number }>; today: boolean }

/** The exams not taken in full yet, newest first, and whether one was handed in today (core/study-plan.ts finalDay). */
export function papersLeftOf(courseId: string, today: string): PapersLeft {
	const papers = paperStore.papers(courseId).filter((p) => p.kind === "exam" && p.status === "ready" && p.tasks.length > 0);
	if (papers.length === 0) return { left: [], today: false };
	const attempts = paperStore.attempts(courseId);
	return {
		left: papers.filter((p) => takenTasks(attempts.filter((a) => a.paperId === p.id)).size < p.tasks.length).sort(newestFirst).map((p) => ({ id: p.id, title: p.title, minutes: paperMinutes(p) })),
		today: attempts.some((a) => a.submittedAt !== undefined && formatLocalDate(new Date(a.submittedAt)) === today && papers.some((p) => p.id === a.paperId)),
	};
}

/** Everything of a deleted course. */
export function removeCoursePapers(courseId: string): void {
	for (const a of paperStore.attempts(courseId)) stores.sketchStore.removeAll(a.id);
	paperStore.removeCourse(courseId);
}
