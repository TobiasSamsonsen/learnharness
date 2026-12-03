import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";
import type { LhMessage } from "../src/core/native-messages.ts";
import { projectView } from "../src/core/view.ts";
import { capPlacementGrade } from "../src/agent/subagents/placement-grader.ts";
import { gradePlacementSubmission, installPlacementGrader } from "../src/agent/placement-grade.ts";
import { shortStatementProblems } from "../src/core/difficulty.ts";
import { admitPracticeProblem } from "../src/agent/tools/practice.ts";
import { skippedLessonPartsOf } from "../src/core/missed-problems.ts";
import type { PlanTree } from "../src/core/contracts/plan.ts";

// Fixes from the tutor review of 2026-12-03 (owner decisions).

let ts = 1000;
const assistant = (content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"] = "toolUse"): LhMessage =>
	({
		id: "a_" + ts,
		role: "assistant",
		content,
		api: "faux",
		provider: "faux",
		model: "faux",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason,
		timestamp: ts++,
	}) as unknown as LhMessage;
const result = (toolCallId: string, toolName: string, isError = false): LhMessage =>
	({ id: "r_" + ts, role: "toolResult", toolCallId, toolName, content: [{ type: "text", text: "ok" }], details: {}, isError, timestamp: ts++ }) as unknown as LhMessage;
const call = (id: string, name: string, args: Record<string, unknown> = {}) => ({ type: "toolCall", id, name, arguments: args }) as ToolCall;
const texts = (messages: LhMessage[]) =>
	projectView(messages).flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text));

describe("text after probe_done is not shown", () => {
	it("hides a text-only message right after a successful probe_done result (chat 2026-11-30, A[8])", () => {
		const messages = [
			assistant([call("pd", "probe_done", { assessment: {} })]),
			result("pd", "probe_done"),
			assistant([{ type: "text", text: "I asked you two questions, and they showed that this lesson has to start from scratch." }], "stop"),
		];
		assert.deepEqual(texts(messages), []);
	});

	it("hides it while it streams too (no stop reason yet)", () => {
		const messages = [
			assistant([call("pd", "probe_done")]),
			result("pd", "probe_done"),
			assistant([{ type: "text", text: "I asked you two questions" }], "toolUse"),
		];
		assert.deepEqual(texts(messages), []);
	});

	it("keeps text after a refused probe_done, and text after any other result", () => {
		const refused = [assistant([call("pd", "probe_done")]), result("pd", "probe_done", true), assistant([{ type: "text", text: "Kartleggingen fortsetter." }], "stop")];
		assert.deepEqual(texts(refused), ["Kartleggingen fortsetter."]);
		const finished = [assistant([call("f", "finish_session")]), result("f", "finish_session"), assistant([{ type: "text", text: "Resultat av nivåtesten" }], "stop")];
		assert.deepEqual(texts(finished), ["Resultat av nivåtesten"]);
	});
});

describe("placement grades are capped by cause", () => {
	const known = { finalCorrect: true, allPartsAttempted: true, methodKnown: true };
	it("method not known or a part not attempted is again (retest E[34])", () => {
		assert.equal(capPlacementGrade("hard", { ...known, finalCorrect: false, allPartsAttempted: false }), "again");
		assert.equal(capPlacementGrade("good", { ...known, methodKnown: false }), "again");
	});
	it("a slip in a known method is at most hard (retest E[86])", () => {
		assert.equal(capPlacementGrade("good", { ...known, finalCorrect: false }), "hard");
		assert.equal(capPlacementGrade("hard", { ...known, finalCorrect: false }), "hard");
		assert.equal(capPlacementGrade("again", { ...known, finalCorrect: false }), "again");
	});
	it("a correct answer keeps the grader's grade", () => {
		assert.equal(capPlacementGrade("easy", known), "easy");
	});
	it("an ungraded open answer falls back to again, not hard", async () => {
		installPlacementGrader(null);
		const graded = await gradePlacementSubmission({
			callBlock: { name: "recall", arguments: { question: "q", correctAnswer: "a" } },
			answer: { kind: "explain", text: "some work" } as never,
			skill: { id: "sk", name: "Skill" },
		});
		assert.equal(graded.grade, "again");
	});
});

describe("Short problems", () => {
	it("refuses a substitute-back check (practice 2026-11-30)", () => {
		const out = shortStatementProblems("Finn en partikulær løsning av y'' - 3y' + 2y = 4e^{2x}.\n\nSett svaret inn i ligningen for å sjekke det før du leverer.");
		assert.equal(out.length, 1);
		assert.match(out[0]!, /substitute/);
		assert.equal(shortStatementProblems("Verify your answer by substituting it back into the equation.").length, 1);
	});
	it("refuses a statement split into parts", () => {
		assert.equal(shortStatementProblems("Gitt f(x).\na) Finn f'(x).\nb) Finn f'(1).").length, 1);
		assert.equal(shortStatementProblems("Gitt f(x).\n1. Finn y_1.\n2. Vis at feilen er O(h^2).").length, 1);
	});
	it("lets a one-result problem with a one-value check through", () => {
		assert.deepEqual(shortStatementProblems("Finn y_p for y'' + 4y = 8. Sett inn x = 0 i svaret ditt og se at det stemmer med y(0)."), []);
	});
	it("the problem tool refuses it only at Short", () => {
		const gate = { problemActive: false };
		const statement = "Løs y' = 2y. Sett løsningen inn i ligningen for å kontrollere.";
		assert.ok(admitPracticeProblem(gate, { statement }, undefined, "problem", { difficulty: "short" }));
		assert.equal(admitPracticeProblem(gate, { statement }, undefined, "problem", { difficulty: "medium" }), undefined);
	});
});

describe("skipped lesson parts become misses", () => {
	const tree: PlanTree = {
		version: 1,
		nodes: [
			{ id: "distinkte", title: "Distinkte lineære faktorer" },
			{ id: "kvadratisk", title: "Irreduserbar andregrad", summary: "ln + arctan" },
			{ id: "polydiv", title: "Polynomdivisjon først" },
		],
		edges: [],
	};
	it("only the nodes the tutor names in finish_lesson (Delbrøk 2026-11-30)", () => {
		const messages = [assistant([call("fl", "finish_lesson", { summary: "s", skipped: ["kvadratisk", "polydiv", "not-a-node"] })]), result("fl", "finish_lesson")];
		const out = skippedLessonPartsOf(messages, tree, "chat1", ["sk_delbrok"]);
		assert.deepEqual(out.map((p) => p.statement), ["Skipped in the lesson: Irreduserbar andregrad (ln + arctan)", "Skipped in the lesson: Polynomdivisjon først"]);
		assert.ok(out.every((p) => p.skippedInLesson && p.skills[0] === "sk_delbrok"));
	});
	it("nothing when the finish was refused or names nothing", () => {
		const refused = [assistant([call("fl", "finish_lesson", { summary: "s", skipped: ["polydiv"] })]), result("fl", "finish_lesson", true)];
		assert.deepEqual(skippedLessonPartsOf(refused, tree, "c", ["sk"]), []);
		const none = [assistant([call("fl", "finish_lesson", { summary: "s" })]), result("fl", "finish_lesson")];
		assert.deepEqual(skippedLessonPartsOf(none, tree, "c", ["sk"]), []);
	});
});
