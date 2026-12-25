/**
 * Is the tutor's own solution right? (docs/student-tools.md 6). PURE, browser-safe.
 *
 * A practice problem's model solution is written by the model that poses it, and everything after leans on it: the hints, the
 * verdict, the grade. So a second source looks at it: a program the author sends along (run before the problem is posed), or
 * another model that solves the problem blind while the learner works (server/solution-check.ts).
 */
import type { RunOutcome } from "./answer-check.ts";

export interface SolutionCheck {
	by: "python" | "model";
	agrees: boolean;
	/** What the second model got instead, in a sentence; only when it does not agree. */
	note?: string;
}

const lastLine = (s: string) => s.trim().split(/\r?\n/).at(-1)?.trim() ?? "";

/** The author's program prints OK when the solution's final answer holds, and what it found when it does not. */
export function judgeSolutionRun(run: RunOutcome): { verified: true } | { verified: false; problem: string } {
	const refuse = (problem: string) => ({ verified: false as const, problem });
	if (run.timedOut) return refuse("Your `verify` program did not finish within 5 seconds. Keep it a small computation.");
	if (!run.ok) return refuse(`Your \`verify\` program raised: ${lastLine(run.stderr) || "an error"}. Fix it, then call again.`);
	if (/^ok$/i.test(lastLine(run.stdout))) return { verified: true };
	return refuse(
		`Your \`verify\` program did not confirm the model solution. It printed: ${run.stdout.trim().slice(0, 400) || "nothing"}. ` +
			"Solve the problem again: fix the model solution, or the program if that is what is wrong. It must end by printing OK when the final answer holds.",
	);
}

export function solutionCheckOf(details: unknown): SolutionCheck | null {
	const raw = (details as { solutionCheck?: unknown } | null | undefined)?.solutionCheck as Partial<SolutionCheck> | undefined;
	if (!raw || (raw.by !== "python" && raw.by !== "model") || typeof raw.agrees !== "boolean") return null;
	return { by: raw.by, agrees: raw.agrees, ...(typeof raw.note === "string" && raw.note.trim() !== "" ? { note: raw.note.trim() } : {}) };
}

/** What the tutor is told while the problem is open, and only when the two solutions differ. */
export function solutionDoubtSection(check: SolutionCheck | null): string | undefined {
	if (!check || check.agrees) return undefined;
	return [
		"# YOUR MODEL SOLUTION IS IN DOUBT",
		"A second model solved the open problem without seeing your solution and got something else:",
		check.note ?? "It did not reach your final answer.",
		"Solve the problem again from the statement before you judge the learner's work or give a hint. If your model solution is wrong, judge by the right one, and when you conclude, say in the verdict what the solution on the card gets wrong. If yours is right, go on as before and do not mention this.",
	].join("\n");
}

/** The learner's objection to a grade, and what came of it. */
export interface GradeAppeal {
	reason: string;
	at: string;
	/** The grades before it. */
	before: Array<{ skill: string; grade: string }>;
	raised: boolean;
	/** The second grader's answer to the learner. */
	answer: string;
}

export function gradeAppealOf(details: unknown): GradeAppeal | null {
	const raw = (details as { appeal?: unknown } | null | undefined)?.appeal as Partial<GradeAppeal> | undefined;
	if (!raw || typeof raw.reason !== "string" || typeof raw.answer !== "string") return null;
	return { reason: raw.reason, at: typeof raw.at === "string" ? raw.at : "", before: Array.isArray(raw.before) ? raw.before : [], raised: raw.raised === true, answer: raw.answer };
}

export const APPEAL_MAX_CHARS = 2000;
