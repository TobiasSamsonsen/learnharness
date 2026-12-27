/** The course list of the window (components/course/course-list.ts): read ahead once, shared, and shown the moment the
 *  Courses page is pressed. */

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { parseHTML } from "linkedom";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { knownCourse } from "../components/course/known-courses.ts";
import { createNotifyHub, NotifyHubProvider } from "../components/server-events.tsx";
import { NAV_ITEMS } from "../components/shell/nav.tsx";
import type { CourseSummary } from "../src/core";

const summary = (id: string, title: string): CourseSummary => ({ id, title, status: "active", updatedAt: "2026-12-27T00:00:00Z", total: 4, known: 1, progress: 25, needsReview: 0 });

/** Requests the test answers by hand. */
let asked: Array<{ answer: (courses: CourseSummary[]) => void; fail: () => void }> = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
	asked = [];
	globalThis.fetch = (() => new Promise<Response>((resolve, reject) => {
		asked.push({ answer: (courses) => resolve(Response.json({ courses })), fail: () => reject(new Error("offline")) });
	})) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

let copy = 0;
/** The modules with nothing read yet. */
const fresh = async () => await import(`../components/course/course-list.ts?copy=${++copy}`) as typeof import("../components/course/course-list.ts");

test("reading ahead asks once, and a page that opens meanwhile waits for the same answer", async () => {
	const { prepareCourses, openCourses } = await fresh();
	prepareCourses();
	prepareCourses();
	const opened = openCourses();
	assert.equal(asked.length, 1);
	asked[0]!.answer([summary("course_ahead", "Read ahead")]);
	assert.equal(await opened, true);
	assert.equal(knownCourse("course_ahead")?.title, "Read ahead");
	prepareCourses();
	assert.equal(asked.length, 1, "nothing to prepare once it is read");
	void openCourses();
	assert.equal(asked.length, 2, "a page that opens later reads it anew");
});

test("a change asks again, and an overtaken answer does not put the old list back", async () => {
	const { openCourses, refreshCourses } = await fresh();
	const before = openCourses();
	const after = refreshCourses();
	assert.equal(asked.length, 2);
	asked[1]!.answer([summary("course_x", "Renamed")]);
	await after;
	asked[0]!.answer([summary("course_x", "Old name")]);
	await before;
	assert.equal(knownCourse("course_x")?.title, "Renamed");
});

test("a failed read says so and the next one asks again", async () => {
	const { openCourses } = await fresh();
	const first = openCourses();
	asked[0]!.fail();
	assert.equal(await first, false);
	await Promise.resolve();
	void openCourses();
	assert.equal(asked.length, 2);
});

test("only the Courses page is fetched ahead whole", () => {
	assert.deepEqual(NAV_ITEMS.filter((i) => i.ahead).map((i) => i.href), ["/courses"]);
});

test("the Courses page: quiet shapes until the list is read, then its rows, and rows at once the next time", async () => {
	const { CoursesPage } = await import("../components/courses-page.tsx");
	const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
	const tree = (
		<AppRouterContext.Provider value={router as never}>
			<PathnameContext.Provider value="/courses"><NotifyHubProvider hub={createNotifyHub()}><CoursesPage /></NotifyHubProvider></PathnameContext.Provider>
		</AppRouterContext.Provider>
	);
	const html = renderToStaticMarkup(tree);
	assert.ok(html.includes("courses-loading") && html.includes("New course") && !html.includes("No courses yet"));

	const dom = parseHTML('<html><body><div id="root"></div></body></html>');
	const globals = { window: dom.window, self: dom.window, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true };
	const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const has = (id: string) => dom.document.querySelector(`[data-testid="${id}"]`) !== null;
	let root: Root | undefined;
	try {
		root = createRoot(dom.document.getElementById("root")!);
		await act(async () => root!.render(tree));
		assert.ok(has("courses-loading") && !has("course-row"));
		await act(async () => asked[0]!.answer([summary("course_a", "Algebra"), summary("course_b", "Biology")]));
		assert.ok(!has("courses-loading") && has("course-row"));
		await act(async () => root!.unmount());

		root = createRoot(dom.document.getElementById("root")!);
		await act(async () => root!.render(tree));
		assert.equal(asked.length, 2, "it is read anew behind the rows");
		assert.ok(has("course-row") && !has("courses-loading"), "the rows stand before that answer");
		await act(async () => root!.unmount());
	} finally {
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});
