/**
 * Tests for the Schedule rename + Mon–Sun weekly section:
 *   - Pure Mon–Sun calendar week & multi-day lesson projection (src/core/schedule.ts)
 *   - Server todayOverview().week aggregation (past completions, today parity, future FSRS + lessons, exams, archived exclusion)
 *   - GET /api/schedule, GET /api/today, and the /today and /schedule redirects
 *   - the Schedule page (Today & This week tabs)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-schedule-week-"));
process.env.LH_DATA_DIR = TMP_DATA;

const schedule = await import("../src/core/schedule.ts");
const courses = await import("../src/server/courses.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { GET: scheduleGET } = await import("../app/api/schedule/route.ts");
const { GET: todayGET } = await import("../app/api/today/route.ts");
const TodayRedirectPage = (await import("../app/today/page.tsx")).default;
const ScheduleRedirectPage = (await import("../app/schedule/page.tsx")).default;
const { SchedulePage } = await import("../components/schedule-page.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
import type { TodayOverview, ScheduleWeek } from "../src/core/contracts/course.ts";

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const noopRouter = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => {} } as never;
const noopConnect = () => ({ close() {} }) as never;
const wrap = (children: unknown) => (
	<AppRouterContext.Provider value={noopRouter}>
		<ServerEventsProvider connect={noopConnect}>{children as never}</ServerEventsProvider>
	</AppRouterContext.Provider>
);

function approvedCourse(title: string, defs: Array<{ key: string; name?: string; requires?: string[] }>) {
	const c = courses.createCourse(title);
	courseStore.updateCourse(c.id, {
		status: "draft",
		draft: {
			createdAt: new Date().toISOString(),
			summary: "s",
			skills: defs.map((d) => ({
				key: d.key,
				name: d.name ?? d.key,
				statement: `Do ${d.key}`,
				requires: d.requires ?? [],
				restsOn: [],
			})),
		},
	});
	const res = courses.approveCourse(c.id);
	assert.ok(res.ok);
	const saved = courseStore.getCourse(c.id)!;
	const byKey = new Map(defs.map((d, i) => [d.key, saved.skills[i]!]));
	return { courseId: c.id, id: (k: string) => byKey.get(k)! };
}

let seq = 0;
const assistantMsg = (calls: Array<{ id: string; name: string; args: unknown }>, at: number) =>
	({
		id: `sw_m${++seq}`,
		role: "assistant",
		content: calls.map((c) => ({ type: "toolCall", id: c.id, name: c.name, arguments: c.args })),
		api: "faux",
		provider: "faux",
		model: "faux",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "toolUse",
		timestamp: at,
	}) as never;
const resultMsg = (toolCallId: string, toolName: string, at: number) =>
	({ id: `sw_m${++seq}`, role: "toolResult", toolCallId, toolName, content: [{ type: "text", text: "ok" }], isError: false, timestamp: at }) as never;

function recordLearnFinish(courseId: string, skillId: string, at: number) {
	const c = chatStore.createChat(`Learn ${skillId}`, undefined, { courseId, mode: "learn", skillIds: [skillId] });
	const id = `fin_${++seq}`;
	chatStore.saveMessages(c.id, [assistantMsg([{ id, name: "finish_lesson", args: { summary: "done" } }], at), resultMsg(id, "finish_lesson", at)]);
}

function recordSolvedReview(courseId: string, skillIds: string[], at: number) {
	const c = chatStore.createChat(`Review ${skillIds.join(",")}`, "practice", { courseId, mode: "review", skillIds });
	const p = `p_${++seq}`;
	const k = `c_${++seq}`;
	chatStore.saveMessages(c.id, [
		assistantMsg([{ id: p, name: "problem", args: { statement: "S", mode: "recall", modelSolution: "M", skills: skillIds } }], at),
		resultMsg(p, "problem", at),
		assistantMsg([{ id: k, name: "conclude", args: { outcome: "solved", verdict: "ok", rung: null, missClass: null, retest: false } }], at + 1),
		resultMsg(k, "conclude", at + 1),
	]);
}

describe("pure weekly schedule helpers (src/core/schedule.ts)", () => {
	it("localWeekDays builds Mon–Sun for Monday, mid-week, Sunday, and month boundaries", () => {
		// 2026-12-21 is Monday
		const mon = schedule.localWeekDays(new Date(2026, 11, 21, 10, 0).getTime());
		assert.equal(mon.todayIndex, 0);
		assert.equal(mon.startDate, "2026-12-21");
		assert.equal(mon.endDate, "2026-12-27");
		assert.equal(mon.days[0]?.relation, "today");
		assert.equal(mon.days[1]?.relation, "future");

		// 2026-12-23 is Wednesday
		const wed = schedule.localWeekDays(new Date(2026, 11, 23, 15, 30).getTime());
		assert.equal(wed.todayIndex, 2);
		assert.equal(wed.days[0]?.relation, "past");
		assert.equal(wed.days[1]?.relation, "past");
		assert.equal(wed.days[2]?.relation, "today");
		assert.equal(wed.days[3]?.relation, "future");

		// 2026-12-27 is Sunday
		const sun = schedule.localWeekDays(new Date(2026, 11, 27, 23, 0).getTime());
		assert.equal(sun.todayIndex, 6);
		assert.equal(sun.days[5]?.relation, "past");
		assert.equal(sun.days[6]?.relation, "today");

		// Month/year boundary: 2026-12-30 (Wed) -> Mon 2026-12-28 .. Sun 2027-01-03
		const cross = schedule.localWeekDays(new Date(2026, 11, 30, 12, 0).getTime());
		assert.equal(cross.startDate, "2026-12-28");
		assert.equal(cross.endDate, "2027-01-03");
		assert.equal(schedule.localDayIndexInWeek(new Date(2027, 0, 1, 9, 0).getTime(), cross.days), 4);
		assert.equal(schedule.localDayIndexInWeek(new Date(2027, 0, 4, 0, 0).getTime(), cross.days), -1);
	});

	it("examProjectionQueue unlocks prerequisites in exam mode and preserves path order in path mode", () => {
		const reqs = new Map<string, string[]>([
			["a", []],
			["b", ["a"]],
			["c", ["b"]],
			["d", []],
		]);
		const priority = new Map<string, 0 | 1 | 2 | 3>([
			["a", 3],
			["b", 3],
			["c", 3],
			["d", 1],
		]);
		const examQueue = schedule.examProjectionQueue({
			allIds: ["a", "b", "c", "d"],
			learned: new Set(),
			nextUp: ["a", "d"],
			priority,
			requiresOf: (id) => reqs.get(id) ?? [],
			mode: "exam",
		});
		assert.deepEqual(examQueue, ["a", "d", "b", "c"]);

		const pathQueue = schedule.examProjectionQueue({
			allIds: ["a", "b", "c", "d"],
			learned: new Set(),
			nextUp: ["d", "a", "b", "c"],
			priority,
			requiresOf: (id) => reqs.get(id) ?? [],
			mode: "path",
		});
		assert.deepEqual(pathQueue, ["d", "a", "b", "c"]);
	});

	it("dailyLessonPace and projectFutureLessons respect pace, skip today's lessons, and stop on/after examDate", () => {
		assert.equal(schedule.dailyLessonPace(null, undefined, 5), 1);
		assert.equal(schedule.dailyLessonPace(2.2, 5, 10), 3);
		assert.equal(schedule.dailyLessonPace(5, 2, 10), 5);
		assert.equal(schedule.dailyLessonPace(1, 0, 5), 0);
		assert.equal(schedule.dailyLessonPace(1, 5, 0), 0);

		const projected = schedule.projectFutureLessons({
			queue: ["s1", "s2", "s3", "s4", "s5", "s6"],
			alreadyToday: new Set(["s1", "s2"]),
			dailyPace: 2,
			futureDays: [{ date: "2026-12-24" }, { date: "2026-12-25" }, { date: "2026-12-26" }],
			examDate: "2026-12-25",
		});
		assert.deepEqual(projected.get("2026-12-24"), ["s3", "s4"]);
		assert.deepEqual(projected.get("2026-12-25"), []);
		assert.deepEqual(projected.get("2026-12-26"), []);
	});
});

describe("server todayOverview().week and API routes", () => {
	it("aggregates today, future lessons, exam day markers, and excludes archived courses", async () => {
		const { courseId, id } = approvedCourse("Calculus", [
			{ key: "s1", name: "Limits" },
			{ key: "s2", name: "Derivatives" },
			{ key: "s3", name: "Integrals" },
			{ key: "s4", name: "Series" },
		]);
		const { courseId: archivedId } = approvedCourse("Archived Course", [{ key: "a1", name: "Hidden" }]);
		courses.setCourseArchived(archivedId, true);

		const weekNow = schedule.localWeekDays(Date.now());
		const todayIdx = weekNow.todayIndex;
		// If there is a past day in this week, record a finished lesson and review on it
		if (todayIdx > 0) {
			const pastDayMid = weekNow.days[0]!.startMs + 3600_000;
			recordLearnFinish(courseId, id("s1"), pastDayMid);
			recordSolvedReview(courseId, [id("s1")], pastDayMid + 60_000);
		}
		// Set exam on Sunday if today is before Sunday
		if (todayIdx < 6) {
			courses.setCourseExamDate(courseId, weekNow.endDate);
		}

		const overview = courses.todayOverview();
		assert.ok(overview.week, "week payload is populated");
		const week = overview.week!;
		assert.equal(week.days.length, 7);
		assert.equal(week.days[todayIdx]?.relation, "today");

		// Archived course excluded
		assert.equal(week.courses.find((c) => c.courseId === archivedId), undefined);

		// Active course appears in week.courses
		const calcWeek = week.courses.find((c) => c.courseId === courseId);
		assert.ok(calcWeek);

		if (todayIdx > 0) {
			const monCourse = week.days[0]?.courses.find((c) => c.courseId === courseId);
			assert.ok(monCourse);
			assert.equal(monCourse.doneLessons.length, 1);
			assert.equal(monCourse.doneLessons[0]?.name, "Limits");
			assert.equal(monCourse.reviewsDone, 1);
			assert.equal(calcWeek.lessonsDoneWeek, 1);
			assert.equal(calcWeek.reviewsDoneWeek, 1);
		}

		if (todayIdx < 6) {
			assert.equal(calcWeek.examThisWeek, weekNow.endDate);
			assert.ok(week.days[6]?.exams.some((e) => e.courseId === courseId));
			const sunCourse = week.days[6]?.courses.find((c) => c.courseId === courseId);
			assert.equal(sunCourse?.isExamDay, true);
			assert.equal(sunCourse?.lessons.length, 0, "no new lessons projected on exam day");
		}

		// Both /api/schedule and /api/today return the week payload
		const schedBody = (await (await scheduleGET()).json()) as TodayOverview;
		assert.equal(schedBody.week?.days.length, 7);
		const todayBody = (await (await todayGET()).json()) as TodayOverview;
		assert.equal(todayBody.week?.days.length, 7);
	});

	it("a course whose exam is over asks for nothing more, but what was done still shows", () => {
		const { courseId, id } = approvedCourse("Passed", [{ key: "p1", name: "Old" }, { key: "p2", name: "Unlearned" }]);
		const now = Date.now();
		recordLearnFinish(courseId, id("p1"), now - 60 * 24 * 3600_000); // long faded: due for review
		const mine = () => {
			const o = courses.todayOverview();
			return { today: o.courses.find((c) => c.courseId === courseId), later: o.upcoming.find((c) => c.courseId === courseId), week: o.week!.courses.find((c) => c.courseId === courseId)! };
		};
		const before = mine();
		assert.equal(before.today?.reviewDue, 1);
		assert.equal(before.today?.lessons.length, 1);

		const yesterday = new Date(now - 24 * 3600_000);
		const iso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
		courses.setCourseExamDate(courseId, iso);
		const after = mine();
		assert.equal(after.today, undefined, "no reviews and no lessons");
		assert.equal(after.later, undefined, "nothing to get ahead on");
		assert.equal(after.week.reviewsDueWeek, 0);
		assert.equal(after.week.lessonsPlannedWeek, 0);
		assert.equal(courses.courseView(courseId)!.plan!.reviewDue, 1, "its own page still offers the review");
	});

	it("/today leads to the start screen and /schedule to its week", () => {
		const target = (page: () => unknown) => {
			try {
				page();
			} catch (err) {
				return String((err as { digest?: unknown }).digest);
			}
			return "no redirect";
		};
		assert.match(target(TodayRedirectPage), /^NEXT_REDIRECT;[a-z]+;\/;/);
		assert.match(target(ScheduleRedirectPage), /^NEXT_REDIRECT;[a-z]+;\/\?view=week;/);
	});
});

describe("SchedulePage UI rendering", () => {
	const sampleWeek: ScheduleWeek = {
		startDate: "2026-12-21",
		endDate: "2026-12-27",
		todayDate: "2026-12-22",
		days: [
			{
				date: "2026-12-21",
				weekday: 0,
				relation: "past",
				courses: [
					{
						courseId: "c1",
						title: "Calc",
						reviewsDue: 0,
						reviewsDone: 2,
						lessons: [],
						doneLessons: [{ skillId: "sk_0", name: "Limits", weight: 2 }],
					},
				],
				reviewsDue: 0,
				reviewsDone: 2,
				lessonsPlanned: 0,
				lessonsDone: 1,
				exams: [],
			},
			{
				date: "2026-12-22",
				weekday: 1,
				relation: "today",
				courses: [
					{
						courseId: "c1",
						title: "Calc",
						reviewsDue: 3,
						reviewBatch: 3,
						reviewsDone: 0,
						lessons: [{ skillId: "sk_1", name: "Chain rule", weight: 3 }],
						doneLessons: [],
					},
				],
				reviewsDue: 3,
				reviewsDone: 0,
				lessonsPlanned: 1,
				lessonsDone: 0,
				exams: [],
			},
			{
				date: "2026-12-23",
				weekday: 2,
				relation: "future",
				courses: [
					{
						courseId: "c1",
						title: "Calc",
						reviewsDue: 2,
						reviewsDone: 0,
						lessons: [{ skillId: "sk_2", name: "Integration", weight: 2 }],
						doneLessons: [],
					},
				],
				reviewsDue: 2,
				reviewsDone: 0,
				lessonsPlanned: 1,
				lessonsDone: 0,
				exams: [],
			},
			{
				date: "2026-12-24",
				weekday: 3,
				relation: "future",
				courses: [{ courseId: "c1", title: "Calc", isExamDay: true, reviewsDue: 0, reviewsDone: 0, lessons: [], doneLessons: [] }],
				reviewsDue: 0,
				reviewsDone: 0,
				lessonsPlanned: 0,
				lessonsDone: 0,
				exams: [{ courseId: "c1", title: "Calc" }],
			},
			{ date: "2026-12-25", weekday: 4, relation: "future", courses: [], reviewsDue: 0, reviewsDone: 0, lessonsPlanned: 0, lessonsDone: 0, exams: [] },
			{ date: "2026-12-26", weekday: 5, relation: "future", courses: [], reviewsDue: 0, reviewsDone: 0, lessonsPlanned: 0, lessonsDone: 0, exams: [] },
			{ date: "2026-12-27", weekday: 6, relation: "future", courses: [], reviewsDue: 0, reviewsDone: 0, lessonsPlanned: 0, lessonsDone: 0, exams: [] },
		],
		courses: [
			{
				courseId: "c1",
				title: "Calc",
				examDate: "2026-12-24",
				daysLeft: 2,
				examThisWeek: "2026-12-24",
				known: 4,
				total: 10,
				progress: 40,
				reviewsDueWeek: 5,
				reviewsDoneWeek: 2,
				lessonsPlannedWeek: 2,
				lessonsDoneWeek: 1,
				dailyPace: 2,
				forecastStatus: "on-track",
				nextSkill: { skillId: "sk_1", name: "Chain rule" },
			},
		],
	};

	const sampleOverview: TodayOverview = {
		courses: [
			{
				courseId: "c1",
				title: "Calc",
				daysLeft: 2,
				reviewDue: 3,
				reviewBatch: 3,
				lessons: [{ skillId: "sk_1", name: "Chain rule", weight: 3 }],
			},
		],
		upcoming: [],
		totalActive: 1,
		week: sampleWeek,
	};

	it("opens on Today, under the name Schedule, with both tabs", () => {
		const html = renderToStaticMarkup(wrap(<SchedulePage initial={sampleOverview} />));
		assert.match(html, /<h1[^>]*>Schedule</);
		assert.match(html, /aria-pressed="true"[^>]*data-testid="schedule-tab-today"/);
		assert.match(html, /aria-pressed="false"[^>]*data-testid="schedule-tab-week"/);
		assert.match(html, /data-testid="today-page"/);
		assert.ok(!html.includes('data-testid="schedule-week"'));
	});

	it("Today says which courses are in exam mode and who switched, and only then", () => {
		const page = (overview: TodayOverview) => renderToStaticMarkup(wrap(<SchedulePage initial={overview} />));
		assert.ok(!page(sampleOverview).includes("exam-mode-notice"));
		const html = page({ ...sampleOverview, examMode: [{ courseId: "c1", title: "Calc", daysLeft: 1, readiness: 0.524 }, { courseId: "c2", title: "Physics", daysLeft: 10 }, { courseId: "c3", title: "Bio" }] });
		assert.match(html, /data-testid="exam-mode-notice"[\s\S]*Exam mode is on[\s\S]*Calc: <\/b>Exam tomorrow, 52% ready\.[\s\S]*Use my path[\s\S]*Physics: <\/b>You turned it on\. Exam in 10 days\.[\s\S]*Bio: <\/b>You turned it on\.</);
	});

	it("This week shows the seven days, the picked day's rows and one card per course", () => {
		const week = (date?: string) => renderToStaticMarkup(wrap(<SchedulePage initial={sampleOverview} view="week" initialDate={date} />));
		const future = week("2026-12-23");
		assert.match(future, /data-testid="week-summary"[\s\S]*2 reviews due, 2 lessons planned, 2 done, 1 exam/);
		assert.equal(future.match(/data-testid="week-day-2026-12-\d\d"/g)?.length, 7);
		assert.match(future, /2 skills to review/);
		assert.match(future, /data-testid="week-day-ahead-c1-sk_2"[\s\S]*Integration[\s\S]*Get ahead · Calc/);
		assert.match(future, /data-testid="week-course-c1"[\s\S]*On track[\s\S]*4 of 10 skills known[\s\S]*Exam 24 Dec 2026[\s\S]*Pace: 2 lessons a day/);
		assert.match(future, /data-testid="week-ahead-c1"[\s\S]*Get ahead[\s\S]*Chain rule/);

		const today = week();
		assert.match(today, /data-testid="schedule-tab-today"[^>]*>Today<span[^>]*>2</, "a course's reviews count as one thing to do");
		assert.match(today, /data-testid="schedule-tab-week"[^>]*>(?:<span data-mark[^>]*><\/span>)?This week<span[^>]*>4</, "counted the same way over the week");
		assert.match(today, /aria-pressed="true"[^>]*data-testid="week-day-2026-12-22"/, "opens on today");
		assert.match(today, /data-testid="week-day-review"[\s\S]*Review 3 skills/);
		assert.match(today, /data-testid="week-day-learn"[\s\S]*Chain rule/);

		const past = week("2026-12-21");
		assert.match(past, /2 skills reviewed/);
		assert.match(past, /Limits/);
		assert.match(week("2026-12-24"), /data-testid="week-day-exam"[\s\S]*Calc exam/);
		assert.match(week("2026-12-25"), /Nothing planned for this day\./);
	});

	it("no text of the week is smaller than 12 px (H3)", () => {
		const html = renderToStaticMarkup(wrap(<SchedulePage initial={sampleOverview} view="week" />));
		assert.doesNotMatch(html.slice(html.indexOf('data-testid="schedule-week"')), /text-\[(?:\d|1[01])(?:\.\d+)?px\]/);
	});

	it("without a course both tabs offer to make the first one", () => {
		const none: TodayOverview = { courses: [], upcoming: [], totalActive: 0, week: { ...sampleWeek, days: sampleWeek.days.map((d) => ({ ...d, courses: [], exams: [], reviewsDue: 0, reviewsDone: 0, lessonsPlanned: 0, lessonsDone: 0 })), courses: [] } };
		for (const view of ["today", "week"] as const) assert.match(renderToStaticMarkup(wrap(<SchedulePage initial={none} view={view} />)), /data-testid="today-first-course"/);
	});
});
