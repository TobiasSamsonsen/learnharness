/** solution-check: a program's word on the model solution, what the tutor is told, and the records read back. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { gradeAppealOf, judgeSolutionRun, solutionCheckOf, solutionDoubtSection } from "../src/core/solution-check.ts";
import { installSolutionVerifier } from "../src/agent/solution-verify.ts";
import { practiceTools, createPracticeGate } from "../src/agent/tools/practice.ts";
import { appealed } from "../src/agent/subagents/grade-appeal.ts";

const run = (stdout: string, extra = {}) => ({ ok: true, stdout, stderr: "", timedOut: false, ...extra });

describe("the program that checks a model solution", () => {
	it("confirms only by ending with OK", () => {
		assert.deepEqual(judgeSolutionRun(run("x = 2\nOK\n")), { verified: true });
		for (const outcome of [run("x = 3"), run(""), run("OK then 4"), run("", { ok: false, stderr: "Traceback\nZeroDivisionError" }), run("OK", { timedOut: true })]) assert.equal(judgeSolutionRun(outcome).verified, false);
	});
});

describe("what is told and shown", () => {
	it("tells the tutor only about a doubt", () => {
		assert.equal(solutionDoubtSection(null), undefined);
		assert.equal(solutionDoubtSection({ by: "model", agrees: true }), undefined);
		assert.match(solutionDoubtSection({ by: "model", agrees: false, note: "x = 5" })!, /x = 5/);
	});
	it("reads records defensively", () => {
		assert.equal(solutionCheckOf({ solutionCheck: { by: "guess", agrees: true } }), null);
		assert.deepEqual(solutionCheckOf({ solutionCheck: { by: "model", agrees: false, note: " 4 " } }), { by: "model", agrees: false, note: "4" });
		assert.equal(gradeAppealOf({ appeal: { reason: "x" } }), null);
	});
});

describe("an objection to a grade", () => {
	it("can raise a grade and never lower one", () => {
		const before = [{ skill: "a", grade: "hard" as const }, { skill: "b", grade: "good" as const }];
		assert.deepEqual(appealed(before, [{ skill: "a", grade: "good" }, { skill: "b", grade: "again" }]), { raised: true, grades: [{ skill: "a", grade: "good" }, { skill: "b", grade: "good" }] });
		assert.equal(appealed(before, [{ skill: "a", grade: "hard" }]).raised, false);
	});
});

describe("posing a problem", () => {
	afterEach(() => installSolutionVerifier(null));
	const pose = async (verify: string | undefined, problems: string[]) => {
		const watched: string[] = [];
		installSolutionVerifier({ verify: async () => problems, watch: (p) => watched.push(p.callId), found: async () => null });
		const ctx = { chatId: "c", chatStore: { getChat: () => null } } as never;
		const gate = createPracticeGate(ctx);
		const result = await practiceTools(ctx, gate).problem!.execute("call1", { statement: "Solve $x+1=3$.", mode: "recall", modelSolution: "$x=2$", ...(verify ? { verify } : {}) } as never);
		return { watched, posed: gate.problemActive, details: result.details as { solutionCheck?: unknown } | null };
	};
	it("is refused when its program disagrees with its solution", async () => {
		const { posed, watched } = await pose("print(3)", ["It printed: 3"]);
		assert.equal(posed, false);
		assert.deepEqual(watched, []);
	});
	it("keeps the program's word, and needs no second model then", async () => {
		const { posed, watched, details } = await pose("print('OK')", []);
		assert.equal(posed, true);
		assert.deepEqual(details?.solutionCheck, { by: "python", agrees: true });
		assert.deepEqual(watched, []);
	});
	it("hands a problem without a program to the second model", async () => {
		const { posed, watched } = await pose(undefined, []);
		assert.equal(posed, true);
		assert.deepEqual(watched, ["call1"]);
	});
});
