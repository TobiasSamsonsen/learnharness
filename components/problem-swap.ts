/** Trade the problem in front of the learner for another (docs/student-tools.md 2). */
export type ProblemSwap = "shorter" | "known";

/** What the learner's message says. The practice prompt ("Swaps") names both. */
export const SWAP_TEXT: Record<ProblemSwap, string> = {
	shorter: "Give me a shorter one: the same skill, with less work.",
	known: "I know this already. Give me one quick check of it, and move on if I get it right.",
};
