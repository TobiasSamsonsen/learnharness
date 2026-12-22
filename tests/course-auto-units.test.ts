/**
 * The app sorts a course into units by itself, once, the first time the course is opened (owner, 2026-12-22). Runs against
 * the scripted fake model in a throwaway data folder; the environment is set before anything that reads it is imported.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "lh-auto-units-"));
Object.assign(process.env, { LH_DATA_DIR: DIR, LH_AUTH_FILE: path.join(DIR, "auth.json"), LH_FAKE_MODEL: "1", LH_SYNC: "0", OPENROUTER_API_KEY: "fake-dev-not-a-key" });

const { wantsUnits } = await import("../src/core/index.ts");
const server = await import("../src/server/courses.ts");

const AT = "2026-12-01T00:00:00.000Z";
const IDS = Array.from({ length: 10 }, (_, i) => `sk_unit${i}`);
const writeCourse = (id: string, over: Record<string, unknown> = {}) =>
	fs.writeFileSync(path.join(DIR, "courses", `${id}.json`), JSON.stringify({ id, title: id, createdAt: AT, updatedAt: AT, status: "active", skills: IDS, version: 1, ...over }));
const stored = (id: string) => (JSON.parse(fs.readFileSync(path.join(DIR, "courses", `${id}.json`), "utf8")) as { learningPath?: { tracks?: Array<{ skillIds: string[] }>; autoPlannedAt?: string } }).learningPath;
const settled = async () => {
	for (let i = 0; i < 200 && server.coursePathPlanCount() > 0; i++) await new Promise((r) => setTimeout(r, 25));
	assert.equal(server.coursePathPlanCount(), 0, "the pass ended");
};

before(() => {
	for (const d of ["courses", "graph", "chats"]) fs.mkdirSync(path.join(DIR, d), { recursive: true });
	fs.writeFileSync(path.join(DIR, "graph", "skills.jsonl"), IDS.map((id) => JSON.stringify({ id, name: id, statement: id, requires: [], restsOn: [], createdAt: AT })).join("\n") + "\n");
	const model = { model: { provider: "openrouter", id: "fake-dev" } };
	fs.writeFileSync(path.join(DIR, "settings.json"), JSON.stringify({ models: { strong: model, cheap: model, vision: model } }));
});
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

describe("wantsUnits", () => {
	const base = { status: "active" as const, skills: ["a"] };
	const learningPath = { pinned: [], updatedAt: AT };
	it("is for an active course that was never sorted", () => {
		assert.equal(wantsUnits(base), true);
		assert.equal(wantsUnits({ ...base, learningPath: { ...learningPath, pinned: ["a"] } }), true, "pins alone are not units");
		assert.equal(wantsUnits({ ...base, learningPath: { ...learningPath, tracks: [{ label: "One", skillIds: ["a"] }] } }), false);
		assert.equal(wantsUnits({ ...base, learningPath: { ...learningPath, error: "no answer" } }), false, "a failure is not repeated unasked");
		assert.equal(wantsUnits({ ...base, learningPath: { ...learningPath, autoPlannedAt: AT } }), false, "nor what the learner undid");
	});
	it("leaves archived, empty and unfinished courses alone", () => {
		assert.equal(wantsUnits({ ...base, archived: true }), false);
		assert.equal(wantsUnits({ ...base, skills: [] }), false);
		assert.equal(wantsUnits({ ...base, status: "drafting" }), false);
	});
});

describe("opening a course", () => {
	it("sorts it once: every skill gets a unit, and undoing it does not bring it back", async () => {
		writeCourse("course_auto");
		assert.equal(server.ensureCourseUnits("course_auto"), true);
		assert.equal(server.ensureCourseUnits("course_auto"), false, "not twice at the same time");
		await settled();
		const path = stored("course_auto");
		assert.deepEqual(path?.tracks?.flatMap((t) => t.skillIds).sort(), [...IDS].sort());
		assert.ok(path?.autoPlannedAt);
		assert.equal(server.ensureCourseUnits("course_auto"), false);
		assert.ok(server.setCourseLearningPath("course_auto", { tracks: null }).ok);
		assert.equal(server.ensureCourseUnits("course_auto"), false, "the learner undid it");
	});

	it("does nothing for an unknown course", () => assert.equal(server.ensureCourseUnits("course_none"), false));
});
