/**
 * The seam for checking a practice problem's model solution (docs/student-tools.md 6, core/solution-check.ts). The server
 * installs the real one (server/solution-check.ts); with nothing installed, as in unit tests, no solution is checked.
 */
import type { AfterToolCallContext, AfterToolCallResult } from "@earendil-works/pi-agent-core";
import type { SolutionCheck } from "../core/solution-check.ts";

export interface PosedProblem {
	chatId: string;
	callId: string;
	/** The whole statement, its parts included. */
	statement: string;
	modelSolution: string;
}

export interface SolutionVerifier {
	/** Run the author's program. Problems for the author, empty when it confirms the solution; null when nothing could run it. */
	verify(program: string, signal?: AbortSignal): Promise<string[] | null>;
	/** Have another model solve the problem while the learner works. Returns at once. */
	watch(problem: PosedProblem): void;
	/** What came of it, waiting a little for one that is almost there. */
	found(chatId: string, callId: string, waitMs: number, signal?: AbortSignal): Promise<SolutionCheck | null>;
}

let installed: SolutionVerifier | null = null;
export function installSolutionVerifier(verifier: SolutionVerifier | null): void {
	installed = verifier;
}
export const solutionVerifier = (): SolutionVerifier | null => installed;

/** The longest a conclusion waits for a second solution that is still being worked out. */
const CONCLUDE_WAIT_MS = 8000;

type Hook = (call: AfterToolCallContext, signal?: AbortSignal) => Promise<AfterToolCallResult | undefined>;

/** The conclude result carries the check beside the grades, so the card shows it on every device. */
export function withSolutionCheck(chatId: string, problemCallId: () => string | undefined, hook: Hook | undefined): Hook {
	return async (call, signal) => {
		const mine = call.toolCall.name === "conclude" && !call.isError;
		// read before the grader: a new pose would replace the id
		const problem = mine ? problemCallId() : undefined;
		const [graded, check] = await Promise.all([hook?.(call, signal), problem && installed ? installed.found(chatId, problem, CONCLUDE_WAIT_MS, signal).catch(() => null) : null]);
		if (!check) return graded;
		return { ...graded, details: { ...(graded?.details as object | undefined), solutionCheck: check } };
	};
}
