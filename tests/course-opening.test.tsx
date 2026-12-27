/** The course page's template (components/course/course-opening.tsx): what stands on screen until the course is read. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext, PathParamsContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { CourseOpening } from "../components/course/course-opening.tsx";
import { knownCourse, noteCourses } from "../components/course/known-courses.ts";
import type { CourseSummary } from "../src/core";

const summary = (id: string, title: string, total: number): CourseSummary => ({ id, title, status: "active", updatedAt: "2026-12-25T00:00:00Z", total, known: 0, progress: 0, needsReview: 0 });
const html = (id: string, search = "") => renderToStaticMarkup(
	<PathnameContext.Provider value={`/course/${id}`}>
		<PathParamsContext.Provider value={{ id }}>
			<SearchParamsContext.Provider value={new URLSearchParams(search)}><CourseOpening /></SearchParamsContext.Provider>
		</PathParamsContext.Provider>
	</PathnameContext.Provider>,
);

test("the template names a course a list has shown, and stands without a name otherwise", () => {
	noteCourses([summary("course_a", "Matte & mer", 12)]);
	assert.equal(knownCourse("course_a")?.total, 12);
	const known = html("course_a");
	assert.ok(known.includes("Matte &amp; mer") && known.includes("Up next") && known.includes("Notes and materials"));
	assert.ok(known.includes('aria-busy="true"') && known.includes("leave-page"), "marked as loading, with a way back");
	for (const label of ["Skills", "Progress", "Cards", "Exams"]) assert.ok(known.includes(label), `${label} is there from the start`);
	assert.ok(!known.includes('role="tab"'), "and cannot be pressed yet");
	const unknown = html("course_b");
	assert.ok(unknown.includes("Opening the course") && unknown.includes("Up next"));
});

test("a course without skills gets the frame only, and the exams tab no path", () => {
	noteCourses([summary("course_new", "New one", 0)]);
	const setup = html("course_new");
	assert.ok(setup.includes("New one") && !setup.includes("Up next") && !setup.includes("Progress"));
	for (const tab of ["papers", "cards"]) assert.ok(!html("course_b", `tab=${tab}`).includes("Up next"), tab);
});
