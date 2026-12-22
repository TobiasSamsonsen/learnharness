/**
 * THE LESSON'S RESULT (owner, 2026-11-13): the summary the teacher gives when it finishes a lesson is kept as the
 * skill's note (read from the transcript, nothing stored), shown on the course page, handed to a later review as an
 * opening reminder, and shown under the finish divider with the skill's new understanding and the next steps.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-lesson-result-"));
process.env.LH_DATA_DIR = TMP_DATA;

const session = await import("../src/core/course-session.ts");
const courses = await import("../src/server/courses.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { GET } = await import("../app/api/chats/[id]/session-result/route.ts");
const card = await import("../components/session-ending.tsx");

import type { LhMessage } from "../src/core/native-messages.ts";
import type { SessionResult } from "../src/core";

const read = async (id: string): Promise<SessionResult> => {
	const res = await GET(new Request("http://x"), { params: Promise.resolve({ id }) });
	assert.equal(res.status, 200);
	return (await res.json()) as SessionResult;
};

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const STAMPS = { api: "faux", provider: "test", model: "faux", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse" };
let t = 1000;
const assistant = (content: unknown[]): LhMessage => ({ id: `m${t}`, role: "assistant", content, ...STAMPS, timestamp: t++ }) as unknown as LhMessage;
const result = (toolCallId: string, toolName: string, details: unknown = null, isError = false): LhMessage =>
	({ id: `m${t}`, role: "toolResult", toolCallId, toolName, content: [{ type: "text", text: "ok" }], details, isError, timestamp: t++ }) as unknown as LhMessage;
const finish = (id: string, summary: unknown, isError = false): LhMessage[] => [
	assistant([{ type: "toolCall", id, name: "finish_lesson", arguments: { summary } }]),
	result(id, "finish_lesson", { grades: [] }, isError),
];

describe("finishSummaryOf", () => {
	it("is the summary of the clean finish_lesson call", () => {
		assert.equal(session.finishSummaryOf(finish("f1", "  Solved it alone. Practice signs.  "))?.summary, "Solved it alone. Practice signs.");
		assert.equal(session.finishSummaryOf([...finish("f1", "first"), ...finish("f2", "second")])?.summary, "first", "the first finish is the finish");
	});

	it("is null for an open lesson, a refused finish, a blank summary and the learner's old marker", () => {
		assert.equal(session.finishSummaryOf([]), null);
		assert.equal(session.finishSummaryOf(finish("f1", "x", true)), null);
		assert.equal(session.finishSummaryOf(finish("f1", "   ")), null);
		assert.equal(session.finishSummaryOf([{ ...session.newLessonFinishedMarker("practice"), timestamp: 5 } as LhMessage]), null);
	});
});

function lessonCourse() {
	const course = courseStore.createCourse("Calc");
	courseStore.updateCourse(course.id, {
		status: "draft",
		draft: { createdAt: "t", summary: "s", skills: [{ key: "s1", name: "Product rule", statement: "Do a", requires: [], restsOn: [] }, { key: "s2", name: "Chain rule", statement: "Do b", requires: [], restsOn: [] }] },
	});
	const approved = courses.approveCourse(course.id);
	assert.ok(approved.ok);
	const [a, b] = approved.value.skills as [string, string];
	const learn = courses.createCourseSession(course.id, "learn", a);
	assert.ok(learn.ok);
	return { courseId: course.id, a, b, chatId: learn.value.id };
}

describe("the lesson note and result", () => {
	it("the skill carries its lesson's note on the course view, and a later session is told", () => {
		const { courseId, a, chatId } = lessonCourse();
		assert.equal(courses.courseView(courseId)!.skills.find((s) => s.id === a)!.lessonNote, undefined, "no finish, no note");
		chatStore.saveMessages(chatId, [...chatStore.getChat(chatId)!.messages, ...finish("f1", "Applied the rule to three factors. Practice: signs.")]);
		const note = courses.courseView(courseId)!.skills.find((s) => s.id === a)!.lessonNote!;
		assert.equal(note.summary, "Applied the rule to three factors. Practice: signs.");
		assert.equal(note.chatId, chatId);
		const later = courses.createCourseSession(courseId, "practice", a);
		assert.ok(later.ok);
		const marker = chatStore.getChat(later.value.id)!.messages[0] as { content: string };
		assert.match(marker.content, /note from its last lesson: Applied the rule to three factors\. Practice: signs\./);
	});

	it("a lesson's own context carries no note (it is the lesson)", () => {
		const { courseId, chatId, a } = lessonCourse();
		chatStore.saveMessages(chatId, [...chatStore.getChat(chatId)!.messages, ...finish("f1", "A note.")]);
		const again = courses.createCourseSession(courseId, "learn", a);
		assert.ok(again.ok);
		assert.ok(!(chatStore.getChat(again.value.id)!.messages[0] as { content: string }).content.includes("note from its last lesson"));
	});

	it("a lesson: the skill from before to after, the summary and the next lesson", async () => {
		const { courseId, a, b, chatId } = lessonCourse();
		assert.equal((await read(chatId)).finished, false, "still open");
		chatStore.saveMessages(chatId, [...chatStore.getChat(chatId)!.messages, ...finish("f1", "Solved the final problem unaided.")]);
		const body = await read(chatId);
		assert.equal(body.finished, true);
		assert.equal(body.courseId, courseId);
		assert.equal(body.courseTitle, "Calc");
		assert.equal(body.skills.length, 1);
		assert.deepEqual([body.skills[0]!.id, body.skills[0]!.name, body.skills[0]!.before], [a, "Product rule", 0]);
		assert.ok(body.skills[0]!.after > 0);
		assert.ok(body.skills[0]!.reviewAt);
		assert.equal(body.summary, "Solved the final problem unaided.");
		assert.deepEqual(body.next, { kind: "lesson", skill: { id: b, name: "Chain rule" } });
		assert.equal((await GET(new Request("http://x"), { params: Promise.resolve({ id: "chat_nope" }) })).status, 404);
	});

	it("practice: how the problems ended and each skill once, from its first value to its last; then the next step", async () => {
		const { courseId, a, b, chatId } = lessonCourse();
		t = Date.now() - 20 * 86_400_000;
		chatStore.saveMessages(chatId, [...chatStore.getChat(chatId)!.messages, ...finish("f1", "Done.")]);
		t = Date.now() - 1000;
		const practice = courses.createCourseSession(courseId, "practice", a);
		assert.ok(practice.ok);
		const problem = (n: number, outcome: string): LhMessage[] => [
			assistant([{ type: "toolCall", id: `p${n}`, name: "problem", arguments: { statement: "x", mode: "recall", modelSolution: "y", skills: [a] } }]), result(`p${n}`, "problem"),
			assistant([{ type: "toolCall", id: `c${n}`, name: "conclude", arguments: { outcome, verdict: "v", rung: null, missClass: null, retest: false } }]), result(`c${n}`, "conclude"),
		];
		chatStore.saveMessages(practice.value.id, [...chatStore.getChat(practice.value.id)!.messages, ...problem(1, "solved"), ...problem(2, "solvedWithHints"), ...problem(3, "dismissed"),
			assistant([{ type: "toolCall", id: "f2", name: "finish_session", arguments: { summary: "Steady work." } }]), result("f2", "finish_session")]);
		const body = await read(practice.value.id);
		assert.deepEqual(body.problems, { total: 2, solved: 1, hinted: 1, unsolved: 0 }, "a dismissed problem does not count");
		assert.equal(body.skills.length, 1);
		assert.notEqual(body.skills[0]!.before, body.skills[0]!.after);
		assert.equal(body.summary, "Steady work.");
		assert.ok(body.next.kind === "lesson" && body.next.skill.id === b, "nothing is due, so the next lesson");
	});

	it("a placement: solid with what it rests on, not yet, and not tested", async () => {
		const { courseId, a, b } = lessonCourse();
		const test = courses.createCourseSession(courseId, "placement");
		assert.ok(test.ok, JSON.stringify(test));
		const answered = (id: string, skill: string, grade: string): LhMessage[] => [
			assistant([{ type: "toolCall", id, name: "probe", arguments: { skill, question: "q" } }]),
			result(id, "probe", { kind: "quiz", correct: grade !== "again", confidence: 90, placementGrade: { skill, grade } }),
		];
		const start = chatStore.getChat(test.value.id)!.messages;
		chatStore.saveMessages(test.value.id, [...start, ...answered("q1", a, "easy"), assistant([{ type: "toolCall", id: "f3", name: "finish_session", arguments: { summary: "s" } }]), result("f3", "finish_session")]);
		assert.deepEqual((await read(test.value.id)).placement, { solid: ["Product rule"], notYet: [], untested: ["Chain rule"] });
		chatStore.saveMessages(test.value.id, [...start, ...answered("q1", a, "easy"), ...answered("q2", b, "again")]);
		assert.deepEqual((await read(test.value.id)).placement, { solid: ["Product rule"], notYet: ["Chain rule"], untested: [] });
	});
});

describe("the result card", () => {
	const base: SessionResult = { courseId: "course_1", courseTitle: "Calc", mode: "learn", finished: true, skills: [{ id: "sk_a", name: "Product rule", before: 1.2, after: 3.1, reviewAt: "2026-11-18T12:00:00Z" }], summary: "Solved it alone. Practice: signs.", next: { kind: "lesson", skill: { id: "sk_b", name: "Chain rule" } } };
	const now = Date.parse("2026-11-13T12:00:00Z");
	const html = (over: Partial<SessionResult> = {}) => renderToStaticMarkup(<card.EndingCardView result={{ ...base, ...over }} now={now} onPractice={() => {}} onNext={() => {}} toCourse={() => {}} />);

	it("says how the problems went, and where it leads", () => {
		assert.equal(card.problemsLine({ total: 3, solved: 2, hinted: 1, unsolved: 0 }), "3 problems: 2 solved, 1 solved with a hint");
		assert.equal(card.problemsLine({ total: 1, solved: 0, hinted: 0, unsolved: 1 }), "1 problem: 1 not solved yet");
		assert.equal(card.problemsLine({ total: 0, solved: 0, hinted: 0, unsolved: 0 }), null);
		assert.equal(card.nextLabel({ kind: "review", due: 1 }), "Review 1 skill");
		assert.equal(card.nextLabel({ kind: "course" }), "Back to course");
		assert.match(html({ mode: "placement", skills: [], placement: { solid: ["Limits"], notYet: [], untested: ["Series"] } }), /Placement finished.*Solid.*Limits.*Not tested.*Series/s);
	});

	it("labels when the review comes", () => {
		assert.equal(card.reviewInLabel("2026-11-18T12:00:00Z", now), "review in 5 days");
		assert.equal(card.reviewInLabel("2026-11-14T00:00:00Z", now), "review tomorrow");
		assert.equal(card.reviewInLabel("2026-11-12T00:00:00Z", now), "due for review now");
		assert.equal(card.reviewInLabel(null, now), null);
	});

	it("shows the skill, its understanding and review date, the summary and the three next steps", () => {
		const out = html();
		assert.match(out, /Product rule/);
		assert.match(out, /1\.2.*3\.1/s);
		assert.match(out, /review in 5 days/);
		assert.match(out, /Solved it alone\./);
		assert.match(out, />Practice this skill</);
		assert.match(out, />Next: Chain rule</);
		assert.match(out, />Back to course</);
	});

	it("leaves out what it does not have", () => {
		const out = html({ next: { kind: "course" }, summary: null, skills: [{ ...base.skills[0]!, after: 1.2, reviewAt: null }] });
		assert.ok(!out.includes("session-result-course"), "the main button is Back to course already");
		assert.ok(!out.includes("ending-summary"));
		assert.match(out, /stays 1\.2/);
		assert.ok(!out.includes("review in"));
	});
});
