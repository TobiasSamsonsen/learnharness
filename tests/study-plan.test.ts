/** The study plan (core/study-plan.ts), study time (core/study-time.ts) and calendars (core/calendar.ts). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LhMessage } from "../src/core/native-messages.ts";
import { calendarEvents, freeSpans, placeStudy, planToCalendar } from "../src/core/calendar.ts";
import { addDays, catchUp, finalDay, fitNow, lessonsForDeadlines, planStudy, sanitizeDeadlines, sanitizeStudySettings, type PlanCourse, type PlanDay } from "../src/core/study-plan.ts";
import { activeMinutes, activeMinutesByDay, firstAnswerMinutes, learnerTimes, lessonTakes, measureLesson, problemsThatFit, timedLessons, timeSection } from "../src/core/study-time.ts";

const TODAY = "2026-10-05"; // a Monday
const days = (n: number, minutes: number | ((i: number) => number)): PlanDay[] => Array.from({ length: n }, (_, i) => ({ date: addDays(TODAY, i), minutes: typeof minutes === "number" ? minutes : minutes(i) }));
const lessons = (n: number, minutes = 30, weight = 1, prefix = "s") => Array.from({ length: n }, (_, i) => ({ skillId: `${prefix}${i}`, name: `${prefix}${i}`, minutes, weight }));
const course = (over: Partial<PlanCourse> & { courseId: string }): PlanCourse => ({ title: over.courseId, lessons: [], reviews: {}, reviewMinutes: 5, learnedShare: 0.5, ...over });
const kinds = (p: ReturnType<typeof planStudy>, i: number) => p.days[i]!.blocks.map((b) => `${b.courseId}:${b.kind}`);

describe("planStudy", () => {
	it("keeps to the days and lengths the learner chose", () => {
		const p = planStudy(days(14, (i) => (i % 7 < 5 ? 60 : 0)), [course({ courseId: "a", lessons: lessons(12) })]);
		assert.deepEqual(p.days.map((d) => d.blocks.length).slice(0, 7), [2, 2, 2, 2, 2, 0, 0]);
		assert.equal(p.fit[0]!.status, "fits");
	});
	it("gives the course with the nearer exam more, and the other its share", () => {
		const p = planStudy(days(40, 90), [course({ courseId: "far", examDate: addDays(TODAY, 38), lessons: lessons(15) }), course({ courseId: "near", examDate: addDays(TODAY, 20), lessons: lessons(15) })]);
		const first = p.days.slice(0, 7).flatMap((d) => d.blocks);
		const count = (id: string) => first.filter((b) => b.courseId === id && b.kind === "lesson").length;
		assert.ok(count("near") > count("far"), `${count("near")} against ${count("far")}`);
		assert.ok(p.fit.every((f) => f.status !== "short"));
		assert.ok(p.days.flatMap((d) => d.blocks).some((b) => b.courseId === "far" && b.kind === "lesson"));
	});
	it("a missed week only moves the work: planning again from later still fits it, or says what is missing", () => {
		const all = course({ courseId: "a", examDate: addDays(TODAY, 20), lessons: lessons(20) });
		assert.notEqual(planStudy(days(21, 60), [all]).fit[0]!.status, "short");
		const late = planStudy(days(8, 60), [{ ...all, examDate: addDays(TODAY, 7) }]);
		assert.equal(late.fit[0]!.status, "short");
		assert.ok(late.fit[0]!.missingLessons! > 0);
	});
	it("does reviews first and never more than half the day while there is something to learn", () => {
		const p = planStudy(days(1, 60), [course({ courseId: "a", reviews: { [TODAY]: 20 }, lessons: lessons(5) })]);
		assert.deepEqual(kinds(p, 0), ["a:review", "a:lesson"]);
		assert.equal(p.days[0]!.blocks[0]!.minutes, 30);
	});
	it("keeps room for a hand-in before its date", () => {
		const p = planStudy(days(10, 60), [course({ courseId: "a", lessons: lessons(30), deadlines: [{ id: "d", title: "Exercise 4", date: addDays(TODAY, 5), minutes: 240 }] })]);
		const work = p.days.flatMap((d, i) => d.blocks.filter((b) => b.kind === "work").map((b) => ({ i, m: b.minutes })));
		assert.equal(work.reduce((n, w) => n + w.m, 0), 240);
		assert.ok(work.every((w) => w.i < 5));
		const tight = planStudy(days(10, 30), [course({ courseId: "a", deadlines: [{ id: "d", title: "Exercise 4", date: addDays(TODAY, 2), minutes: 240 }] })]);
		assert.equal(tight.fit[0]!.status, "short");
		assert.equal(tight.fit[0]!.shortWork![0]!.minutes, 180);
	});
	it("the last of a hand-in is not crowded out by lessons that can wait", () => {
		for (let minutes = 150; minutes <= 340; minutes += 10) {
			const p = planStudy(days(30, 90), [
				course({ courseId: "a", examDate: addDays(TODAY, 24), lessons: lessons(6, 40), deadlines: [{ id: "d", title: "Exercise 4", date: addDays(TODAY, 4), minutes }] }),
				course({ courseId: "open", learnedShare: 0, lessons: lessons(80, 40, 1, "o") }),
			]);
			assert.equal(p.fit[0]!.shortWork, undefined, `${minutes} minutes of 360`);
		}
	});
	it("teaches a test's skills before the test", () => {
		const queue = ["a", "b", "c", "d"];
		const requires = (id: string) => (id === "d" ? ["c"] : []);
		const ordered = lessonsForDeadlines(queue, [{ id: "t", title: "Midterm", date: addDays(TODAY, 4), skillIds: ["d"] }], TODAY, requires);
		assert.deepEqual(ordered.map((l) => l.id), ["c", "d", "a", "b"]);
		assert.deepEqual(ordered.map((l) => l.due), [addDays(TODAY, 4), addDays(TODAY, 4), undefined, undefined]);
	});
	it("plans nothing for a course on and after its exam", () => {
		const p = planStudy(days(5, 60), [course({ courseId: "a", examDate: addDays(TODAY, 2), lessons: lessons(20, 30, 2) })]);
		assert.ok(p.days[2]!.blocks.length === 0 && p.days[3]!.blocks.length === 0);
	});
	it("a lesson longer than the day is taken anyway and borrows from the next", () => {
		const p = planStudy(days(4, 20), [course({ courseId: "a", lessons: lessons(2, 40) })]);
		assert.deepEqual(p.days.map((d) => d.blocks.length), [1, 0, 1, 0]);
	});
	it("says what would make it fit", () => {
		const d = days(12, 40);
		const c = [course({ courseId: "a", examDate: addDays(TODAY, 10), learnedShare: 0, lessons: lessons(20, 40) })];
		const { fit } = planStudy(d, c);
		const help = catchUp(d, c, fit, (_, m) => m * 0.5);
		assert.ok(help && help.extraMinutes! > 0 && help.extraMinutes! <= 180);
		assert.equal(planStudy(d.map((x) => ({ ...x, minutes: x.minutes + help.extraMinutes! })), c).fit[0]!.status !== "short", true);
		assert.equal(catchUp(d, [course({ courseId: "a" })], planStudy(d, [course({ courseId: "a" })]).fit, (_, m) => m), null);
	});
});

describe("the last week", () => {
	it("moves from lessons to mixed problems and old papers", () => {
		assert.equal(finalDay(8, 0.9, 2), null);
		assert.deepEqual(finalDay(6, 0.9, 2), { kind: "paper", lessons: "important", maxLessons: 0 });
		assert.deepEqual(finalDay(5, 0.9, 2), { kind: "mixed", lessons: "important", maxLessons: 1 });
		assert.deepEqual(finalDay(3, 0.9, 2), { kind: "mixed", lessons: "none", maxLessons: 0 });
		assert.equal(finalDay(2, 0.9, 1)!.kind, "paper");
		assert.equal(finalDay(2, 0.9, 1, true)!.kind, "mixed", "one paper a day");
		assert.deepEqual(finalDay(1, 0.9, 3), { kind: "light", lessons: "none", maxLessons: 0 });
		assert.equal(finalDay(0, 0.9, 3), null);
	});
	it("someone far behind keeps learning", () => {
		assert.equal(finalDay(5, 0.2, 2)!.lessons, "all");
		assert.equal(finalDay(5, 0.2, 2)!.kind, "mixed");
	});
	it("is planned over the days", () => {
		const p = planStudy(days(9, 240), [course({ courseId: "a", examDate: addDays(TODAY, 7), learnedShare: 0.95, canPractice: true, papers: [{ id: "p1", title: "Exam 2025", minutes: 240 }, { id: "p2", title: "Exam 2024", minutes: 240 }] })]);
		assert.deepEqual([1, 3].map((i) => p.days[i]!.blocks.find((b) => b.kind === "paper")?.kind), ["paper", "paper"]);
		assert.deepEqual(kinds(p, 6), ["a:mixed"]);
	});
});

describe("fitNow", () => {
	const c = { courseId: "a", title: "A", reviewDue: 9, reviewMinutes: 5, practice: 4, lesson: { skillId: "s", name: "S", weight: 2, minutes: 60, lengths: [{ length: 60, minutes: 60 }, { length: 45, minutes: 45 }, { length: 25, minutes: 25 }] } };
	it("ten minutes is a short review", () => assert.deepEqual(fitNow(10, [c]).map((b) => [b.kind, b.minutes]), [["review", 10]]));
	it("an hour is a review and a lesson", () => assert.deepEqual(fitNow(60, [c]).map((b) => b.kind), ["review", "lesson"]));
	it("less time than the course's length is a shorter lesson, the longest that fits", () => {
		const at = (m: number) => fitNow(m, [{ ...c, reviewDue: 0 }]).flatMap((b) => (b.kind === "lesson" ? [[b.length, b.minutes]] : []));
		assert.deepEqual([20, 40, 60, 10].map(at), [[[25, 25]], [[45, 45]], [[undefined, 60]], []]);
	});
	it("never plans past the time", () => {
		for (const m of [5, 10, 20, 40, 60, 90, 180]) for (const due of [0, 1, 9]) assert.ok(fitNow(m, [{ ...c, reviewDue: due }, { ...c, courseId: "b" }]).reduce((n, b) => n + b.minutes, 0) <= m * 1.25, `${m} ${due}`);
	});
});

describe("study settings and deadlines", () => {
	it("reads only sound values and drops days gone by", () => {
		assert.equal(sanitizeStudySettings({ minutes: [1, 2] }), null);
		assert.equal(sanitizeStudySettings({ minutes: [60, 0, 0, 0, 0, 0, 0], from: "20:00", to: "08:00" }), null);
		assert.deepEqual(sanitizeStudySettings({ minutes: [60, 0, 0, 0, 0, 0, 0], from: "x", overrides: { "2026-10-01": 0, "2026-10-09": 30, bad: 3 } }, TODAY), { minutes: [60, 0, 0, 0, 0, 0, 0], from: "08:00", to: "21:00", overrides: { "2026-10-09": 30 } });
	});
	it("keeps the deadlines that are whole", () => {
		assert.deepEqual(sanitizeDeadlines([{ id: "b", title: " Ex 2 ", date: "2026-10-20", minutes: 120 }, { id: "a", title: "Midterm", date: "2026-10-12", skillIds: ["x", "gone"] }, { id: "a", title: "again", date: "2026-10-12" }, { id: "c", title: "", date: "2026-10-12" }, { id: "d", title: "t", date: "soon" }], ["x"]), [
			{ id: "a", title: "Midterm", date: "2026-10-12", skillIds: ["x"] },
			{ id: "b", title: "Ex 2", date: "2026-10-20", minutes: 120 },
		]);
	});
});

describe("study time", () => {
	const t0 = new Date(2026, 9, 5, 10, 0).getTime();
	const at = (min: number, m: Record<string, unknown>) => ({ ...m, timestamp: t0 + min * 60_000 }) as unknown as LhMessage;
	const log = [
		at(0, { role: "user" }), at(1, { role: "assistant" }), at(1, { role: "toolResult", toolName: "problem", isError: false }),
		at(8, { role: "custom", customType: "practice-thinking" }), at(9, { role: "assistant" }), at(200, { role: "user" }),
	];
	it("counts work, not breaks", () => {
		assert.equal(activeMinutes(log), 1 + 7 + 1 + 20);
		assert.equal(measureLesson(log).minutes, 1 + 7 + 1 + 10, "a lesson counts a pause up to ten minutes");
		assert.deepEqual(activeMinutesByDay(log), { [TODAY]: 29 });
		// an exam counts by its clock, with the talk after it on top; one left open counts half over its time
		const start = log[0]!.timestamp;
		assert.deepEqual(activeMinutesByDay(log.slice(0, 1), { until: start + 120 * 60_000, minutes: 120 }), { [TODAY]: 120 });
		assert.deepEqual(activeMinutesByDay(log.slice(0, 1), { until: start + 300 * 60_000, minutes: 60 }), { [TODAY]: 90 });
		assert.deepEqual(firstAnswerMinutes(log), [7]);
	});
	it("learns the learner's speed once there is enough to go by", () => {
		const s = (r: number) => ({ days: {}, problemRatios: [r] });
		assert.equal(learnerTimes([s(3), s(3)]).factor, 1);
		assert.equal(learnerTimes([2, 2, 2.2, 1.8, 2].map(s)).factor, 2);
		const lessons = (list: Array<{ minutes: number; questions: number; planned?: number }>) => learnerTimes(list.map((lesson) => ({ days: {}, problemRatios: [], lesson })));
		const old = lessons([{ minutes: 60, questions: 9 }, { minutes: 72, questions: 9 }, { minutes: 80, questions: 9 }]);
		assert.deepEqual([old.perQuestion, old.openLesson, old.overrun, old.lessonMeasured], [8, 72, 1, false], "a lesson from before lengths tells the speed, not how well a length is kept");
		assert.equal(lessonTakes(0, old), 72);
		const over = lessons([{ minutes: 150, questions: 9, planned: 45 }, { minutes: 135, questions: 9, planned: 45 }, { minutes: 75, questions: 9, planned: 25 }]);
		assert.deepEqual([over.overrun, over.lessonMeasured, lessonTakes(45, over)], [3, true, 135], "a lesson that runs three times over is counted as it is");
		assert.deepEqual(timedLessons({ overrun: 2, openLesson: 60 }), [{ length: 60, minutes: 120 }, { length: 45, minutes: 90 }, { length: 25, minutes: 50 }]);
		assert.equal(problemsThatFit(20, "short", 1), 4);
		assert.equal(problemsThatFit(20, "short", 2), 2);
	});
	it("tells the tutor the time, and nothing when there is nothing to tell", () => {
		assert.equal(timeSection({ difficulty: "short", times: { factor: 1, problems: 9 } }), "");
		assert.match(timeSection({ minutes: 20, used: 12 }), /about 20 minutes.*about 10 are used/s);
		assert.match(timeSection({ minutes: 20, used: 21 }), /time is up/);
		assert.match(timeSection({ difficulty: "short", times: { factor: 2, problems: 9 } }), /SMALLER/);
	});
});

const ics = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body.trim().split("\n").map((l) => l.trim()).join("\r\n")}\r\nEND:VCALENDAR\r\n`;
const utc = (...a: [number, number, number, number, number]) => Date.UTC(a[0], a[1] - 1, a[2], a[3], a[4]);

describe("calendars", () => {
	it("a weekly lecture keeps its hour across the clock change, without its exceptions", () => {
		const text = ics(`BEGIN:VEVENT
			UID:lec
			SUMMARY:TMA4110 Forelesning\\, R7
			DTSTART;TZID=Europe/Oslo:20261012T101500
			DTEND;TZID=Europe/Oslo:20261012T120000
			RRULE:FREQ=WEEKLY;UNTIL=20261116T235959Z
			EXDATE;TZID=Europe/Oslo:20261019T101500
			BEGIN:VALARM
			TRIGGER:-PT15M
			END:VALARM
			END:VEVENT
			BEGIN:VEVENT
			UID:lec
			RECURRENCE-ID;TZID=Europe/Oslo:20261102T101500
			SUMMARY:Moved
			DTSTART;TZID=Europe/Oslo:20261103T141500
			DTEND;TZID=Europe/Oslo:20261103T160000
			END:VEVENT`);
		const events = calendarEvents(text, utc(2026, 10, 1, 0, 0), utc(2026, 12, 1, 0, 0));
		assert.deepEqual(events.map((e) => new Date(e.start).toISOString().slice(0, 16)), ["2026-10-12T08:15", "2026-10-26T09:15", "2026-11-03T13:15", "2026-11-09T09:15", "2026-11-16T09:15"]);
		assert.equal(events[0]!.title, "TMA4110 Forelesning, R7");
	});
	it("a repeat that ends at its last lecture, given in UTC, keeps that lecture", () => {
		const last = (zone: string, start: string, until: string) => calendarEvents(ics(`BEGIN:VEVENT\nUID:x\nDTSTART;TZID=${zone}:${start}\nDURATION:PT1H\nRRULE:FREQ=WEEKLY;UNTIL=${until}\nEND:VEVENT`), 0, utc(2027, 1, 1, 0, 0)).map((e) => new Date(e.start).toISOString().slice(0, 16));
		assert.deepEqual(last("Europe/Oslo", "20261102T101500", "20261116T091500Z"), ["2026-11-02T09:15", "2026-11-09T09:15", "2026-11-16T09:15"]);
		// and west of Greenwich one that ends just before the next does not take it
		assert.deepEqual(last("America/New_York", "20261102T200000", "20261109T235959Z"), ["2026-11-03T01:00"]);
	});
	it("reads the other ways to repeat", () => {
		const starts = (rule: string, start = "20260105T090000Z") => calendarEvents(ics(`BEGIN:VEVENT\nUID:x\nDTSTART:${start}\nDURATION:PT1H\nRRULE:${rule}\nEND:VEVENT`), 0, utc(2027, 6, 1, 0, 0)).map((e) => new Date(e.start).toISOString().slice(0, 10));
		assert.deepEqual(starts("FREQ=DAILY;INTERVAL=2;COUNT=3"), ["2026-01-05", "2026-01-07", "2026-01-09"]);
		assert.deepEqual(starts("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=4"), ["2026-01-05", "2026-01-07", "2026-01-19", "2026-01-21"]);
		assert.deepEqual(starts("FREQ=MONTHLY;BYDAY=-1FR;COUNT=2"), ["2026-01-30", "2026-02-27"]);
		assert.deepEqual(starts("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1;COUNT=2", "20260101T090000Z"), ["2026-01-01", "2026-02-02"]);
		assert.deepEqual(starts("FREQ=YEARLY;COUNT=2"), ["2026-01-05", "2027-01-05"]);
	});
	it("leaves out what takes no time, and our own plan", () => {
		const own = planToCalendar([{ id: "x", title: "Study", span: { start: utc(2026, 10, 5, 8, 0), end: utc(2026, 10, 5, 9, 0) } }, { id: "y", title: "Eksamen i matematikk, en ganske lang tittel med æøå så linjen må brettes", date: "2026-12-01" }], 0);
		assert.ok(own.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75));
		assert.deepEqual(calendarEvents(own, 0, utc(2027, 1, 1, 0, 0)), []);
		const free = ics("BEGIN:VEVENT\nUID:a\nDTSTART:20261005T080000Z\nDTEND:20261005T090000Z\nTRANSP:TRANSPARENT\nEND:VEVENT\nBEGIN:VEVENT\nUID:b\nDTSTART:20261005T080000Z\nDTEND:20261005T090000Z\nSTATUS:CANCELLED\nEND:VEVENT");
		assert.deepEqual(calendarEvents(free, 0, utc(2027, 1, 1, 0, 0)), []);
	});
	it("a whole day is shown and takes no time; Outlook's zone names are known", () => {
		const text = ics("BEGIN:VEVENT\nUID:a\nSUMMARY:Birthday\nDTSTART;VALUE=DATE:20261005\nEND:VEVENT\nBEGIN:VEVENT\nUID:b\nDTSTART;TZID=\"W. Europe Standard Time\":20261005T100000\nDTEND;TZID=\"W. Europe Standard Time\":20261005T110000\nEND:VEVENT");
		const events = calendarEvents(text, utc(2026, 10, 4, 0, 0), utc(2026, 10, 7, 0, 0));
		assert.equal(events.find((e) => e.allDay)?.title, "Birthday");
		assert.equal(events.find((e) => !e.allDay)?.start, utc(2026, 10, 5, 8, 0));
	});
	it("finds the free time and places the study in the longest gaps", () => {
		const h = 3_600_000;
		const busy = [{ start: 2 * h, end: 4 * h, title: "a" }, { start: 3 * h, end: 5 * h, title: "b" }, { start: 5.2 * h, end: 6 * h, title: "c" }];
		const free = freeSpans({ start: 0, end: 12 * h }, busy);
		assert.deepEqual(free, [{ start: 0, end: 2 * h }, { start: 6 * h, end: 12 * h }]);
		assert.deepEqual(placeStudy(free, 90), [{ start: 6 * h, end: 7.5 * h }]);
		assert.deepEqual(placeStudy(free, 420), [{ start: 0, end: h }, { start: 6 * h, end: 12 * h }]);
	});
});
