/**
 * The course page's skill list in a real client mount (linkedom + react-dom): the grouped list (Due, Next up, Learning,
 * Known, and one closed Locked group), the band bar and the due strip narrowing it to one weakest-first list, the Map
 * button, and the row buttons inside a skill's opened detail. The rules themselves are pure in
 * src/core/skill-visual.ts (tests/skill-visual.test.ts); this pins the wiring.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { InteractionLayersProvider } from "../components/interaction-layers";
import { parseHTML } from "linkedom";
import { CourseBody, dueShort, type CoursePayload } from "../components/course-page.tsx";
import { CourseTabs, tabAfterKey, useSkillsView, type CourseTab } from "../components/course/course-tabs.tsx";

const dom = parseHTML("<html><body></body></html>");
const store = new Map<string, string>();
const storage = {
	getItem: (key: string) => store.get(key) ?? null,
	setItem: (key: string, value: string) => {
		store.set(key, String(value));
	},
	removeItem: (key: string) => {
		store.delete(key);
	},
	clear: () => store.clear(),
	key: (index: number) => [...store.keys()][index] ?? null,
	get length() {
		return store.size;
	},
};
Object.assign(dom.window, { localStorage: storage });
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement,
	CustomEvent: dom.window.CustomEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
	localStorage: storage,
	// next/link's idle-callback shim reads `self` (the browser global) at mount.
	self: globalThis,
});

const originalFetch = globalThis.fetch;
let root: Root | undefined;
let host: HTMLDivElement | undefined;

const FUTURE = "2099-01-01T00:00:00Z";
const PAST = "2001-01-01T00:00:00Z";

const skillView = (id: string, over: Partial<CoursePayload["skills"][number]> = {}) => ({
	id,
	name: id.toUpperCase(),
	statement: `Do ${id}`,
	requires: [] as string[],
	understanding: 0,
	learned: false,
	known: false,
	needsReview: true,
	reviewAt: null,
	stability: null,
	lastReview: null,
	missing: [] as string[],
	weight: 1,
	priority: 1,
	propositions: [],
	...over,
});

// Four skills covering every band and state. A is locked: it names B as a
// prerequisite (the server's `missing` only lists prerequisites with no state
// at all, which a four-skill course with B, C, D learned cannot produce, so the
// fixture sets it directly).
const data: CoursePayload = {
	course: { id: "course_a", title: "Calc", createdAt: "t", updatedAt: "t", status: "active", skills: ["a", "b", "c", "d"] },
	skills: [
		skillView("a", { requires: ["b"], missing: ["b"], needsReview: false }),
		skillView("b", { understanding: 2, learned: true, needsReview: true, reviewAt: PAST }),
		skillView("c", { understanding: 4.5, learned: true, needsReview: false, reviewAt: FUTURE }),
		skillView("d", { understanding: 8, learned: true, known: true, needsReview: false, reviewAt: FUTURE }),
	],
	review: ["b"],
	reviewBatch: 1,
	notExamined: [],
	plan: { skillsLeft: 0, reviewDue: 0, reviewBatch: 0, lessons: [] },
	nextUp: [],
	order: { path: { pinned: [], updatedAt: "2026-01-01T00:00:00.000Z" }, mode: "path" },
	learning: ["b", "c"],
	locked: ["a"],
	known: ["d"],
	contextCheck: [],
	sessions: [{ id: "chat_1", title: "Learn: B", mode: "learn", updatedAt: "t" }],
	reused: {},
	drafting: false,
};

let shown = 0;
/** The tabs and the body as the page puts them together. */
function Page() {
	const [tab, setTab] = React.useState<CourseTab>("path");
	const [view, setView] = useSkillsView();
	return (
		<InteractionLayersProvider>
			<CourseTabs tab={tab} missed={2} onTab={setTab} />
			<CourseBody
				data={data}
				busy={false}
				error={null}
				onDraft={() => {}}
				onApprove={() => {}}
				onStart={() => {}}
				materialCount={1}
				activeTab={tab}
				onTabChange={setTab}
				onTabShown={() => { shown++; }}
				view={view}
				onView={setView}
			/>
		</InteractionLayersProvider>
	);
}

async function mount(): Promise<void> {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => {
		root!.render(<Page />);
	});
}

const byTestId = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const has = (id: string): boolean => byTestId(id) !== null;

async function click(id: string): Promise<void> {
	const el = byTestId(id);
	assert.ok(el, `expected a [data-testid="${id}"] element to click`);
	await act(async () => {
		el.click();
	});
}

/** The skill letters listed inside a section, in DOM order (skill-<id> rows only). */
function listed(scope: string): string[] {
	const section = byTestId(scope);
	assert.ok(section, `expected [data-testid="${scope}"] to be on the page`);
	return [...section.querySelectorAll("[data-testid]")]
		.map((el) => el.getAttribute("data-testid") ?? "")
		.filter((id) => /^skill-[a-d]$/.test(id))
		.map((id) => id.slice("skill-".length));
}

/** The skill letters listed anywhere on the page (for the Sections view). */
function listedAnywhere(): string[] {
	return [...document.querySelectorAll("[data-testid]")]
		.map((el) => el.getAttribute("data-testid") ?? "")
		.filter((id) => /^skill-[a-d]$/.test(id))
		.map((id) => id.slice("skill-".length));
}

/** Open a skill row's detail (the row is one tap target; its buttons live in the detail). */
async function expand(skillId: string): Promise<void> {
	const row = byTestId(`skill-${skillId}`);
	assert.ok(row, `expected the row skill-${skillId}`);
	const toggle = row.querySelector("button[aria-expanded]") as HTMLElement | null;
	assert.ok(toggle, `expected skill-${skillId} to have its row button`);
	await act(async () => {
		toggle.click();
	});
}

beforeEach(() => {
	store.clear();
	globalThis.fetch = () => new Promise<Response>(() => {});
});

afterEach(async () => {
	await act(async () => root?.unmount());
	host?.remove();
	root = undefined;
	host = undefined;
	globalThis.fetch = originalFetch;
	store.clear();
});

test("the Progress tab has the progress and reviews due cards and jumps into the list when a band or timeline bucket is clicked", async () => {
	await mount();
	await click("course-tab-progress");
	assert.ok(has("course-overview"), "overview box is present");
	assert.ok(has("course-due"), "reviews due box is present");
	assert.equal(has("course-skills-tab"), false, "skills tab not mounted yet");

	await click("strip-known");
	assert.ok(has("course-skills-tab"), "clicking a band shows the list");
	assert.deepEqual(listed("course-skills-list"), ["d"], "only the known skill matches");
	assert.ok(has("clear-band"), "clear chip shown");

	await click("clear-band");
	assert.deepEqual(listed("course-skills-list").sort(), ["a", "b", "c", "d"]);

	await click("course-tab-progress");
	await click("timeline-now");
	assert.ok(has("course-skills-tab"));
	assert.deepEqual(listed("course-skills-list"), ["b"], "only B is due now");
	assert.ok(has("clear-bucket"));
	await click("clear-bucket");
	assert.deepEqual(listed("course-skills-list").sort(), ["a", "b", "c", "d"]);
});

test("the tabs: one is chosen, the keys move the choice, and a new tab is told to the page once", async () => {
	await mount();
	const chosen = () => [...document.querySelectorAll('[role="tab"]')].filter((t) => t.getAttribute("aria-selected") === "true").map((t) => [t.getAttribute("data-testid"), t.getAttribute("tabindex")]);
	assert.deepEqual(chosen(), [["course-tab-path", "0"]]);
	assert.equal(document.querySelectorAll('[role="tab"][tabindex="-1"]').length, 4, "one stop for the Tab key");
	assert.ok(has("course-missed-dot"));
	assert.match(byTestId("course-tab-progress")!.textContent ?? "", /2 missed problems/);
	const before = shown;
	await act(async () => { byTestId("course-tab-path")!.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: "ArrowRight" })); });
	assert.deepEqual(chosen(), [["course-tab-progress", "0"]]);
	assert.ok(has("course-progress-tab"));
	assert.equal(shown, before + 1);
	assert.deepEqual([tabAfterKey("materials", "ArrowRight"), tabAfterKey("path", "ArrowLeft"), tabAfterKey("cards", "Home"), tabAfterKey("cards", "End"), tabAfterKey("cards", "a")], ["path", "materials", "path", "materials", null]);
});

test("a look at the list from Progress is not remembered; choosing the list is", async () => {
	await mount();
	await click("course-tab-progress");
	await click("strip-known");
	assert.ok(has("course-skills-list"));
	assert.equal(store.get("lh:course-view"), undefined);
	await click("skills-view-map");
	assert.equal(store.get("lh:course-view"), "map");
});

test("Skills tab quick filters, search, and List | Map switch work cleanly", async () => {
	await mount();
	await click("skills-view-list");
	assert.ok(has("course-skills-list"));
	assert.equal(has("course-map"), false, "map hidden until toggled");

	await click("skill-filter-locked");
	assert.deepEqual(listed("course-skills-list"), ["a"]);

	await click("skill-filter-known");
	assert.deepEqual(listed("course-skills-list"), ["d"]);

	await click("skill-filter-all");
	assert.deepEqual(listed("course-skills-list").sort(), ["a", "b", "c", "d"]);

	await click("skills-view-map");
	assert.ok(has("course-map") && has("skill-map"), "map appears");
	await click("skills-view-list");
	assert.equal(has("course-map"), false, "map hides again");
});

test("clicking a skill card opens the shared Skill Detail Sheet with metrics, prerequisites, plain-English priority, and lesson length override", async () => {
	await mount();
	await click("skills-view-list");

	await act(async () => {
		byTestId("skill-b")!.click();
	});
	const sheet = byTestId("course-skill-sheet");
	assert.ok(sheet, "detail sheet opens");
	assert.match(byTestId("skill-figures-b")?.textContent ?? "", /2\/10[\s\S]*understanding[\s\S]*recall[\s\S]*now[\s\S]*next review/);
	assert.ok(byTestId("weight-editor-b"), "plain-English priority editor");
	assert.ok(byTestId("sheet-lesson-length-b"), "optional lesson length selector");

	// Switch sheet directly to prerequisite check on A
	await click("skill-sheet-close");
	assert.equal(byTestId("course-skill-sheet"), null, "sheet closes");

	await act(async () => {
		byTestId("skill-a")!.click();
	});
	const needs = byTestId("skill-needs-a");
	assert.ok(needs, "locked skill shows prerequisites");
	const chip = needs.querySelector("[data-testid='prereq-chip']")!;
	assert.equal(chip.getAttribute("data-learned"), "true");
	assert.equal(byTestId("skill-figures-a"), null, "unlearned skill has no figures");
});

test("the due figure reads now, tomorrow, days, or a dash", () => {
	const at = Date.parse("2026-11-14T12:00:00Z");
	assert.equal(dueShort({ learned: false, reviewAt: null }, at), "—");
	assert.equal(dueShort({ learned: true, reviewAt: "2026-11-14T10:00:00Z" }, at), "now");
	assert.equal(dueShort({ learned: true, reviewAt: "2026-11-15T10:00:00Z" }, at), "tomorrow");
	assert.equal(dueShort({ learned: true, reviewAt: "2026-11-17T12:00:00Z" }, at), "in 3 days");
});

test("direct 1-click actions on skill rows and inside the detail sheet", async () => {
	const extra: CoursePayload = {
		course: { id: "course_b", title: "Extra", createdAt: "t", updatedAt: "t", status: "active", skills: ["e", "f", "g", "h"] },
		skills: [
			skillView("e"),
			skillView("f", { understanding: 8, learned: true, known: true, needsReview: false, reviewAt: FUTURE }),
			skillView("g", { understanding: 3, learned: true, needsReview: true, reviewAt: PAST }),
			skillView("h", { understanding: 9, learned: true, known: true, needsReview: false, reviewAt: FUTURE }),
		],
		review: [],
		reviewBatch: 0,
		notExamined: [],
		plan: { skillsLeft: 0, reviewDue: 0, reviewBatch: 0, lessons: [] },
		nextUp: ["e"],
		order: { path: { pinned: [], updatedAt: "2026-01-01T00:00:00.000Z" }, mode: "path" },
		learning: ["f", "g"],
		locked: [],
		known: ["f", "h"],
		contextCheck: ["f"],
		sessions: [{ id: "chat_2", title: "Learn: G", mode: "learn", updatedAt: "t" }],
		reused: {},
		drafting: false,
	};
	const calls: Array<[string, string | undefined]> = [];
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => {
		root!.render(
			<InteractionLayersProvider>
				<CourseBody
					data={extra}
					busy={false}
					error={null}
					onDraft={() => {}}
					onApprove={() => {}}
					onStart={(mode, skillId) => {
						calls.push([mode, skillId]);
					}}
					materialCount={1}
					view="list"
				/>
			</InteractionLayersProvider>,
		);
	});

	await click("learn-e");
	await click("practice-g");
	await click("check-f");
	await click("practice-h");
	assert.deepEqual(calls, [["learn", "e"], ["practice", "g"], ["check", "f"], ["practice", "h"]]);

	// Inside the detail sheet for E, both Learn and Practice are offered
	await act(async () => {
		byTestId("skill-e")!.click();
	});
	assert.ok(has("sheet-learn-e") && has("sheet-practice-e"));
	await click("sheet-practice-e");
	assert.deepEqual(calls.at(-1), ["practice", "e"]);
});

/** Tap a skill card itself in the Skills tab. */
async function tapRow(skillId: string): Promise<void> {
	const row = byTestId(`skill-${skillId}`);
	assert.ok(row, `expected the row skill-${skillId}`);
	await act(async () => {
		row.click();
	});
}

test("Select to practice: a tap ticks instead of opening the sheet, skills with unlearned prerequisites can be ticked, Practice starts one session", async () => {
	const sets: string[][] = [];
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () => {
		root!.render(
			<InteractionLayersProvider>
				<CourseBody
					data={data}
					busy={false}
					error={null}
					onDraft={() => {}}
					onApprove={() => {}}
					onStart={() => {}}
					onPracticeSet={(ids) => {
						sets.push(ids);
					}}
					materialCount={1}
					view="list"
				/>
			</InteractionLayersProvider>,
		);
	});
	assert.equal(has("choose-bar"), false, "the mode is off until asked for");
	await click("choose-toggle");
	assert.ok(has("choose-bar"));
	assert.equal(byTestId("choose-count")?.textContent, "Tap skills to practice");
	assert.equal(byTestId("choose-start")?.hasAttribute("disabled"), true, "nothing ticked yet");

	await tapRow("d");
	await tapRow("c");
	assert.equal(byTestId("course-skill-sheet"), null, "a tap ticks instead of opening the sheet");
	assert.equal(byTestId("choose-count")?.textContent, "2 skills chosen");
	assert.ok(byTestId("choose-box-d"));

	await tapRow("a"); // builds on unlearned prerequisites: still selectable (no hard locks, 2026-12-21)
	assert.equal(byTestId("choose-count")?.textContent, "3 skills chosen", "a skill with unlearned prerequisites can be ticked");
	await tapRow("a");

	await tapRow("c");
	assert.equal(byTestId("choose-count")?.textContent, "1 skill chosen");
	await tapRow("c");
	await click("choose-start");
	assert.deepEqual(sets.map((s) => [...s].sort()), [["c", "d"]]);
});

test("the path opens a skill's sheet, and the chosen view is remembered on this device", async () => {
	await mount();
	assert.ok(has("course-path-view") && !has("course-skills-list"));
	assert.equal(byTestId("path-node-b")?.getAttribute("data-state"), "due");
	assert.equal(byTestId("path-node-d")?.getAttribute("data-state"), "known");
	await click("path-node-b");
	assert.ok(has("course-skill-sheet"));
	await click("skill-sheet-close");
	await click("skills-view-list");
	assert.equal(store.get("lh:course-view"), "list");
});
