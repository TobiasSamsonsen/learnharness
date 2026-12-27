/**
 * continue: what the start screen's big card offers (docs/ui-overhaul-plan.md C3). Pure, fixed `now`.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTINUE_MAX_AGE_MS, openWork, pickContinue } from "../src/core/continue.ts";
import type { ChatCourseLink, CourseMode, TodayCourse } from "../src/core/contracts.ts";
import { activeNavHref, isFocusRoute } from "../components/shell/nav.tsx";
import { leaveTarget } from "../components/sidebar.tsx";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
const link = (mode: CourseMode, courseId = "c1"): ChatCourseLink => ({ courseId, mode, skillIds: ["s1"] });
const chat = (id: string, hoursAgo: number, over: object = {}) => ({ id, title: id, updatedAt: at(hoursAgo), messageCount: 4, pendingQuestion: false, pendingProblem: false, ...over });
const today = (over: Partial<TodayCourse> = {}): TodayCourse => ({ courseId: "c1", title: "Calc", reviewDue: 0, reviewBatch: 0, lessons: [], ...over });
const pick = (chats: ReturnType<typeof chat>[], courses: TodayCourse[] = [], titles: [string, string][] = [["c1", "Calc"]]) =>
	pickContinue({ chats, today: courses, courseTitles: new Map(titles), now: NOW });

describe("openWork", () => {
	it("a started lesson is open until it is finished", () => {
		assert.equal(openWork(chat("a", 1, { course: link("learn") })), "lesson");
		assert.equal(openWork(chat("a", 1, { course: link("learn"), finished: true })), null);
		assert.equal(openWork(chat("a", 1, { course: link("learn"), messageCount: 0 })), null, "opened, never used");
	});
	it("practice is open only while a problem or question waits", () => {
		assert.equal(openWork(chat("a", 1, { course: link("practice") })), null);
		assert.equal(openWork(chat("a", 1, { course: link("practice"), pendingProblem: true })), "problem");
	});
	it("a free session with nothing waiting never nags", () => {
		assert.equal(openWork(chat("a", 1)), null);
		assert.equal(openWork(chat("a", 1, { pendingQuestion: true })), "question");
	});
});

describe("pickContinue", () => {
	const full = today({ reviewDue: 3, reviewBatch: 3, lessons: [{ skillId: "s2", name: "Chain rule", weight: 1 }], activeTrack: "Derivatives" });
	it("open work first, the most recently used", () => {
		const item = pick([chat("old", 9, { course: link("learn") }), chat("new", 1, { pendingQuestion: true })], [full]);
		assert.deepEqual(item, { kind: "session", chatId: "new", title: "new", waiting: "question" });
	});
	it("names the course and the lesson's skill", () => {
		assert.deepEqual(pick([chat("a", 1, { course: link("learn") })]), { kind: "session", chatId: "a", title: "a", waiting: "lesson", courseId: "c1", courseTitle: "Calc", lessonOn: "s1" });
	});
	it("then reviews, then the next lesson, then nothing", () => {
		assert.deepEqual(pick([], [full]), { kind: "review", courseId: "c1", courseTitle: "Calc", due: 3, batch: 3 });
		assert.deepEqual(pick([], [{ ...full, reviewDue: 0 }]), { kind: "lesson", courseId: "c1", courseTitle: "Calc", skillId: "s2", name: "Chain rule", track: "Derivatives" });
		assert.equal(pick([], [today()]), null);
	});
	it("leaves out archived courses and work left for weeks", () => {
		assert.equal(pick([chat("a", 1, { course: link("learn", "gone") })]), null);
		assert.equal(pick([chat("a", CONTINUE_MAX_AGE_MS / 3_600_000 + 1, { course: link("learn") })]), null);
	});
});

describe("navigation", () => {
	it("every page belongs to a place", () => {
		assert.equal(activeNavHref("/"), "/");
		assert.equal(activeNavHref("/course/x"), "/courses");
		assert.equal(activeNavHref("/chat/new"), "/sessions");
		assert.equal(activeNavHref("/graph"), "/graph");
		assert.equal(activeNavHref("/plugins/a/b"), null);
	});
	it("a session has the whole screen, a draft does not", () => {
		assert.equal(isFocusRoute("/chat/abc"), true);
		assert.equal(isFocusRoute("/chat/new"), false);
		assert.equal(isFocusRoute("/cards"), true, "a round of cards has the screen");
		assert.equal(isFocusRoute("/"), false);
	});
	it("leaving a session goes to its course, else to the sessions", () => {
		assert.equal(leaveTarget("/chat/abc", "c1")?.href, "/course/c1");
		assert.equal(leaveTarget("/chat/abc")?.href, "/sessions");
		assert.equal(leaveTarget("/course/c1")?.href, "/courses");
		assert.equal(leaveTarget("/courses"), null);
	});
});
