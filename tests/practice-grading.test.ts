/**
 * THE PRACTICE GRADER (owner, 2026-11-09): a second model grades each tagged
 * skill of a concluded problem from its whole transcript. Pure span/render
 * logic, the afterToolCall hook (with a stub grader), and how the fold reads
 * the grades from the conclude result.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { AfterToolCallContext } from "@earendil-works/pi-agent-core";

import { installPracticeGrader, practiceGradeHook } from "../src/agent/practice-grade.ts";
import { gradesForSkills, graderPrompt } from "../src/agent/subagents/grader.ts";
import { concludeGradesOf, foldSkills, skillEventsOf, understandingOf } from "../src/core/mastery.ts";
import { problemSpanOf, renderProblemSpan, taggedSkillsOf } from "../src/core/practice-grading.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

const STAMPS = { api: "faux", provider: "test", model: "faux", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse" };
let t = 1000;
const assistant = (content: unknown[]): LhMessage => ({ role: "assistant", content, ...STAMPS, timestamp: t++ }) as unknown as LhMessage;
const result = (toolCallId: string, toolName: string, details: unknown = null, isError = false): LhMessage =>
	({ role: "toolResult", toolCallId, toolName, content: [{ type: "text", text: "ok" }], details, isError, timestamp: t++ }) as unknown as LhMessage;
const thinking = (text: string, confidence = 30): LhMessage =>
	({ id: `m${t}`, role: "custom", customType: "practice-thinking", content: `Your thinking:\n${text}\n\n[Confidence: ${confidence}% — how sure the learner says they are of this answer.]`, display: true, timestamp: t++ }) as unknown as LhMessage;

const pose = (id: string, skills: string[]): LhMessage[] => [
	assistant([{ type: "toolCall", id, name: "problem", arguments: { statement: "Solve y' + y = 1", mode: "recall", modelSolution: "y = 1 + Ce^{-x}", skills } }]),
	result(id, "problem"),
];
const concludeCall = (id: string, args: Record<string, unknown> = {}): LhMessage =>
	assistant([{ type: "toolCall", id, name: "conclude", arguments: { outcome: "solvedWithHints", verdict: "Fixed after a hint.", rung: "R1", missClass: "execution", retest: false, ...args } }]);

/** An earlier concluded problem, then the one under test. */
const record = (): LhMessage[] => [
	...pose("old", ["sk_old"]),
	concludeCall("oldc"),
	result("oldc", "conclude"),
	...pose("p1", ["sk_a", "sk_b"]),
	thinking("I think y = 1"),
	assistant([{ type: "text", text: "Check the constant." }]),
	thinking("(no words)", 70),
	assistant([{ type: "toolCall", id: "r1", name: "read_sketch", arguments: { sketchId: "sk_1", reading: "y=1+Ce^{-x}", uncertain: [] } }]),
	result("r1", "read_sketch"),
	concludeCall("c1"),
];

describe("problem span", () => {
	it("runs from the newest clean pose through the conclude call, leaving earlier problems out", () => {
		const span = problemSpanOf(record(), "c1");
		assert.equal((span[0] as { content: Array<{ id: string }> }).content[0]!.id, "p1");
		assert.equal((span.at(-1) as unknown as { content: Array<{ id: string }> }).content[0]!.id, "c1");
		assert.deepEqual(taggedSkillsOf(span), ["sk_a", "sk_b"]);
	});

	it("is empty when the conclude call is absent, and a refused pose does not open a span", () => {
		assert.deepEqual(problemSpanOf(record(), "nope"), []);
		const refused: LhMessage[] = [
			assistant([{ type: "toolCall", id: "bad", name: "problem", arguments: { skills: ["sk_x"] } }]),
			result("bad", "problem", null, true),
			concludeCall("c2"),
		];
		assert.deepEqual(problemSpanOf(refused, "c2"), []);
	});

	it("renders the problem, the committed solution, the learner's work with its confidence, the tutor, the read-back and the conclusion", () => {
		const text = renderProblemSpan(problemSpanOf(record(), "c1"), "c1");
		assert.match(text, /PROBLEM \(recall\): Solve y' \+ y = 1/);
		assert.match(text, /COMMITTED MODEL SOLUTION.*y = 1 \+ Ce\^\{-x\}/);
		assert.match(text, /LEARNER \(work submitted\):\nYour thinking:\nI think y = 1[\s\S]*Confidence: 30%/);
		assert.match(text, /TUTOR: Check the constant\./);
		assert.match(text, /SKETCH READ-BACK.*y=1\+Ce\^\{-x\}/);
		assert.match(text, /TUTOR'S CONCLUSION: outcome solvedWithHints, hint rung R1, miss class execution\. Verdict: Fixed after a hint\./);
		assert.ok(!text.includes("sk_old"), "an earlier problem is not in the evidence");
	});

	it("includes the learner's sketch dispute text when present", () => {
		const withDispute: LhMessage[] = [
			...record().slice(0, -1),
			{ id: "d1", role: "custom", customType: "sketch-dispute", content: "dispute", details: { text: "max(f'(x)), ikke absoluttverdi" }, display: true, timestamp: t++ } as unknown as LhMessage,
			concludeCall("c1"),
		];
		const text = renderProblemSpan(problemSpanOf(withDispute, "c1"), "c1");
		assert.match(text, /LEARNER disputes the read-back of their sketch: max\(f'\(x\)\), ikke absoluttverdi/);
	});
});

describe("grader helpers", () => {
	it("keeps only listed skills, the last entry per skill, and leaves a skipped skill absent", () => {
		const grades = gradesForSkills(
			{ grades: [{ skill: "sk_a", grade: "good" }, { skill: "sk_a", grade: "hard" }, { skill: "sk_z", grade: "easy" }] },
			[{ id: "sk_a" }, { id: "sk_b" }],
		);
		assert.deepEqual(grades, [{ skill: "sk_a", grade: "hard" }]);
	});

	it("the prompt lists the skills and the problem size", () => {
		const prompt = graderPrompt({ skills: [{ id: "sk_a", name: "Alpha" }], transcript: "T", difficulty: "short" });
		assert.match(prompt, /PROBLEM SIZE: short/);
		assert.match(prompt, /- sk_a: Alpha/);
	});
});

describe("the practice grade hook", () => {
	afterEach(() => installPracticeGrader(null));
	const skills = () => [{ id: "sk_a", name: "Alpha" }, { id: "sk_b", name: "Beta" }];
	const callOf = (messages: LhMessage[], toolName = "conclude", isError = false): AfterToolCallContext => {
		const message = messages.at(-1) as unknown as { content: Array<{ id: string; type: string; name: string }> };
		const toolCall = message.content.find((b) => b.type === "toolCall")!;
		return { assistantMessage: message, toolCall: { ...toolCall, name: toolName }, args: {}, result: { content: [], details: null }, isError, context: { systemPrompt: "", messages } } as unknown as AfterToolCallContext;
	};

	it("grades the live span and writes the grades into the result's details", async () => {
		let seen = "";
		installPracticeGrader(async (input) => {
			seen = input.transcript;
			assert.deepEqual(input.skills, [{ id: "sk_a", name: "Alpha" }, { id: "sk_b", name: "Beta" }]);
			return { grades: [{ skill: "sk_a", grade: "hard" }, { skill: "sk_b", grade: "good" }] };
		});
		const out = await practiceGradeHook({ courseSkills: skills })(callOf(record()));
		assert.deepEqual(out, { details: { grades: [{ skill: "sk_a", grade: "hard" }, { skill: "sk_b", grade: "good" }] } });
		assert.match(seen, /SKETCH READ-BACK/, "the read-back from the same turn is in the evidence");
	});

	it("adds the assistant message when the live list does not hold it yet", async () => {
		installPracticeGrader(async () => ({ grades: [{ skill: "sk_a", grade: "good" }] }));
		const messages = record();
		const ctx = callOf(messages);
		const out = await practiceGradeHook({ courseSkills: skills })({ ...ctx, context: { ...ctx.context, messages: messages.slice(0, -1) } as never });
		assert.deepEqual(out, { details: { grades: [{ skill: "sk_a", grade: "good" }] } });
	});

	it("a grader that throws records no grades and the reason, so a cautious default applies", async () => {
		installPracticeGrader(async () => {
			throw new Error("boom");
		});
		const original = console.warn;
		console.warn = () => {};
		try {
			assert.deepEqual(await practiceGradeHook({ courseSkills: skills })(callOf(record())), { details: { grades: [], gradeError: "boom" } });
		} finally {
			console.warn = original;
		}
	});

	it("a stopped turn records no grades and no reason", async () => {
		const stop = new AbortController();
		installPracticeGrader(async () => {
			stop.abort();
			throw new Error("aborted");
		});
		assert.deepEqual(await practiceGradeHook({ courseSkills: skills })(callOf(record()), stop.signal), { details: { grades: [] } });
	});

	it("hands the session's model to the grader and records a fallback grading and its reason", async () => {
		const sessionModel = { provider: "anthropic", id: "claude-sonnet-5-5" };
		let seenSession: unknown;
		installPracticeGrader(async (_input, _signal, session) => {
			seenSession = session;
			return { grades: [{ skill: "sk_a", grade: "hard" }], gradedBy: "session", gradeError: "out of credit (Google)" };
		});
		const out = await practiceGradeHook({ courseSkills: skills, sessionModel })(callOf(record()));
		assert.deepEqual(seenSession, sessionModel);
		assert.deepEqual(out, { details: { grades: [{ skill: "sk_a", grade: "hard" }], gradedBy: "session", gradeError: "out of credit (Google)" } });
	});

	it("when nothing graded, the reason rides beside the empty list", async () => {
		installPracticeGrader(async () => ({ grades: [], gradeError: "out of credit (Google)" }));
		assert.deepEqual(await practiceGradeHook({ courseSkills: skills })(callOf(record())), { details: { grades: [], gradeError: "out of credit (Google)" } });
	});

	it("does nothing outside a course session, for other tools, for a refused conclude, or with no grader installed", async () => {
		installPracticeGrader(async () => ({ grades: [{ skill: "sk_a", grade: "good" }] }));
		assert.equal(await practiceGradeHook({})(callOf(record())), undefined);
		assert.equal(await practiceGradeHook({ courseSkills: skills })(callOf(record(), "read_sketch")), undefined);
		assert.equal(await practiceGradeHook({ courseSkills: skills })(callOf(record(), "conclude", true)), undefined);
		installPracticeGrader(null);
		assert.equal(await practiceGradeHook({ courseSkills: skills })(callOf(record())), undefined);
	});
});

describe("the fold reads the grader's grades", () => {
	it("result details win over the tutor's own grades; details with no grades never fall back to the tutor's", () => {
		const args = { grades: [{ skill: "sk_a", grade: "easy" }] };
		assert.equal(concludeGradesOf(args, { grades: [{ skill: "sk_a", grade: "hard" }] }).get("sk_a"), "hard");
		assert.equal(concludeGradesOf(args, { grades: [] }).get("sk_a"), undefined, "a failed grader falls to the outcome default, not the tutor");
		assert.equal(concludeGradesOf(args, null).get("sk_a"), "easy", "records from before the grader keep the tutor's grades");
	});

	it("a solve whose grader ran but gave the skill no grade falls to hard, never good; other outcomes keep their defaults", () => {
		const link = { courseId: "c", mode: "review", skillIds: ["sk_a"] } as never;
		const grade = (outcome: string, details: unknown) => {
			const messages = [...pose("p1", ["sk_a"]), concludeCall("c1", { outcome }), result("c1", "conclude", details)];
			return skillEventsOf(messages, link)[0]!.grade;
		};
		assert.equal(grade("solved", { grades: [] }), "hard", "a failed grader");
		assert.equal(grade("solved", { grades: [{ skill: "sk_other", grade: "good" }] }), "hard", "a skipped skill");
		assert.equal(grade("solved", { grades: [{ skill: "sk_a", grade: "good" }] }), "good", "a real grade stands");
		assert.equal(grade("solved", null), undefined, "no grader at all: the outcome default (good) applies");
		assert.equal(grade("taught", { grades: [] }), undefined, "taught keeps its default (again)");
		assert.equal(grade("solved", { grades: [], gradeError: "out of credit (Google)" }), "hard", "the failure reason changes nothing in the fold");
		assert.equal(grade("solved", { grades: [{ skill: "sk_a", grade: "good" }], gradedBy: "session", gradeError: "x" }), "good", "a fallback grade counts like any other");
	});

	it("a hint-assisted solve graded hard moves understanding less than the tutor's good", () => {
		const link = { courseId: "c", mode: "review", skillIds: ["sk_a", "sk_b"] } as never;
		const fold = (grade: string) => {
			const messages = [...pose("p1", ["sk_a"]), concludeCall("c1"), result("c1", "conclude", { grades: [{ skill: "sk_a", grade }] })];
			const states = foldSkills(skillEventsOf(messages, link), () => []);
			return understandingOf(states.get("sk_a")!);
		};
		assert.ok(fold("hard") < fold("good"));
		assert.ok(fold("good") < fold("easy"));
	});

	it("wires surrendered state from practice-thinking dontKnow into conclude validation", async () => {
		const { createPracticeGate, concludeTool } = await import("../src/agent/tools/practice.ts");
		const { draftProblems } = await import("../src/core/course-draft.ts");
		const messages = [
			...pose("p_surr", ["sk_a"]),
			{
				id: "m_dk",
				role: "custom",
				customType: "practice-thinking",
				content: "I don't know",
				display: true,
				details: { problemCallId: "p_surr", dontKnow: true },
				timestamp: 100,
			} as unknown as LhMessage,
		];
		const gate = createPracticeGate({
			chatId: "c_surr",
			chatStore: { getChat: () => ({ messages }) },
		});
		assert.equal(gate.surrendered, true);
		const refused = await concludeTool(gate).execute("c_try", {
			outcome: "solved",
			rung: "R0",
			verdict: "nope",
			missClass: null,
			retest: false,
		});
		assert.equal(refused.isError, true);

		// Cross-course global cycle check in draftProblems
		const existing = new Map([
			["sk_a", { id: "sk_a", name: "A", statement: "A", requires: [], restsOn: [], createdAt: "t" }],
			["sk_b", { id: "sk_b", name: "B", statement: "B", requires: ["sk_a"], restsOn: [], createdAt: "t" }],
		]);
		const probs = draftProblems(
			[
				{ key: "a", name: "A", statement: "A", reuse: "sk_a", requires: ["b"], restsOn: [] },
				{ key: "b", name: "B", statement: "B", reuse: "sk_b", requires: [], restsOn: [] },
			],
			{ skills: existing, nodeIds: new Set() },
		);
		assert.ok(probs.some((p) => /cycle/i.test(p)), `expected cycle error, got ${JSON.stringify(probs)}`);
	});

	it("P1.8: openMisses requires spacing + grader good/easy and preserves missClass/rung/verdict", async () => {
		const { concludedProblemsOf, openMisses, MISS_CLOSE_SPACING_MS } = await import("../src/core/missed-problems.ts");
		const { coursePromptSection } = await import("../src/core/course-session.ts");
		const base = 1_700_000_000_000;
		const miss = {
			chatId: "c1",
			at: base,
			statement: "Find the energy balance",
			skills: ["sk_a"],
			outcome: "solvedWithHints" as const,
			missClass: "discrimination",
			rung: "R2",
			verdict: "Wrong heat-loss sign",
		};
		// Same session 5 min later: does NOT close the miss
		const tooSoon = { chatId: "c1", at: base + 5 * 60_000, statement: "Another", skills: ["sk_a"], outcome: "solved" as const, graderGrades: { sk_a: "good" } };
		assert.equal(openMisses([miss, tooSoon]).length, 1);
		// Different session, but grader rated hard: does NOT close the miss
		const graderHard = { chatId: "c2", at: base + 60_000, statement: "Another", skills: ["sk_a"], outcome: "solved" as const, graderGrades: { sk_a: "hard" } };
		assert.equal(openMisses([miss, graderHard]).length, 1);
		// Same session >= 12h later with grader good: CLOSES the miss
		const spacedGood = { chatId: "c1", at: base + MISS_CLOSE_SPACING_MS + 1, statement: "Another", skills: ["sk_a"], outcome: "solved" as const, graderGrades: { sk_a: "good" } };
		assert.equal(openMisses([miss, spacedGood]).length, 0);

		const prompt = coursePromptSection("practice", "Kyb", [{ id: "sk_a", name: "Energy balance", statement: "s", understanding: 3, learned: true, known: false, needsReview: true }], false, [
			{ statement: miss.statement, skillNames: ["Energy balance"], how: "needed hints", date: "2026-12-09", missClass: "discrimination", rung: "R2", verdict: "Wrong heat-loss sign" },
		]);
		assert.match(prompt, /discrimination · R2/);
		assert.match(prompt, /Wrong heat-loss sign/);

		// concludedProblemsOf extracts missClass, rung, verdict, and graderGrades
		const msgs = [
			...pose("p_diag", ["sk_a"]),
			concludeCall("c_diag", { outcome: "solvedWithHints", missClass: "execution", rung: "R1", verdict: "dropped minus sign" }),
			result("c_diag", "conclude", { grades: [{ skill: "sk_a", grade: "hard" }] }),
		];
		const extracted = concludedProblemsOf(msgs, "chat_x");
		assert.equal(extracted[0]!.missClass, "execution");
		assert.equal(extracted[0]!.rung, "R1");
		assert.equal(extracted[0]!.verdict, "dropped minus sign");
		assert.deepEqual(extracted[0]!.graderGrades, { sk_a: "hard" });
	});
});
