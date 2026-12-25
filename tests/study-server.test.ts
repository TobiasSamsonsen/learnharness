/**
 * The study plan's server side (docs/student-tools.md 2–4): settings, calendars, deadlines, the plan over every course, what
 * fits in a given time and sessions with a set length. Deterministic: no network, no model; LH_DATA_DIR isolates.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-study-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { skillStore } = await import("../src/store/skills.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const courses = await import("../src/server/courses.ts");
const study = await import("../src/server/study.ts");
const { safeFetchOverride } = await import("../src/agent/tools/safe-fetch.ts");
const { addDays, DEFAULT_STUDY } = await import("../src/core/study-plan.ts");
const { formatLocalDate } = await import("../src/core/schedule.ts");
const { SWAP_TEXT } = await import("../components/problem-swap.ts");
const { startingNow } = await import("../components/study-reminder.tsx");
const { sessionFor } = await import("../components/study-start.ts");

import type { LhMessage } from "../src/core/native-messages.ts";

after(() => { safeFetchOverride.current = undefined; fs.rmSync(TMP_DATA, { recursive: true, force: true }); });

const today = formatLocalDate(new Date());
const everyDay = { ...DEFAULT_STUDY, minutes: [120, 120, 120, 120, 120, 120, 120], from: "00:00", to: "23:59" };
let seq = 0;

function course(title: string, count: number, extra: Record<string, unknown> = {}) {
	const ids = Array.from({ length: count }, (_, i) => `sk_${title.toLowerCase()}_${i}`);
	skillStore.appendSkillLines(ids.map((id, i) => ({ id, name: `${title} ${i}`, statement: `Do ${title} ${i}`, requires: i > 0 ? [ids[i - 1]!] : [], restsOn: [], createdAt: "2026-10-01T00:00:00Z" })));
	const made = courseStore.createCourse(title);
	courseStore.updateCourse(made.id, { skills: ids, status: "active", ...extra });
	return { id: made.id, skills: ids };
}

/** A clean solve on these skills, so they count as learned. */
function solved(courseId: string, skillIds: string[], at: number) {
	const chat = chatStore.createChat("Practice", "practice", { courseId, mode: "practice", skillIds });
	const say = (calls: Array<{ id: string; name: string; args: unknown }>, t: number) => ({ id: `m${++seq}`, role: "assistant", content: calls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.args })), api: "faux", provider: "faux", model: "faux", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse", timestamp: t }) as unknown as LhMessage;
	const ok = (id: string, toolName: string, t: number) => ({ id: `m${++seq}`, role: "toolResult", toolCallId: id, toolName, content: [{ type: "text", text: "ok" }], isError: false, timestamp: t }) as unknown as LhMessage;
	chatStore.saveMessages(chat.id, skillIds.flatMap((s) => {
		const p = `p${++seq}`, c = `c${++seq}`;
		return [say([{ id: p, name: "problem", args: { statement: "S", mode: "recall", modelSolution: "M", skills: [s] } }], at), ok(p, "problem", at), say([{ id: c, name: "conclude", args: { outcome: "solved", verdict: "v", rung: null, missClass: null, retest: false } }], at + 1), ok(c, "conclude", at + 1)];
	}));
}

const stamp = (day: string, time: string) => `${day.replaceAll("-", "")}T${time}`;
const ics = (...events: string[]) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Timetable\r\n${events.join("")}END:VCALENDAR\r\n`;
const event = (day: string, from: string, to: string, name: string) => `BEGIN:VEVENT\r\nUID:${name}@x\r\nSUMMARY:${name}\r\nDTSTART:${stamp(day, from)}\r\nDTEND:${stamp(day, to)}\r\nEND:VEVENT\r\n`;

beforeEach(() => {
	for (const c of courseStore.listCourses()) courseStore.deleteCourse(c.id);
	for (const c of chatStore.listChats()) chatStore.deleteChat(c.id);
	for (const c of study.listCalendars()) study.removeCalendar(c.id);
	fs.rmSync(path.join(TMP_DATA, "study-plan.json"), { force: true });
	safeFetchOverride.current = undefined;
	courses.clearCourseEvidenceCache();
});

describe("the plan over every course", () => {
	it("says nothing about time until study days are set", () => {
		course("Alpha", 4);
		assert.equal(courses.todayOverview().study, undefined);
		const view = courses.studyPlanView();
		assert.equal(view.settings, null);
		assert.equal(view.fit, undefined);
	});

	it("shares the days between courses and sees when it does not fit", () => {
		const a = course("Alpha", 4, { examDate: addDays(today, 30) });
		const b = course("Beta", 40, { examDate: addDays(today, 12) });
		assert.ok(study.saveStudySettings({ ...everyDay, minutes: [60, 60, 60, 60, 60, 60, 60] }).ok);
		const view = courses.studyPlanView();
		const status = new Map(view.fit!.map((f) => [f.courseId, f.status]));
		assert.equal(status.get(a.id), "fits");
		assert.equal(status.get(b.id), "short");
		assert.ok(view.catchUp);
		assert.deepEqual(courses.todayOverview().study!.short.map((c) => c.courseId), [b.id]);
		assert.ok(view.weeks!.some((w) => w.exams.some((e) => e.courseId === a.id)));
	});

	it("takes one day off without touching the others", () => {
		course("Alpha", 4);
		study.saveStudySettings(everyDay);
		assert.ok(study.setStudyDay(today, 0).ok);
		assert.equal(courses.todayOverview().study!.wished, 0);
		assert.ok(study.setStudyDay(today, null).ok);
		assert.equal(courses.todayOverview().study!.wished, 120);
		assert.equal(study.saveStudySettings("nonsense").ok, false);
	});

	it("in the last week offers mixed problems instead of new lessons", () => {
		const a = course("Alpha", 4, { examDate: addDays(today, 1) });
		solved(a.id, a.skills, Date.now() - 86_400_000);
		study.saveStudySettings(everyDay);
		const mine = courses.todayOverview().courses.find((c) => c.courseId === a.id)!;
		assert.ok(mine.final);
		assert.equal(mine.lessons.length, 0);
	});
});

describe("deadlines", () => {
	it("are kept on the course, shown as coming up and refused when malformed", () => {
		const a = course("Alpha", 4);
		const list = [{ id: "d1", title: "Exercise 4", date: addDays(today, 3), minutes: 120 }, { id: "d2", title: "Midterm", date: addDays(today, 9), skillIds: [a.skills[1]!, "sk_elsewhere"] }];
		const saved = courses.setCourseDeadlines(a.id, list);
		assert.ok(saved.ok);
		assert.deepEqual(courseStore.getCourse(a.id)!.deadlines!.find((d) => d.id === "d2")!.skillIds, [a.skills[1]]);
		assert.deepEqual(courses.todayOverview().deadlines!.map((d) => d.title), ["Exercise 4", "Midterm"]);
		assert.equal(courses.setCourseDeadlines(a.id, [{ id: "x", title: "", date: "soon" }]).ok, false);
		study.saveStudySettings(everyDay);
		const planned = courses.studyPlanEntries();
		assert.ok(planned.some((e) => e.date === list[0]!.date && e.title.startsWith("Exercise 4")));
		assert.ok(planned.some((e) => e.note?.includes("Exercise 4")), "the work itself is given time");
	});
});

describe("calendars", () => {
	it("a file's events take the time they stand in", async () => {
		course("Alpha", 20);
		study.saveStudySettings({ ...everyDay, from: "10:00", to: "16:00" });
		const day = addDays(today, 1);
		const added = await study.addCalendar({ text: ics(event(day, "100000", "150000", "Lectures")), name: "Timetable" });
		assert.ok(added.ok);
		const from = new Date(`${day}T00:00:00`).getTime();
		assert.deepEqual(study.eventsBetween(from, from + 86_400_000).map((e) => e.title), ["Lectures"]);
		const room = study.studyRoom(study.studySettings()!, today, 2, Date.now(), 0)[1]!;
		assert.ok(room.minutes <= 60, `an hour is left, got ${room.minutes}`);
		assert.ok(study.changeCalendar(study.listCalendars()[0]!.id, { off: true }).ok);
		assert.equal(study.eventsBetween(from, from + 86_400_000).length, 0);
	});

	it("an address is read, kept to this device and never shown", async () => {
		const seen: string[] = [];
		safeFetchOverride.current = async (url) => { seen.push(url); return new Response(ics(event(today, "080000", "090000", "Work"))); };
		const added = await study.addCalendar({ url: "webcal://calendar.example.com/private-SECRET/basic.ics" });
		assert.ok(added.ok);
		assert.equal(seen[0], "https://calendar.example.com/private-SECRET/basic.ics");
		assert.doesNotMatch(JSON.stringify(study.listCalendars()), /SECRET/);
		assert.equal(study.listCalendars()[0]!.source, "calendar.example.com");
		// a reading that fails keeps what is known and says so
		safeFetchOverride.current = async () => new Response("gone", { status: 404 });
		await study.refreshCalendars({ all: true });
		const [c] = study.listCalendars();
		assert.ok(c!.error);
		assert.doesNotMatch(c!.error!, /SECRET/);
		const from = new Date(`${today}T00:00:00`).getTime();
		assert.equal(study.eventsBetween(from, from + 86_400_000).length, 1);
	});

	it("refuses what is not a calendar", async () => {
		assert.equal((await study.addCalendar({ url: "http://calendar.example.com/x.ics" })).ok, false);
		assert.equal((await study.addCalendar({ text: "<html></html>" })).ok, false);
		safeFetchOverride.current = async () => new Response("<html>Sign in</html>");
		assert.equal((await study.addCalendar({ url: "https://calendar.example.com/x.ics" })).ok, false);
		assert.equal(study.listCalendars().length, 0);
	});
});

describe("a session of a set length", () => {
	it("holds what fits, and says so to the tutor", () => {
		const a = course("Alpha", 8);
		solved(a.id, a.skills, Date.now() - 1000);
		const made = courses.createCourseSession(a.id, "practice", undefined, undefined, undefined, false, { minutes: 15 });
		assert.ok(made.ok);
		const link = chatStore.getChat(made.value.id)!.course!;
		assert.equal(link.minutes, 15);
		assert.ok(link.skillIds!.length < 8);
		const mixed = courses.createCourseSession(a.id, "practice", undefined, undefined, undefined, false, { mixed: true, minutes: 60 });
		assert.ok(mixed.ok);
		assert.equal(chatStore.getChat(mixed.value.id)!.course!.mixed, true);
		assert.equal(courses.createCourseSession(a.id, "review", undefined, undefined, undefined, false, { mixed: true }).ok, false);
	});

	it("20 minutes gets blocks that fit in 20 minutes", () => {
		const a = course("Alpha", 6);
		solved(a.id, a.skills.slice(0, 3), Date.now() - 1000);
		for (const minutes of [10, 20, 60]) {
			const blocks = courses.studyNow(minutes);
			assert.ok(blocks.length > 0);
			assert.ok(blocks.reduce((n, b) => n + b.minutes, 0) <= minutes + 5);
		}
	});

	it("a row starts the session it names", () => {
		assert.deepEqual(sessionFor({ kind: "mixed", courseId: "c", title: "C", minutes: 45 }, true), { mode: "practice", mixed: true, minutes: 45 });
		assert.equal(sessionFor({ kind: "paper", courseId: "c", title: "C", minutes: 45, paperId: "p", name: "Exam", full: false }, true), null);
	});
});

describe("small things", () => {
	it("a reminder is for a start of the last ten minutes", () => {
		const at = 1_000_000_000;
		assert.equal(startingNow([{ start: at, end: at + 1 }], at + 60_000), at);
		assert.equal(startingNow([{ start: at, end: at + 1 }], at + 11 * 60_000), null);
		assert.equal(startingNow([{ start: at, end: at + 1 }], at - 1), null);
	});
	it("the practice prompt knows both swap messages", () => {
		const prompt = fs.readFileSync(new URL("../src/agent/prompts/practice/00-base.md", import.meta.url), "utf8");
		for (const text of Object.values(SWAP_TEXT)) assert.ok(prompt.includes(text.split(/[:.]/)[0]!), text);
	});
});
