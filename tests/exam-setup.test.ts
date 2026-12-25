/** How an exam is taken and graded (core/exam-setup.ts), its file, and the switch for the second model's look at a solution. */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-exam-setup-"));
process.env.LH_DATA_DIR = TMP_DATA;
process.env.LH_FAKE_MODEL = "1"; // the second model below is the scripted one
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const { DEFAULT_EXAM_SETUP, GRADE_SCALES, gradeName, sanitizeExamSetup, scaleOf, scaleProblem, STANDARD_SCALES } = await import("../src/core/exam-setup.ts");
const { saveExamSetup } = await import("../src/server/exam-papers.ts");
const { readExamSetup } = await import("../src/store/papers.ts");
const { syncScope } = await import("../src/core/sync-plan.ts");
const { mergeFile } = await import("../src/core/sync-merge.ts");
const { sanitizeUserSettings } = await import("../src/core/settings.ts");
const { parseGeneralSettingsBody } = await import("../src/server/settings-body.ts");
const { settingsStore } = await import("../src/store/settings.ts");
const { solutionVerifierImpl } = await import("../src/server/solution-check.ts");

describe("grades", () => {
	it("names a percent on every scale", () => {
		const at = (scale: (typeof GRADE_SCALES)[number], ...percents: number[]) => percents.map((p) => gradeName({ ...DEFAULT_EXAM_SETUP, scale }, p));
		assert.deepEqual(at("percent", 90), [null]);
		assert.deepEqual(at("nb-letter", 89, 88, 65, 41, 40, 0), ["A", "B", "C", "E", "F", "F"]);
		assert.deepEqual(at("en-letter", 90, 89, 59), ["A", "B", "F"]);
		assert.deepEqual(at("pass", 41, 40), ["Pass", "Fail"]);
		assert.deepEqual(at("nb-number", 100, 30, 29), ["6", "2", "1"]);
		assert.deepEqual(at("de-number", 95, 50, 49), ["1.0", "4.0", "5.0"]);
		assert.deepEqual(at("gpa", 93, 60, 59), ["4.0", "1.0", "0.0"]);
		for (const s of Object.values(STANDARD_SCALES)) assert.equal(scaleProblem(s), null);
	});
	it("keeps the learner's limits, and only scales that make sense", () => {
		const steps = STANDARD_SCALES["nb-letter"].steps.map((s) => ({ ...s, from: s.from - 1 }));
		const own = { steps: [{ name: "Top", from: 70 }, { name: "Ok", from: 50 }], below: "No" };
		const kept = saveExamSetup({ scale: "own", pause: true, clock: "yes", scales: { "nb-letter": { steps, below: "Z" }, own, pass: { steps: [{ name: "Pass", from: 900 }], below: "Fail" }, "en-letter": { steps: [{ name: "A", from: 1 }], below: "F" }, made: own } });
		assert.deepEqual(kept, readExamSetup());
		assert.deepEqual(Object.keys(kept.scales!).sort(), ["nb-letter", "own"]);
		assert.equal(kept.scales!["nb-letter"]!.below, "F", "only one's own scale has names of its own");
		assert.deepEqual([kept.clock, kept.pause, gradeName(kept, 69), gradeName(kept, 10)], [true, true, "Ok", "No"]);
		assert.equal(scaleOf(kept, "pass")!.steps[0]!.from, 41);
		assert.match(scaleProblem({ steps: [{ name: "A", from: 50 }, { name: "B", from: 60 }], below: "F" })!, /lower percent/);
		assert.deepEqual(sanitizeExamSetup("junk"), DEFAULT_EXAM_SETUP);
	});
	it("travels between devices", () => {
		assert.equal(syncScope("exam-setup.json"), "include");
		const base = JSON.stringify(DEFAULT_EXAM_SETUP);
		const merged = JSON.parse(mergeFile({ path: "exam-setup.json", base, local: JSON.stringify({ ...DEFAULT_EXAM_SETUP, pause: true }), remote: JSON.stringify({ ...DEFAULT_EXAM_SETUP, scale: "gpa" }), prefer: "local" }).content!);
		assert.deepEqual([merged.pause, merged.scale], [true, "gpa"]);
	});
});

describe("the second model's look at a solution", () => {
	it("runs unless it is switched off", async () => {
		assert.equal(sanitizeUserSettings({ version: 1, general: { secondModelCheck: false } })?.general?.secondModelCheck, false);
		assert.deepEqual(parseGeneralSettingsBody({ secondModelCheck: false }), { ok: true, settings: { secondModelCheck: false } }, "the settings dialog can switch it off");
		assert.equal(parseGeneralSettingsBody({ secondModelCheck: "no" }).ok, false);
		const model = { provider: "openrouter", id: "fake-dev" };
		const found = async (callId: string, general: object) => {
			settingsStore.writeSettings({ version: 1, general, models: { strong: { model }, cheap: { model }, vision: { model } } } as never);
			solutionVerifierImpl.watch({ chatId: "chat_x", callId, statement: "Solve $x+1=3$.", modelSolution: "$x=2$" });
			return solutionVerifierImpl.found("chat_x", callId, 5000);
		};
		assert.equal((await found("call_on", {}))?.by, "model");
		assert.equal(await found("call_off", { secondModelCheck: false }), null);
	});
});
