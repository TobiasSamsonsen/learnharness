/**
 * The dev-only fake model (src/agent/fake-model/index.ts): the gate, keyword dispatch, the phase chain
 * (probe_done → plan_init → card), keyword grading, and that every scripted tool argument passes the
 * live tool schema.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import type { AssistantMessage, Message, Tool } from "@earendil-works/pi-ai";
import { FAKE_PLAN_NODE, FAKE_PROBE_DONE, FAKE_TOOL_ARGS, fakeConclude, fakeModelEnabled, fakeReply } from "../src/agent/fake-model/index.ts";
import { askInputSchema, explainInputObject, quizInputObject } from "../src/core/question-core.ts";
import { concludeInputObject, problemInputObject } from "../src/agent/tools/practice.ts";
import { researchInputSchema } from "../src/agent/tools/jobs.ts";
import { probeDoneInputSchema } from "../src/core/contracts/probe.ts";

const system = (names: string[], text = "You are the teacher."): Message =>
	({ role: "system", content: text, toolsAdded: names.map((name) => ({ name, description: "", parameters: {} }) as unknown as Tool) }) as unknown as Message;
const user = (text: string): Message => ({ role: "user", content: text, timestamp: 1 }) as Message;
const result = (toolName: string, text: string, isError = false): Message =>
	({ role: "toolResult", toolCallId: "t", toolName, content: [{ type: "text", text }], isError, timestamp: 1 }) as unknown as Message;
const assistantCall = (name: string): Message =>
	({ role: "assistant", content: [{ type: "toolCall", id: "t", name, arguments: {} }], timestamp: 1 }) as unknown as Message;
const custom = (text: string): Message => ({ role: "user", content: text, timestamp: 1 }) as Message;

const PROBER = ["ask_user_question", "probe", "probe_done", "list_sessions", "research"];
const TEACHER = ["ask_user_question", "quiz", "plan_init", "list_sessions", "research"];
const PRACTICE = ["problem", "conclude", "list_sessions"];

const toolCall = (message: AssistantMessage) => message.content.find((part) => part.type === "toolCall");
const text = (message: AssistantMessage) => message.content.filter((part) => part.type === "text").map((part) => part.text).join("");

test("gate: on only with LH_FAKE_MODEL=1 outside production", () => {
	assert.equal(fakeModelEnabled({ LH_FAKE_MODEL: "1", NODE_ENV: "development" } as NodeJS.ProcessEnv), true);
	assert.equal(fakeModelEnabled({ LH_FAKE_MODEL: "1" } as unknown as NodeJS.ProcessEnv), true);
	assert.equal(fakeModelEnabled({ LH_FAKE_MODEL: "1", NODE_ENV: "production" } as NodeJS.ProcessEnv), false);
	assert.equal(fakeModelEnabled({ NODE_ENV: "development" } as NodeJS.ProcessEnv), false);
});

test("scripted tool arguments pass the live schemas", () => {
	assert.ok(Value.Check(askInputSchema, FAKE_TOOL_ARGS.ask_user_question));
	assert.ok(Value.Check(quizInputObject, { ...FAKE_TOOL_ARGS.quiz, nodeId: FAKE_PLAN_NODE }));
	assert.ok(Value.Check(explainInputObject, { ...FAKE_TOOL_ARGS.explain, nodeId: FAKE_PLAN_NODE }));
	assert.ok(Value.Check(problemInputObject, FAKE_TOOL_ARGS.problem));
	assert.ok(Value.Check(researchInputSchema, FAKE_TOOL_ARGS.research));
	assert.ok(Value.Check(probeDoneInputSchema, FAKE_PROBE_DONE));
	assert.ok(Value.Check(concludeInputObject, fakeConclude(true)));
	assert.ok(Value.Check(concludeInputObject, fakeConclude(false)));
});

test("keywords: text scripts, error, tool calls, default", () => {
	assert.match(text(fakeReply([system(PROBER), user("/long")]).message), /wide code block/);
	assert.equal(fakeReply([system(PROBER), user("/error")]).message.stopReason, "error");
	assert.ok(fakeReply([system(PROBER), user("/slow")]).tokensPerSecond < 10);
	assert.equal(toolCall(fakeReply([system(PROBER), user("/tools")]).message)?.name, "list_sessions");
	assert.equal(toolCall(fakeReply([system(PROBER), user("/question")]).message)?.name, "ask_user_question");
	assert.equal(toolCall(fakeReply([system(PROBER), user("/research")]).message)?.name, "research");
	assert.match(text(fakeReply([system(PROBER), user("hello")]).message), /fake model/);
});

test("phase chain: probing concludes the probe, the handoff wake replays the keyword, the plan comes first", () => {
	assert.equal(toolCall(fakeReply([system(PROBER), user("/quiz")]).message)?.name, "probe_done");
	const wake = [system(TEACHER), user("/quiz"), assistantCall("probe_done"), result("probe_done", "ok"), custom("Next: plan the full teaching arc")];
	assert.equal(toolCall(fakeReply(wake).message)?.name, "plan_init");
	const planned = [...wake, assistantCall("plan_init"), result("plan_init", "ok")];
	const quiz = toolCall(fakeReply(planned).message);
	assert.equal(quiz?.name, "quiz");
	assert.equal(quiz?.type === "toolCall" ? quiz.arguments.nodeId : undefined, FAKE_PLAN_NODE);
});

test("/finish: a practice session at once, a lesson through its final problem", () => {
	assert.equal(toolCall(fakeReply([system([...PRACTICE, "finish_session"]), user("/finish")]).message)?.name, "finish_session");
	const lesson = [system([...TEACHER, "explain", "finish_lesson"]), user("/finish"), assistantCall("plan_init"), result("plan_init", "ok")];
	const final = toolCall(fakeReply(lesson).message);
	assert.equal(final?.type === "toolCall" ? final.arguments.type : undefined, "final");
	assert.equal(toolCall(fakeReply([...lesson, assistantCall("explain"), result("explain", "eight times")]).message)?.name, "finish_lesson");
	assert.equal(toolCall(fakeReply([...lesson, assistantCall("finish_lesson"), result("finish_lesson", "ok")]).message), undefined);
});

test("a tool the session never offers is named, not called", () => {
	const reply = fakeReply([system(TEACHER), user("/problem")]).message;
	assert.equal(toolCall(reply), undefined);
	assert.match(text(reply), /problem tool isn't available/);
});

test("grading: tool results and practice answers containing \"wrong\" are incorrect", () => {
	assert.match(text(fakeReply([system(TEACHER), user("/quiz"), assistantCall("quiz"), result("quiz", '{"answers":["Venus"],"correct":false}')]).message), /Not quite/);
	// the result's own instructions speak of a wrong answer whatever the learner picked
	assert.match(text(fakeReply([system(TEACHER), user("/quiz"), assistantCall("quiz"), result("quiz", '{"answers":["Mercury"],"correct":true,"next":"If it was wrong, say so."}')]).message), /Correct/);
	assert.match(text(fakeReply([system(TEACHER), user("/quiz"), assistantCall("quiz"), result("quiz", "Tool quiz not found", true)]).message), /returned an error/);
	const posed = [system(PRACTICE), user("/problem"), assistantCall("problem"), result("problem", "posed")];
	const wrong = toolCall(fakeReply([...posed, user("five is wrong")]).message);
	assert.equal(wrong?.type === "toolCall" ? wrong.arguments.outcome : undefined, "movedOn");
	const right = toolCall(fakeReply([...posed, user("four")]).message);
	assert.equal(right?.type === "toolCall" ? right.arguments.outcome : undefined, "solved");
});

test("attached images are acknowledged in the reaction", () => {
	const answer = { role: "toolResult", toolCallId: "t", toolName: "ask_user_question", isError: false, timestamp: 1,
		content: [{ type: "text", text: "Chemistry" }, { type: "image", data: "AAAA", mimeType: "image/png" }] } as unknown as Message;
	assert.match(text(fakeReply([system(TEACHER), user("/question"), assistantCall("ask_user_question"), answer]).message), /1 image received/);
});

test("background calls: graders submit, compaction and research answer in text", () => {
	assert.equal(toolCall(fakeReply([system(["submit_check"]), user("check")]).message)?.name, "submit_check");
	assert.equal(toolCall(fakeReply([system(["submit_placement_grade"]), user("wrong")]).message)?.type === "toolCall", true);
	assert.match(text(fakeReply([system([], "You are the session-compaction summarizer."), user("x")]).message), /compaction summary/);
	assert.match(text(fakeReply([system(["web_search"], "You are a research specialist."), user("x")]).message), /research brief/);
});
