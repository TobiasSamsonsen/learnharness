/**
 * Tests for the Courses UI overhaul additions:
 *   - POST /api/courses with full Step 1 fields
 *   - PATCH /api/courses/[id] onboardingCompleted
 *   - DELETE /api/courses/[id]/draft (discardCourseDraft)
 *   - scheduleAutoWeigh fail-soft guards
 *   - todayOverview() (dueThisWeek, upcoming, totalActive)
 *   - Onboarding wizard Steps 1–4 rendering (without vocabulary UI)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-course-onboarding-"));
process.env.LH_DATA_DIR = TMP_DATA;

const courses = await import("../src/server/courses.ts");
const cov = await import("../src/server/course-vocabulary.ts");
const { courseStore } = await import("../src/store/courses.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { skillStore } = await import("../src/store/skills.ts");
const coursesRoute = await import("../app/api/courses/route.ts");
const courseRoute = await import("../app/api/courses/[id]/route.ts");
const approveRoute = await import("../app/api/courses/[id]/approve/route.ts");
const draftRoute = await import("../app/api/courses/[id]/draft/route.ts");
const { CourseOnboarding, NewCourseOnboarding } = await import("../components/course-onboarding.tsx");
const { CourseSkillSheet } = await import("../components/course-skill-sheet.tsx");
const { CourseBody } = await import("../components/course-page.tsx");
const { InteractionLayersProvider } = await import("../components/interaction-layers.tsx");
import { glossaryOf, term } from "./vocabulary-fixtures.ts";

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const noopRouter = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch: async () => {} } as never;

describe("course creation, onboarding persistence, and draft discard", () => {
	it("POST /api/courses creates a course atomically with Step 1 options", async () => {
		const res = await coursesRoute.POST(
			new Request("http://x/api/courses", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: "Linear Algebra",
					language: "nb",
					folder: "2026 Fall",
					examDate: "2027-05-15",
					lessonMinutes: 60,
				}),
			}),
		);
		assert.equal(res.status, 201);
		const body = (await res.json()) as { id: string; title: string };
		assert.equal(body.title, "Linear Algebra");
		const stored = courseStore.getCourse(body.id)!;
		assert.equal(stored.language, "nb");
		assert.equal(stored.folder, "2026 Fall");
		assert.equal(stored.examDate, "2027-05-15");
		assert.equal(stored.lessonMinutes, 60);
	});

	it("POST /api/courses rejects invalid optional fields with 400", async () => {
		const badLang = await coursesRoute.POST(new Request("http://x/api/courses", { method: "POST", body: JSON.stringify({ title: "X", language: "xx" }) }));
		assert.equal(badLang.status, 400);
		const badDate = await coursesRoute.POST(new Request("http://x/api/courses", { method: "POST", body: JSON.stringify({ title: "X", examDate: "not-a-date" }) }));
		assert.equal(badDate.status, 400);
	});

	it("PATCH /api/courses/[id] persists onboardingCompleted", async () => {
		const c = courses.createCourse("Physics");
		const bad = await courseRoute.PATCH(
			new Request(`http://x/api/courses/${c.id}`, { method: "PATCH", body: JSON.stringify({ onboardingCompleted: "yes" }) }),
			{ params: Promise.resolve({ id: c.id }) },
		);
		assert.equal(bad.status, 400);
		const ok = await courseRoute.PATCH(
			new Request(`http://x/api/courses/${c.id}`, { method: "PATCH", body: JSON.stringify({ onboardingCompleted: true }) }),
			{ params: Promise.resolve({ id: c.id }) },
		);
		assert.equal(ok.status, 200);
		const data = (await ok.json()) as { onboardingCompleted?: boolean };
		assert.equal(data.onboardingCompleted, true);
		assert.equal(courseStore.getCourse(c.id)?.onboardingCompleted, true);
	});

	it("DELETE /api/courses/[id]/draft discards a pending re-draft and keeps the active course", async () => {
		const c = courses.createCourse("Calc");
		courseStore.updateCourse(c.id, {
			status: "draft",
			draft: { createdAt: "t", summary: "s", skills: [{ key: "s1", name: "Limits", statement: "Compute limits", requires: [], restsOn: [] }] },
		});
		const approved = courses.approveCourse(c.id);
		assert.ok(approved.ok);
		courseStore.updateCourse(c.id, {
			draft: { createdAt: "t2", summary: "re-draft", skills: [{ key: "s1", name: "New", statement: "Do new", requires: [], restsOn: [] }] },
		});
		const res = await draftRoute.DELETE(new Request(`http://x/api/courses/${c.id}/draft`, { method: "DELETE" }), {
			params: Promise.resolve({ id: c.id }),
		});
		assert.equal(res.status, 200);
		const after = courseStore.getCourse(c.id)!;
		assert.equal(after.status, "active");
		assert.equal(after.draft, undefined);
		assert.equal(after.skills.length, 1);
	});

	it("scheduleAutoWeigh skips silently when inactive, without skills, or without materials", () => {
		const c = courses.createCourse("Empty");
		assert.equal(courses.scheduleAutoWeigh(c.id, { delayMs: 0 }), false);
		assert.equal(courses.scheduleAutoWeigh("course_missing", { delayMs: 0 }), false);
		assert.equal(courseStore.getCourse(c.id)?.weightsError, undefined);
	});

	it("todayOverview places each course in only one list: due today in courses, caught up in upcoming", () => {
		const c = courses.createCourse("Stats");
		courseStore.updateCourse(c.id, {
			status: "draft",
			draft: { createdAt: "t", summary: "s", skills: [{ key: "s1", name: "Mean", statement: "Find mean", requires: [], restsOn: [] }] },
		});
		const approved = courses.approveCourse(c.id);
		assert.ok(approved.ok);
		const overview = courses.todayOverview();
		assert.ok(overview.totalActive >= 1);
		// Unlearned skill is suggested today -> appears in courses, NOT duplicated in upcoming
		const statsToday = overview.courses.find((u) => u.courseId === c.id);
		assert.ok(statsToday);
		assert.equal(statsToday.lessons[0]?.name, "Mean");
		assert.equal(overview.upcoming.find((u) => u.courseId === c.id), undefined);
	});

	it("todayOverview says when a course is in exam mode, whether the app or the learner switched", async () => {
		const { addDays } = await import("../src/core/study-plan.ts");
		const { formatLocalDate } = await import("../src/core/schedule.ts");
		const c = courses.createCourse("Exam soon");
		courseStore.updateCourse(c.id, { status: "draft", draft: { createdAt: "t", summary: "s", skills: [{ key: "s1", name: "Mean", statement: "Find mean", requires: [], restsOn: [] }] } });
		assert.ok(courses.approveCourse(c.id).ok);
		const mine = () => (courses.todayOverview().examMode ?? []).find((m) => m.courseId === c.id);
		courseStore.updateCourse(c.id, { examDate: addDays(formatLocalDate(new Date()), 40) });
		assert.equal(mine(), undefined);
		courseStore.updateCourse(c.id, { examDate: addDays(formatLocalDate(new Date()), 5) });
		assert.deepEqual(mine(), { courseId: c.id, title: "Exam soon", daysLeft: 5, readiness: 0 });
		assert.ok(courses.setCourseLearningPath(c.id, { mode: "path" }).ok);
		assert.equal(mine(), undefined);
		assert.ok(courses.setCourseLearningPath(c.id, { mode: "exam" }).ok);
		assert.deepEqual(mine(), { courseId: c.id, title: "Exam soon", daysLeft: 5 });
		courseStore.updateCourse(c.id, { examDate: undefined });
		assert.deepEqual(mine(), { courseId: c.id, title: "Exam soon" });
		courseStore.updateCourse(c.id, { examDate: addDays(formatLocalDate(new Date()), -3) });
		assert.equal(mine(), undefined, "an exam that is over asks for nothing on Today");
	});
});

describe("Course onboarding UI", () => {
	const baseCourse = { id: "course_ob", title: "Bio", createdAt: "t", updatedAt: "t", status: "new" as const, skills: [] as string[] };

	it("renders Step 1 (Basics) cleanly at /course/new", () => {
		const html = renderToStaticMarkup(
			<AppRouterContext.Provider value={noopRouter}>
				<NewCourseOnboarding folders={["2026 Fall"]} defaultLanguage="en" defaultLessonMinutes={45} />
			</AppRouterContext.Provider>,
		);
		assert.match(html, /data-testid="onboarding-new-course"/);
		assert.match(html, /data-testid="onboarding-title-input"/);
		assert.match(html, /data-testid="onboarding-language-select"/);
		assert.match(html, /data-testid="onboarding-folder-select"/);
		assert.match(html, /data-testid="onboarding-exam-date-input"/);
		assert.match(html, /Next: Add sources/);
	});

	it("renders Step 2 (Sources) and enables Build skill map only with 1+ source", () => {
		const empty = renderToStaticMarkup(
			<CourseOnboarding
				course={baseCourse}
				reused={{}}
				skillCount={0}
				allContextCheck={false}
				drafting={false}
				weighing={false}
				busy={false}
				error={null}
				materialCount={0}
				readingCount={0}
				onMaterialsChange={() => {}}
				onDraft={() => {}}
				onApprove={() => {}}
				onCompleteOnboarding={() => {}}
			/>,
		);
		assert.match(empty, /data-testid="onboarding-step-2"/);
		assert.match(empty, /data-testid="course-materials-panel"/);
		assert.match(empty.match(/<button[^>]*data-testid="onboarding-build-map"[^>]*>/)![0], /disabled=""/);

		const ready = renderToStaticMarkup(
			<CourseOnboarding
				course={baseCourse}
				reused={{}}
				skillCount={0}
				allContextCheck={false}
				drafting={false}
				weighing={false}
				busy={false}
				error={null}
				materialCount={1}
				readingCount={1}
				onMaterialsChange={() => {}}
				onDraft={() => {}}
				onApprove={() => {}}
				onCompleteOnboarding={() => {}}
			/>,
		);
		assert.doesNotMatch(ready.match(/<button[^>]*data-testid="onboarding-build-map"[^>]*>/)![0], /disabled=""/);
		assert.match(ready, /1 reading in background/);
	});

	it("renders Step 3 (Skill map draft review) without any vocabulary UI", () => {
		const html = renderToStaticMarkup(
			<CourseOnboarding
				course={{
					...baseCourse,
					status: "draft",
					draft: {
						createdAt: "t",
						summary: "One skill.",
						skills: [{ key: "s1", name: "Cells", statement: "Describe cells", requires: [], restsOn: [], cite: "Ch. 1" }],
					},
				}}
				reused={{}}
				skillCount={0}
				allContextCheck={false}
				drafting={false}
				weighing={false}
				busy={false}
				error={null}
				materialCount={1}
				readingCount={0}
				onMaterialsChange={() => {}}
				onDraft={() => {}}
				onApprove={() => {}}
				onCompleteOnboarding={() => {}}
			/>,
		);
		assert.match(html, /data-testid="onboarding-step-3"/);
		assert.match(html, /Review your skill map/);
		assert.match(html, /Cells/);
		assert.match(html, /Approve skill map/);
		assert.doesNotMatch(html, /draft-coverage-|draft-terms-|glossary/i);
	});

	it("renders Step 4 (Starting point) with auto-weigh indicator when weighing", () => {
		const html = renderToStaticMarkup(
			<CourseOnboarding
				course={{ ...baseCourse, status: "active", skills: ["sk_1"] }}
				reused={{}}
				skillCount={1}
				allContextCheck={false}
				drafting={false}
				weighing={true}
				busy={false}
				error={null}
				materialCount={1}
				readingCount={0}
				onMaterialsChange={() => {}}
				onDraft={() => {}}
				onApprove={() => {}}
				onCompleteOnboarding={() => {}}
			/>,
		);
		assert.match(html, /data-testid="onboarding-step-4"/);
		assert.match(html, /data-testid="placement-take"/);
		assert.match(html, /data-testid="placement-skip"/);
		assert.match(html, /data-testid="onboarding-auto-weighing"/);
	});
});

describe("background vocabulary pipeline", () => {
	const LEC = { id: "mat_bg", name: "Lecture 1.pdf" };
	const GLOSSARY = glossaryOf([
		{
			material: LEC,
			terms: [
				term("eigenvalue", { page: 2, def: "a scalar factor for an eigenvector" }),
				term("determinant", { page: 4, def: "a scalar invariant of a square matrix" }),
			],
		},
	]);
	const entryId = (name: string) => Object.values(GLOSSARY.terms).find((e) => e.term === name)!.id;

	it("POST /api/courses/[id]/approve with {} keeps assigned terms and leaves unassigned core terms undecided", async () => {
		const eigId = entryId("eigenvalue");
		const detId = entryId("determinant");
		const c = courses.createCourse("LinAlg Vocab");
		cov.setCoverageGlossarySource((id) => (id === c.id ? GLOSSARY : null));
		try {
			courseStore.updateCourse(c.id, {
				status: "draft",
				draft: {
					createdAt: "t",
					summary: "s",
					skills: [{ key: "s1", name: "Eigenvalues", statement: "Find eigenvalues", requires: [], restsOn: [] }],
					coverage: {
						items: [{ entryId: eigId, name: "eigenvalue", skills: ["s1"] }],
						links: [],
						dropped: [],
						incomplete: [],
						shown: { full: 2, names: 0, omitted: 0 },
					},
				},
			});
			const res = await approveRoute.POST(
				new Request(`http://x/api/courses/${c.id}/approve`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({}),
				}),
				{ params: Promise.resolve({ id: c.id }) },
			);
			assert.equal(res.status, 200);
			const updated = courseStore.getCourse(c.id)!;
			assert.equal(updated.status, "active");
			assert.equal(updated.skills.length, 1);
			const items = updated.coverage?.items ?? [];
			const eig = items.find((i) => i.entryId === eigId);
			assert.ok(eig);
			assert.deepEqual(eig.skills, [updated.skills[0]]);
			assert.equal(eig.excluded, undefined);
			// determinant must remain undecided (not excluded with leftAtApproval)
			const det = items.find((i) => i.entryId === detId);
			assert.equal(det, undefined);
			assert.equal(cov.hasUnassignedCoreTerms(updated), true);
		} finally {
			cov.setCoverageGlossarySource(undefined);
		}
	});

	it("hasUnassignedCoreTerms respects assigned, excluded, and suggested-excluded terms", () => {
		const eigId = entryId("eigenvalue");
		const detId = entryId("determinant");
		const c = courses.createCourse("Unassigned Check");
		skillStore.appendSkillLines([{ id: "sk_vocab_1", name: "Matrices", statement: "Work with matrices", requires: [], restsOn: [], createdAt: "2026-11-01T00:00:00Z" }]);
		cov.setCoverageGlossarySource((id) => (id === c.id ? GLOSSARY : null));
		try {
			// Active course with no coverage: both core terms are unassigned
			courseStore.updateCourse(c.id, { status: "active", skills: ["sk_vocab_1"] });
			assert.equal(cov.hasUnassignedCoreTerms(courseStore.getCourse(c.id)!), true);

			// One assigned, one unassigned: still true
			courseStore.updateCourse(c.id, {
				coverage: { updatedAt: "t", items: [{ entryId: eigId, name: "eigenvalue", skills: ["sk_vocab_1"] }], links: [] },
			});
			assert.equal(cov.hasUnassignedCoreTerms(courseStore.getCourse(c.id)!), true);

			// One assigned, one already suggested for exclusion: false (avoid looping)
			courseStore.updateCourse(c.id, {
				coverage: {
					updatedAt: "t",
					items: [{ entryId: eigId, name: "eigenvalue", skills: ["sk_vocab_1"] }],
					links: [],
					suggested: { excluded: [{ key: detId, reason: "out of scope" }], links: [] },
				},
			});
			assert.equal(cov.hasUnassignedCoreTerms(courseStore.getCourse(c.id)!), false);

			// Both decided (assigned + excluded): false
			courseStore.updateCourse(c.id, {
				coverage: {
					updatedAt: "t",
					items: [
						{ entryId: eigId, name: "eigenvalue", skills: ["sk_vocab_1"] },
						{ entryId: detId, name: "determinant", excluded: "not taught" },
					],
					links: [],
				},
			});
			assert.equal(cov.hasUnassignedCoreTerms(courseStore.getCourse(c.id)!), false);
		} finally {
			cov.setCoverageGlossarySource(undefined);
		}
	});

	it("scheduleAutoTermMap fails soft when missing, inactive, without skills, or unconfigured", () => {
		const c = courses.createCourse("AutoTermMap Guards");
		assert.equal(courses.scheduleAutoTermMap("course_missing", { delayMs: 0 }), false);
		assert.equal(courses.scheduleAutoTermMap(c.id, { delayMs: 0 }), false);
		skillStore.appendSkillLines([{ id: "sk_atm_1", name: "Vectors", statement: "Add vectors", requires: [], restsOn: [], createdAt: "2026-11-01T00:00:00Z" }]);
		courseStore.updateCourse(c.id, { status: "active", skills: ["sk_atm_1"] });
		// No glossary terms & no planner model configured in tmp dir
		assert.equal(courses.scheduleAutoTermMap(c.id, { delayMs: 0 }), false);
		assert.equal(courseStore.getCourse(c.id)?.coverageError, undefined);
		assert.equal(courses.deleteCourse(c.id), true);
	});

	it("Learn sessions on an approved course with mapped vocabulary receive ChatCourseLink.vocabulary and prompt/finish hooks", () => {
		const eigId = entryId("eigenvalue");
		const c = courses.createCourse("Session Vocab");
		skillStore.appendSkillLines([{ id: "sk_sv_1", name: "Eigen", statement: "Compute eigenvalues", requires: [], restsOn: [], createdAt: "2026-11-01T00:00:00Z" }]);
		cov.setCoverageGlossarySource((id) => (id === c.id ? GLOSSARY : null));
		try {
			courseStore.updateCourse(c.id, {
				status: "active",
				skills: ["sk_sv_1"],
				coverage: { updatedAt: "t", items: [{ entryId: eigId, name: "eigenvalue", skills: ["sk_sv_1"] }], links: [] },
			});
			const created = courses.createCourseSession(c.id, "learn", "sk_sv_1");
			assert.ok(created.ok);
			const link = chatStore.getChat(created.value.id)?.course;
			assert.ok(link?.vocabulary?.includes(eigId));
			const turn = courses.courseForTurn(created.value.id);
			assert.ok(turn);
			assert.match(turn.section, /eigenvalue/);
			assert.ok(turn.vocabulary);
			assert.ok(turn.vocabulary.items.some((i) => i.key === eigId));
		} finally {
			cov.setCoverageGlossarySource(undefined);
		}
	});
});

describe("Course UI polish", () => {
	it("CourseSkillSheet avoids '~about' duplication and renders KaTeX in Last lesson summary", () => {
		const skill = {
			id: "sk_polish_1",
			name: "Integration by parts",
			statement: "Apply $\\int u\\,dv = uv - \\int v\\,du$.",
			requires: [],
			restsOn: [],
			missing: [],
			learned: true,
			known: false,
			understanding: 0.9,
			stability: 1.5,
			lastReview: new Date().toISOString(),
			reviewAt: new Date(Date.now() - 3600_000).toISOString(),
			needsReview: true,
			weight: 3 as const,
			weightBy: "model" as const,
			weightReason: "Tested on 3 of 3 past exams.",
			priority: 3 as const,
			propositions: [],
			lessonNote: { chatId: "chat_test_1", at: "2026-12-10T00:00:00.000Z", summary: "Handled $\\int x e^x\\,dx$ cleanly." },
		};
		const html = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CourseSkillSheet
					skill={skill}
					allSkills={new Map([[skill.id, skill]])}
					learnedSet={new Set([skill.id])}
					isContextCheck={false}
					now={Date.now()}
					busy={false}
					onClose={() => {}}
					onSelectSkill={() => {}}
					onStart={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		assert.doesNotMatch(html, /~about/);
		assert.match(html, /Lasts about/);
		assert.match(html, /katex/);
		assert.doesNotMatch(html, /\$\\int x e\^x/);
	});

	it("the Notes and materials tab has Lecture notes above Curriculum sources, and avoids duplicate Not examined pills", () => {
		const notExaminedSkill = {
			id: "sk_ne_1",
			name: "Optional topic",
			statement: "Extra context.",
			requires: [],
			restsOn: [],
			missing: [],
			learned: false,
			known: false,
			understanding: 0,
			stability: null,
			lastReview: null,
			reviewAt: null,
			needsReview: false,
			weight: 0 as const,
			weightBy: "model" as const,
			priority: 0 as const,
			propositions: [],
		};
		const data = {
			course: { id: "course_polish", title: "Math", createdAt: "t", updatedAt: "t", status: "active" as const, skills: [notExaminedSkill.id] },
			skills: [notExaminedSkill],
			review: [],
			reviewBatch: 0,
			nextUp: [],
			notExamined: [notExaminedSkill.id],
			order: { path: { pinned: [], updatedAt: "2026-01-01T00:00:00.000Z" }, mode: "path" as const },
			contextCheck: [],
			learning: [],
			locked: [],
			known: [],
			progress: 0,
			plan: { skillsLeft: 0, reviewDue: 0, reviewBatch: 0, lessons: [] },
			sessions: [],
			reused: {},
			drafting: false,
		};
		const materialsHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CourseBody
					data={data}
					busy={false}
					error={null}
					materialCount={6}
					activeTab="materials"
					onStart={() => {}}
					onDraft={() => {}}
					onApprove={() => {}}
					onCancelRedraft={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const notesIdx = materialsHtml.indexOf("Lecture notes");
		const sourcesIdx = materialsHtml.indexOf("Curriculum sources");
		assert.ok(notesIdx > -1 && sourcesIdx > -1 && notesIdx < sourcesIdx, "Lecture notes should appear before Curriculum sources");

		const skillsHtml = renderToStaticMarkup(
			<InteractionLayersProvider>
				<CourseBody
					data={data}
					busy={false}
					error={null}
					materialCount={6}
					view="list"
					onStart={() => {}}
					onDraft={() => {}}
					onApprove={() => {}}
					onCancelRedraft={() => {}}
				/>
			</InteractionLayersProvider>,
		);
		const cardMatch = skillsHtml.match(/data-testid="skill-sk_ne_1"[\s\S]*?<\/div><\/div><\/div>/);
		const card = cardMatch ? cardMatch[0] : "";
		const neCount = (card.match(/Not examined/g) ?? []).length;
		assert.equal(neCount, 1, `Expected 1 'Not examined' pill on skill card, got ${neCount}`);
	});
});
