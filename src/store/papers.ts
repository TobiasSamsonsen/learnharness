import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import type { ExamPaper, PaperAttempt } from "../core/exam-paper.ts";
import { sanitizeExamSetup, type ExamSetup } from "../core/exam-setup.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

/**
 * Old exams and exercise sheets on disk (docs/student-tools.md 1); all of it syncs.
 *
 *   exam-setup.json                             how exams are taken and graded, for every course
 *   papers/<courseId>/<paperId>.json            a paper's tasks and solutions
 *   paper-attempts/<courseId>/<attemptId>.json  one attempt: its answers, points and the session it became
 *
 * An attempt's handwriting is in sketches/<attemptId>/ until it is graded, and then in its session's folder.
 */

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
type Kind = "papers" | "paper-attempts";

function folder(kind: Kind, courseId: string): string {
	if (!SAFE_ID.test(courseId)) throw new Error(`invalid course id: ${courseId}`);
	return path.join(/* turbopackIgnore: true */ PATHS.data, kind, courseId);
}
function fileOf(kind: Kind, courseId: string, id: string): string {
	if (!SAFE_ID.test(id)) throw new Error(`invalid id: ${id}`);
	return path.join(/* turbopackIgnore: true */ folder(kind, courseId), `${id}.json`);
}
function read<T extends { id: string }>(file: string): T | null {
	try {
		const value = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf8")) as T;
		return value && typeof value === "object" && typeof value.id === "string" ? value : null;
	} catch {
		return null;
	}
}
function list<T extends { id: string }>(kind: Kind, courseId: string): T[] {
	let names: string[];
	try {
		names = fs.readdirSync(/* turbopackIgnore: true */ folder(kind, courseId));
	} catch {
		return [];
	}
	return names.filter((n) => n.endsWith(".json")).flatMap((n) => read<T>(path.join(/* turbopackIgnore: true */ folder(kind, courseId), n)) ?? []);
}
function write(kind: Kind, value: { id: string; courseId: string }): void {
	fs.mkdirSync(/* turbopackIgnore: true */ folder(kind, value.courseId), { recursive: true });
	writeFileAtomicSync(fileOf(kind, value.courseId, value.id), JSON.stringify(value, null, "\t"));
}

const setupFile = () => path.join(/* turbopackIgnore: true */ PATHS.data, "exam-setup.json");
export function readExamSetup(): ExamSetup {
	try {
		return sanitizeExamSetup(JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ setupFile(), "utf8")));
	} catch {
		return sanitizeExamSetup(null);
	}
}
export function writeExamSetup(setup: ExamSetup): void {
	fs.mkdirSync(/* turbopackIgnore: true */ PATHS.data, { recursive: true });
	writeFileAtomicSync(setupFile(), JSON.stringify(setup, null, "\t"));
}

export const paperStore = {
	papers: (courseId: string) => list<ExamPaper>("papers", courseId).filter((p) => Array.isArray(p.tasks)),
	paper: (courseId: string, id: string) => (SAFE_ID.test(id) && SAFE_ID.test(courseId) ? read<ExamPaper>(fileOf("papers", courseId, id)) : null),
	savePaper: (paper: ExamPaper) => write("papers", paper),
	removePaper: (courseId: string, id: string) => fs.rmSync(/* turbopackIgnore: true */ fileOf("papers", courseId, id), { force: true }),
	attempts: (courseId: string) => list<PaperAttempt>("paper-attempts", courseId).filter((a) => Array.isArray(a.taskIds) && typeof a.answers === "object"),
	attempt: (courseId: string, id: string) => (SAFE_ID.test(id) && SAFE_ID.test(courseId) ? read<PaperAttempt>(fileOf("paper-attempts", courseId, id)) : null),
	saveAttempt: (attempt: PaperAttempt) => write("paper-attempts", attempt),
	removeAttempt: (courseId: string, id: string) => fs.rmSync(/* turbopackIgnore: true */ fileOf("paper-attempts", courseId, id), { force: true }),
	/** Everything of a course (its deletion). */
	removeCourse(courseId: string) {
		for (const kind of ["papers", "paper-attempts"] as const) fs.rmSync(/* turbopackIgnore: true */ folder(kind, courseId), { recursive: true, force: true });
	},
	/** The attempt's handwriting becomes its session's. */
	moveSketches(attemptId: string, chatId: string) {
		if (!SAFE_ID.test(attemptId) || !SAFE_ID.test(chatId)) return;
		const from = path.join(/* turbopackIgnore: true */ PATHS.sketches, attemptId);
		if (!fs.existsSync(/* turbopackIgnore: true */ from)) return;
		const to = path.join(/* turbopackIgnore: true */ PATHS.sketches, chatId);
		// copy, then remove: a rename fails on Windows while a page is being read
		fs.cpSync(/* turbopackIgnore: true */ from, /* turbopackIgnore: true */ to, { recursive: true });
		fs.rmSync(/* turbopackIgnore: true */ from, { recursive: true, force: true, maxRetries: 3 });
	},
};
