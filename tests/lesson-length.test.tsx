/**
 * Lesson length (2026-12-27; the lesson pace before): the pure core, the request parsers
 * and sanitizer, the agent prompt seam, the birth stamp, the course's time
 * note, and the UI surfaces (setup panel, length pill, course setting).
 *
 * The routes and stores run under an isolated LH_DATA_DIR, which must be set
 * before the first import that loads config.ts — so every app-module import
 * below is dynamic (the birth-stamp test's discipline).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { renderToStaticMarkup as renderBare } from "react-dom/server";
import { InteractionLayersProvider } from "../components/interaction-layers";
// the shared layers need their provider (AppShell mounts it; renders here have no shell)
const renderToStaticMarkup = (node: React.ReactElement) => renderBare(<InteractionLayersProvider>{node}</InteractionLayersProvider>);
import { createFauxCore } from "@earendil-works/pi-ai";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-length-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { isLessonMinutes, lessonLengthSection, lessonMinutesIn, lessonQuestions, sessionLessonMinutes, shorterLength } = await import("../src/core/lesson-length.ts");
const { sanitizeUserSettings } = await import("../src/core/settings.ts");
const { resolveSettings } = await import("../src/core/settings-resolution.ts");
const { parseGeneralSettingsBody, parseSettingsBody } = await import("../src/server/settings-body.ts");
const { createProberAgent, createTeacherAgent, createPracticeAgent } = await import("../src/agent/teacher-agent.ts");
const { POST } = await import("../app/api/chats/route.ts");
const { PATCH } = await import("../app/api/courses/[id]/route.ts");
const { writeSettings } = await import("../src/store/settings.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { stores } = await import("../src/server/stores.ts");
const { courseForTurn } = await import("../src/server/courses.ts");
const { DraftShell } = await import("../components/new-session.tsx");
const { SessionSetup } = await import("../components/session-setup.tsx");
const { LessonLengthControl } = await import("../components/lesson-length-control.tsx");
const { ComposerEdgeTools } = await import("../components/composer-edge.tsx");
const courses = await import("../src/server/courses.ts");
const { POST: sessionsPOST } = await import("../app/api/courses/[id]/sessions/route.ts");
const { CourseLessonLength } = await import("../components/course-lesson-length.tsx");
const { shorterLabel } = await import("../components/plan-tab.tsx");

after(() => {
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

describe("the lengths and the section", () => {
	const at = (minutes: number, minutesPerQuestion = 9) => ({ minutes, minutesPerQuestion });

	it("an old pace reads as a length; a session without either has no limit, whatever the default is", () => {
		assert.deepEqual((["crash", "efficient", "thorough"] as const).map((pace) => lessonMinutesIn({ pace })), [25, 45, 0]);
		assert.equal(lessonMinutesIn({ lessonMinutes: 60, pace: "crash" }), 60, "the length wins");
		assert.equal(lessonMinutesIn({ lessonMinutes: 0, pace: "crash" }), 0, "no limit is a choice, not a missing value");
		assert.equal(lessonMinutesIn({}), undefined);
		assert.equal(sessionLessonMinutes(undefined), 0);
		assert.ok([0, 10, 25, 45, 60, 240].every(isLessonMinutes) && ![5, 241, 25.5, "25", null, undefined, NaN].some(isLessonMinutes));
		assert.deepEqual([0, 60, 45, 30, 25].map(shorterLength), [60, 45, 25, 25, undefined]);
	});

	it("no limit and no exam adds nothing, so existing prompts stay byte-identical", () => {
		assert.equal(lessonLengthSection("teacher", at(0)), "");
		assert.equal(lessonLengthSection("prober", at(0)), "");
	});

	it("the teacher gets the minutes as a number of questions at the learner's speed", () => {
		assert.deepEqual([25, 45, 60].map((m) => lessonQuestions(m, 9)), [3, 5, 7]);
		assert.equal(lessonQuestions(10, 15), 2, "a check and the final at least");
		const text = lessonLengthSection("teacher", at(45));
		assert.match(text, /^<lesson_length>\n[\s\S]*about 45 minutes[\s\S]*about 5 questions in all[\s\S]*at most 3 steps[\s\S]*<\/lesson_length>$/);
		assert.match(text, /overrides "thorough, not coverage", "never rush forward" and "no size ceiling"/);
		assert.match(lessonLengthSection("teacher", at(45, 4)), /about 11 questions in all/);
		assert.doesNotMatch(text, /skip the confirmation stop/);
	});

	it("a short lesson keeps to the key idea and starts at once", () => {
		const text = lessonLengthSection("teacher", at(25));
		assert.match(text, /about 3 questions in all[\s\S]*at most 2 steps/);
		assert.match(text, /Skip the opener\.[\s\S]*skip the confirmation stop[\s\S]*the cue that tells him when to use it/);
	});

	it("the length never ends a lesson, and a gap is always repaired (owner, 2026-12-27)", () => {
		for (const minutes of [25, 45, 60]) {
			const text = lessonLengthSection("teacher", at(minutes));
			assert.match(text, /NEVER a cut-off\. When the lesson runs over, go on as planned to the final problem/);
			assert.match(text, /IS a real gap: repair it briefly and ask that step again/);
			assert.match(text, /Never skip a prerequisite he demonstrably lacks/);
		}
	});

	it("the prober keeps to a question or two", () => {
		assert.match(lessonLengthSection("prober", at(45)), /Ask one or two questions/);
		assert.match(lessonLengthSection("prober", at(25)), /at most ONE question/);
	});

	it("the exam is stated plainly, and no limit keeps the usual depth", () => {
		const exam = "14 Dec 2026, 30 days left";
		assert.equal(lessonLengthSection("teacher", at(0), exam), `<lesson_length>\nThe learner's exam: ${exam}. Use it to judge how much to cover and what to cut, but keep the usual depth unless he asks to move faster.\n</lesson_length>`);
		assert.match(lessonLengthSection("teacher", at(25), exam), /30 days left\. Use it to judge how much to cover and what to cut\.\n<\/lesson_length>$/);
	});
});

describe("the request parsers and the sanitizer", () => {
	it("a chat's length parses; a bad value is a 400; an old pace rides along", () => {
		assert.deepEqual(parseSettingsBody({ lessonMinutes: 0 }), { ok: true, settings: { lessonMinutes: 0 } });
		assert.deepEqual(parseSettingsBody({ lessonMinutes: 45, pace: "crash" }), { ok: true, settings: { lessonMinutes: 45, pace: "crash" } });
		const bad = parseSettingsBody({ lessonMinutes: 5 });
		assert.ok(!bad.ok && /lessonMinutes must be 0/.test(bad.error));
	});

	it("the default length parses, sanitizes, and resolves: its own value, the old pace's, else 45", () => {
		assert.deepEqual(parseGeneralSettingsBody({ lessonMinutes: 60 }), { ok: true, settings: { lessonMinutes: 60 } });
		assert.ok(!parseGeneralSettingsBody({ lessonMinutes: "x" }).ok);
		assert.deepEqual(sanitizeUserSettings({ general: { lessonMinutes: 25, pace: "crash", language: "nb" } })?.general, { lessonMinutes: 25, pace: "crash", language: "nb" });
		assert.deepEqual(sanitizeUserSettings({ general: { lessonMinutes: 3, pace: "nope" } })?.general, {});
		assert.equal(resolveSettings(null).general.lessonMinutes, 45);
		assert.equal(resolveSettings({ version: 1, general: { pace: "crash" } }).general.lessonMinutes, 25);
		assert.equal(resolveSettings({ version: 1, general: { lessonMinutes: 0, pace: "crash" } }).general.lessonMinutes, 0);
	});
});

describe("the agent prompt seam", () => {
	const engine = () => {
		const faux = createFauxCore({});
		return { model: faux.getModel(), streamFn: faux.streamSimple };
	};
	type Length = { minutes: number; minutesPerQuestion: number; exam?: string };
	const prober = (length?: Length) =>
		createProberAgent({ chatId: "chat_x", chatStore: undefined as never, deliver: () => {} } as never, { engine: engine(), ...(length ? { length } : {}) });

	it("the teacher gets the section; no limit is byte-identical to no length at all", () => {
		const none = createTeacherAgent(undefined, { engine: engine() }).state.systemPrompt;
		assert.equal(createTeacherAgent(undefined, { engine: engine(), length: { minutes: 0, minutesPerQuestion: 8 } }).state.systemPrompt, none);
		const short = createTeacherAgent(undefined, { engine: engine(), length: { minutes: 25, minutesPerQuestion: 8, exam: "14 Dec 2026, 30 days left" } }).state.systemPrompt;
		assert.match(short, /<lesson_length>[\s\S]*about 25 minutes[\s\S]*14 Dec 2026, 30 days left[\s\S]*<\/lesson_length>/);
		assert.ok(short.startsWith(none.split("<lesson_language>")[0]!.trimEnd()), "the base prompt is untouched; the section is appended");
	});

	it("the prober gets its own wording, and practice none", () => {
		assert.equal(prober({ minutes: 0, minutesPerQuestion: 8 }).state.systemPrompt, prober().state.systemPrompt);
		assert.match(prober({ minutes: 45, minutesPerQuestion: 8 }).state.systemPrompt, /<lesson_length>[\s\S]*one or two questions/);
		const practice = (length?: Length) =>
			createPracticeAgent({ chatId: "chat_x", chatStore: undefined as never } as never, { engine: engine(), tools: {}, ...(length ? { length } : {}) }).state.systemPrompt;
		assert.equal(practice({ minutes: 25, minutesPerQuestion: 8 }), practice());
	});
});

describe("the birth stamp and the creation request", () => {
	const post = (body: unknown) =>
		POST(new Request("http://test/api/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

	it("a new session is stamped 45 minutes by default, and from the default (general.lessonMinutes) once one is set", async () => {
		writeSettings({ version: 1 });
		const first = (await (await post({ title: "limits" })).json()) as { id: string };
		assert.equal(chatStore.getChat(first.id)?.settings?.lessonMinutes, 45);
		writeSettings({ version: 1, general: { lessonMinutes: 60 } });
		const second = (await (await post({ title: "limits again" })).json()) as { id: string };
		assert.equal(chatStore.getChat(second.id)?.settings?.lessonMinutes, 60);
		assert.equal(chatStore.getChat(first.id)?.settings?.lessonMinutes, 45, "a later default never reaches an existing session");
	});

	it("the setup panel's length rides the creation and wins over the default", async () => {
		writeSettings({ version: 1, general: { lessonMinutes: 0 } });
		const res = await post({ title: "integrals", lessonMinutes: 25 });
		assert.equal(res.status, 200);
		const { id } = (await res.json()) as { id: string };
		const settings = chatStore.getChat(id)?.settings;
		assert.equal(settings?.lessonMinutes, 25);
	});

	it("a bad length is refused before any session exists", async () => {
		const before = chatStore.listChats().length;
		assert.equal((await post({ title: "x", lessonMinutes: 7 })).status, 400);
		assert.equal(chatStore.listChats().length, before, "no orphan chat");
	});
});

describe("the course's exam date", () => {
	const patch = (id: string, body: unknown) =>
		PATCH(new Request(`http://test/api/courses/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), {
			params: Promise.resolve({ id }),
		});

	it("empty body is rejected by PATCH", async () => {
		const course = stores.courseStore.createCourse("Calculus 2");
		assert.equal((await patch(course.id, {})).status, 400, "the original rejection stands for an empty body");
	});

	it("is what reaches a course session's turn, read fresh", async () => {
		const course = stores.courseStore.createCourse("Statistics");
		const chat = chatStore.createChat("learn", undefined, { courseId: course.id, mode: "learn", skillIds: [] });
		assert.equal(courseForTurn(chat.id)?.exam, undefined, "no exam date, nothing to say");
		stores.courseStore.updateCourse(course.id, { note: "test on Monday" });
		assert.equal(courseForTurn(chat.id)?.exam, undefined, "a stored time note is not injected any more");
		assert.equal((courseForTurn(chat.id) as { note?: string } | undefined)?.note, undefined, "and is not carried as a note either");
		const inDays = (n: number) => {
			const d = new Date(Date.now() + n * 86_400_000);
			return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
		};
		stores.courseStore.updateCourse(course.id, { examDate: inDays(30) });
		assert.match(courseForTurn(chat.id)?.exam ?? "", /^\d{1,2} \w{3} \d{4}, 30 days left$/);
		stores.courseStore.updateCourse(course.id, { examDate: inDays(-2) });
		assert.equal(courseForTurn(chat.id)?.exam, undefined, "a passed exam says nothing");
	});
});

describe("the UI surfaces", () => {
	it("the setup panel offers the lengths with the chosen one checked", () => {
		const html = renderToStaticMarkup(<SessionSetup lessonMinutes={45} onLessonMinutes={() => {}} />);
		assert.match(html, /data-testid="session-setup"/);
		for (const id of [25, 45, 60, 0]) assert.match(html, new RegExp(`data-testid="setup-length-${id}"`));
		assert.match(html, /role="radio"[^>]*aria-checked="true"[^>]*data-testid="setup-length-45"/);
		assert.match(html, /role="radio"[^>]*aria-checked="false"[^>]*data-testid="setup-length-25"/);
		assert.doesNotMatch(html, /setup-note/);
	});

	it("the draft shell centers the panel under the title only when given one", () => {
		const base = { busy: false, text: "", onChange: () => {}, onSend: () => {} };
		const withPanel = renderToStaticMarkup(<DraftShell {...base} setup={<span data-testid="the-panel" />} />);
		assert.match(withPanel, /New session[\s\S]*data-testid="the-panel"/);
		const plain = renderToStaticMarkup(<DraftShell {...base} />);
		assert.match(plain, /The tutor starts by finding out what you already know\./);
		assert.doesNotMatch(plain, /the-panel/);
		const practice = renderToStaticMarkup(<DraftShell {...base} mode="practice" />);
		assert.doesNotMatch(practice, /session-setup/, "practice sessions have no lesson length");
	});

	it("the length pill rides the composer's edge for a running session only", () => {
		const running = renderToStaticMarkup(<ComposerEdgeTools chatId="chat_x" />);
		assert.match(running, /data-testid="stats-language"[\s\S]*data-testid="stats-lesson-length"/);
		const draft = renderToStaticMarkup(<ComposerEdgeTools />);
		assert.doesNotMatch(draft, /stats-lesson-length/);
	});

	it("the pill shows No limit until the record loads", () => {
		const html = renderToStaticMarkup(<LessonLengthControl chatId="chat_x" />);
		assert.match(html, /aria-label="Lesson length: No limit"/);
		assert.match(html, /data-testid="stats-lesson-length"[^>]*>\s*<span[^>]*>No limit<\/span>/);
	});

});

describe("a course's lesson length and the Learn start", () => {
	const patch = (id: string, body: unknown) =>
		PATCH(new Request(`http://test/api/courses/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), {
			params: Promise.resolve({ id }),
		});
	const postSession = (id: string, body: unknown) =>
		sessionsPOST(new Request(`http://test/api/courses/${id}/sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), {
			params: Promise.resolve({ id }),
		});
	/** A course with one approved skill, ready for a Learn session. */
	const learnableCourse = (title: string) => {
		const course = stores.courseStore.createCourse(title);
		stores.courseStore.updateCourse(course.id, {
			status: "draft",
			draft: { createdAt: "t", summary: "s", skills: [{ key: "s1", name: `Skill ${title}`, statement: "Do it", requires: [], restsOn: [] }] },
		});
		const approved = courses.approveCourse(course.id);
		assert.ok(approved.ok);
		return { courseId: course.id, skillId: approved.value.skills[0]! };
	};

	it("PATCH sets the course's length and returns it; null clears it; a bad one is a 400", async () => {
		const course = stores.courseStore.createCourse("Pace course");
		const set = await patch(course.id, { lessonMinutes: 25 });
		assert.equal(set.status, 200);
		assert.equal(((await set.json()) as { lessonMinutes?: number }).lessonMinutes, 25);
		assert.equal(stores.courseStore.getCourse(course.id)?.lessonMinutes, 25);
		const cleared = await patch(course.id, { lessonMinutes: null });
		assert.equal(cleared.status, 200);
		assert.equal(((await cleared.json()) as { lessonMinutes?: number }).lessonMinutes, undefined);
		assert.equal(stores.courseStore.getCourse(course.id)?.lessonMinutes, undefined, "null clears it");
		assert.equal((await patch(course.id, { lessonMinutes: 7 })).status, 400);
		assert.equal(stores.courseStore.getCourse(course.id)?.lessonMinutes, undefined, "a bad length changes nothing");
	});

	it("a Learn session takes the picked length first", () => {
		writeSettings({ version: 1, general: { lessonMinutes: 0 } });
		const { courseId, skillId } = learnableCourse("Explicit wins");
		stores.courseStore.updateCourse(courseId, { lessonMinutes: 45 });
		const out = courses.createCourseSession(courseId, "learn", skillId, 25);
		assert.ok(out.ok);
		assert.equal(chatStore.getChat(out.value.id)?.settings?.lessonMinutes, 25);
	});

	it("a Learn session with no pick takes the course's length", () => {
		writeSettings({ version: 1, general: { lessonMinutes: 25 } });
		const { courseId, skillId } = learnableCourse("Course wins");
		stores.courseStore.updateCourse(courseId, { lessonMinutes: 45 });
		const out = courses.createCourseSession(courseId, "learn", skillId);
		assert.ok(out.ok);
		assert.equal(chatStore.getChat(out.value.id)?.settings?.lessonMinutes, 45);
	});

	it("with no course length, a Learn session takes the global default", () => {
		writeSettings({ version: 1, general: { lessonMinutes: 25 } });
		const { courseId, skillId } = learnableCourse("Global wins");
		const out = courses.createCourseSession(courseId, "learn", skillId);
		assert.ok(out.ok);
		assert.equal(chatStore.getChat(out.value.id)?.settings?.lessonMinutes, 25);
	});

	it("with no course length and no default, a Learn session is 45 minutes", () => {
		writeSettings({ version: 1 });
		const { courseId, skillId } = learnableCourse("Factory thorough");
		const out = courses.createCourseSession(courseId, "learn", skillId);
		assert.ok(out.ok);
		assert.equal(chatStore.getChat(out.value.id)?.settings?.lessonMinutes, 45);
	});

	it("POST sessions with a bad length is a 400", async () => {
		const { courseId, skillId } = learnableCourse("Bad pace post");
		const res = await postSession(courseId, { mode: "learn", skillId, lessonMinutes: 7 });
		assert.equal(res.status, 400);
	});
});

describe("the length UI, rendered", () => {
	it("the course's select shows its own length, and one that is not on the list", () => {
		const html = (lessonMinutes?: number) => renderToStaticMarkup(<CourseLessonLength courseId="c" lessonMinutes={lessonMinutes} globalLessonMinutes={45} onSaved={() => {}} />);
		assert.match(html(25), /data-testid="course-lesson-length-select"[\s\S]*<option value="25"[^>]*selected[^>]*>25 min<\/option>/);
		assert.match(html(0), /<option value="0"[^>]*selected[^>]*>No limit<\/option>/);
		assert.match(html(30), /<option value="30"[^>]*selected[^>]*>30 min<\/option>/);
		assert.match(html(), /<option value=""[^>]*selected[^>]*>Global default \(45 min\)<\/option>/);
	});

	it("Catch up names each shorter length once, and leaves out a course that has none", () => {
		assert.equal(shorterLabel([{ title: "A", lessonMinutes: 0 }, { title: "B", lessonMinutes: 45 }, { title: "C", lessonMinutes: 0 }, { title: "D", lessonMinutes: 25 }]), "60 min lessons in A and C, 25 min lessons in B");
	});

	it("clearing a course's length clears its old pace too, or the default would never show", () => {
		const course = stores.courseStore.createCourse("Old pace");
		stores.courseStore.updateCourse(course.id, { pace: "crash" });
		courses.setCourseLessonMinutes(course.id, undefined);
		const saved = stores.courseStore.getCourse(course.id);
		assert.deepEqual([saved?.pace, saved?.lessonMinutes], [undefined, undefined]);
	});
});
