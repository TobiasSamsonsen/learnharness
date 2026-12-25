/**
 * The second look at a practice problem's model solution (docs/student-tools.md 6), on the `checker` role, in two calls: the
 * model solves the problem without seeing any solution, and then its answers are held against the author's. One call that
 * saw both would lean on the solution it is meant to test.
 */
import { Type, type Static } from "typebox";
import type { SolutionCheck } from "../../core/solution-check.ts";
import type { PiEngine } from "../models.ts";
import { runSubmitAgent } from "./submit-agent.ts";

const SOLVE = `You solve one practice problem from a university course, from scratch, carefully and completely. Compute every number and check your result where you can (put it back in, take another way, look at the units).

Then submit:
- answers: the final answer to every question the problem asks, one line each, starting with the part's label when it has parts. For a proof or an explanation: the key argument in a sentence.
- broken: ONLY when the problem cannot be answered as it stands (something is missing or contradicts itself): what is wrong. Leave it empty when the problem is sound.`;

const COMPARE = `Two people solved the same problem. Decide whether their final answers mean the same.

They agree when the results are equal, also when written differently: equivalent expressions, another order, an equal rounding, a different but valid choice (a multiple of an eigenvector, another basis of the same space, another constant of integration), a proof by another route. They disagree when at least one result cannot be right if the other is.

Submit agrees, and when they disagree, difference: one sentence with the part and both results. Do not decide who is right.`;

const solveSchema = Type.Object({
	answers: Type.String({ minLength: 1, description: "The final answer to every question asked, one line each" }),
	broken: Type.Optional(Type.String({ description: "Only when the problem cannot be answered as it stands" })),
});
const compareSchema = Type.Object({
	agrees: Type.Boolean({ description: "true when the final answers mean the same" }),
	difference: Type.Optional(Type.String({ description: "Only when they disagree: the part and both results, in one sentence" })),
});

export async function checkSolution(input: { statement: string; modelSolution: string }, deps: { engine: PiEngine | undefined; signal?: AbortSignal }): Promise<SolutionCheck> {
	const common = { role: "checker" as const, engine: deps.engine, signal: deps.signal, onStep: () => {}, maxTurns: 3 };
	const solved = await runSubmitAgent({
		...common,
		toolName: "submit_solution",
		toolDescription: "Submit your final answers.",
		parameters: solveSchema,
		fill: (v: Static<typeof solveSchema>) => v,
		systemPrompt: SOLVE,
		prompt: `PROBLEM:\n${input.statement}`,
		neverSubmitted: "the solution checker never submitted",
	});
	if (solved.broken?.trim()) return { by: "model", agrees: false, note: `It found the problem unsound: ${solved.broken.trim()}` };
	const verdict = await runSubmitAgent({
		...common,
		toolName: "submit_comparison",
		toolDescription: "Submit whether the two final answers mean the same.",
		parameters: compareSchema,
		fill: (v: Static<typeof compareSchema>) => v,
		systemPrompt: COMPARE,
		prompt: `PROBLEM:\n${input.statement}\n\nFIRST SOLUTION:\n${input.modelSolution}\n\nSECOND SOLUTION'S ANSWERS:\n${solved.answers}`,
		neverSubmitted: "the solution comparison was never submitted",
	});
	return verdict.agrees ? { by: "model", agrees: true } : { by: "model", agrees: false, note: verdict.difference?.trim() || `It got: ${solved.answers.trim().slice(0, 400)}` };
}
