import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import type { ImageContent } from "@earendil-works/pi-ai";
import { ANSWER_MAX_CHARS, ANSWER_MAX_PHOTOS, attemptMessages, clampPoints, isAnswered, isMiss, looksLikePaper, countsTask, isBetween, minutesFor, noTimeLeft, paperMinutes, posedTaskMessages, ranOut, reviewPrompt, scoreOf, solutionFor, takenTasks, timeLeft, unpaused, type ExamPaper, type PaperAttempt, type PaperList, type PaperView, type PaperTask, type TaskAnswer, type TaskResult } from "../core/exam-paper.ts";
import { canBeModel, examShape, fitPoints, nextExamTitle, repeats, topicShares, type KnownTask } from "../core/exam-make.ts";
import { sanitizeExamRules, sanitizeExamSetup, type ExamSetup } from "../core/exam-setup.ts";
import type { ChatCourseLink } from "../core/contracts.ts";
import { newCourseContextMessage } from "../core/course-session.ts";
import { emit } from "../core/events.ts";
import { lessonMinutesIn } from "../core/lesson-length.ts";
import type { LessonMaterial } from "../core/materials.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { resolveConversationSpec, resolveRoleSpec } from "../core/settings-resolution.ts";
import { parseSketchPayload, sketchRefOf } from "../core/sketch.ts";
import { piEngineForSpec, type PiEngine, type ResolvedModelSpec } from "../agent/models.ts";
import { renderOpenPdfPage } from "../agent/subagents/headless.ts";
import { gradeTask, labelKey, readSolutions, solveTask, splitPaper, type PaperContent, type TaskGrade } from "../agent/subagents/paper.ts";
import { rewriteTask, writeExam } from "../agent/subagents/exam-writer.ts";
import { checkSolution } from "../agent/subagents/solution-checker.ts";
import { convertPdf, openPdfBytes } from "../agent/subagents/pdf-ops.ts";
import { imageMimeType } from "../core/materials.ts";
import { mergeSkillLines } from "../core/skills.ts";
import { paperStore, readExamSetup, writeExamSetup } from "../store/papers.ts";
import { newestFirst } from "./papers.ts";
import { courseLanguageOf, courseSessionSkills } from "./courses.ts";
import { ensureSketchPngs, normalizePhotoSketch, persistInputSketch, sketchImagesFor } from "./sketches.ts";
import { stampNewSession } from "./chats.ts";
import { effectiveSettings, stores } from "./stores.ts";

/**
 * Old exams and exercise sheets of a course (docs/student-tools.md 1): reading a source into tasks, an attempt at them, its
 * grading, and one exact task as a practice problem. The learner's work is saved as they go; grading runs in the background,
 * task by task, and a task that could not be graded keeps the attempt open for another try.
 */

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false, status, error }) as const;

const MAX_PAGES = 40;
const CALL_MS = 5 * 60_000;
/** A whole exam with its solutions is a long answer. */
const WRITE_MS = 20 * 60_000;
/** How often one task of a made-up exam is written again before it is left out. */
const REWRITES = 2;
const AT_ONCE = 3;
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
const now = () => new Date().toISOString();

// ─── what is running in this process ────────────────────────────────────────

const RUNS_KEY = Symbol.for("lh.paperRuns");
function runs(): Set<string> {
	const g = globalThis as Record<symbol, Set<string> | undefined>;
	return (g[RUNS_KEY] ??= new Set());
}
/** How many papers are being read or graded (the idle check reads this). */
export const paperRunCount = (): number => runs().size;

function inBackground(id: string, work: () => Promise<void>): void {
	runs().add(id);
	void work().catch((err) => console.error(`[papers] ${id}:`, err)).finally(() => { runs().delete(id); emit("courses-changed", {}); });
}

const messageOf = (err: unknown): string => {
	const text = err instanceof Error ? err.message : String(err);
	return /abort|timed? ?out/i.test(text) ? "The model took too long" : text.slice(0, 300);
};

async function eachOf<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
	const queue = [...items];
	await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => { for (let next = queue.shift(); next !== undefined; next = queue.shift()) await work(next); }));
}

// ─── models ─────────────────────────────────────────────────────────────────

/** Test seam: the model jobs. */
export const paperAgents: { split: typeof splitPaper; solutions: typeof readSolutions; solve: typeof solveTask; grade: typeof gradeTask; write: typeof writeExam; rewrite: typeof rewriteTask; check: typeof checkSolution } = { split: splitPaper, solutions: readSolutions, solve: solveTask, grade: gradeTask, write: writeExam, rewrite: rewriteTask, check: checkSolution };
export const paperEngineOverride: { current?: PiEngine } = {};

/** The tutor's own model, since points depend on it; the one that reads sources when pictures are needed and it takes none. */
function engine(pictures: boolean, reader = false): PiEngine | undefined {
	if (paperEngineOverride.current) return paperEngineOverride.current;
	const strong = resolveConversationSpec(undefined, effectiveSettings().models.strong) as ResolvedModelSpec | null;
	const vision = resolveRoleSpec("pdfReader", stores.settingsStore.readSettings()) as ResolvedModelSpec | undefined;
	const order = (reader ? [vision, strong] : [strong, vision]).filter((s): s is ResolvedModelSpec => Boolean(s));
	const engines = order.flatMap((spec) => { try { return [piEngineForSpec(spec)]; } catch { return []; } });
	return engines.find((e) => !pictures || e.model.input.includes("image"));
}
/** The model that tests a made-up exam's solutions: the one that checks practice problems. */
function checkerEngine(): PiEngine | undefined {
	if (paperEngineOverride.current) return paperEngineOverride.current;
	const spec = resolveRoleSpec("checker", stores.settingsStore.readSettings()) as ResolvedModelSpec | undefined;
	try { if (spec) return piEngineForSpec(spec); } catch { /* the tutor's own does it */ }
	return engine(false);
}
const NO_MODEL = "No model is set up that can read pictures (Settings, Models and agent)";
const need = (e: PiEngine | undefined): PiEngine => { if (!e) throw new Error(NO_MODEL); return e; };

// ─── reading a paper ────────────────────────────────────────────────────────

const materialOf = (courseId: string, id: string | undefined): LessonMaterial | undefined => stores.materialStore.list(courseId).find((m) => m.id === id);

/** A source as the model sees it: every page's text and picture. */
async function contentOf(courseId: string, material: LessonMaterial, signal: AbortSignal): Promise<PaperContent> {
	const file = stores.materialStore.filePath(courseId, material);
	if (!fs.existsSync(/* turbopackIgnore: true */ file)) throw new Error(`${material.name} is on the device it was added on`);
	const bytes = fs.readFileSync(/* turbopackIgnore: true */ file);
	if (material.kind === "image") return [{ type: "image", data: bytes.toString("base64"), mimeType: imageMimeType(material.file) }];
	if (material.kind !== "pdf") return [{ type: "text", text: bytes.toString("utf8").slice(0, 200_000) }];
	const converted = await convertPdf(new Uint8Array(bytes), MAX_PAGES, { signal });
	if (converted.kind === "too-long") throw new Error(`${material.name} has ${converted.pageCount} pages. A paper can have ${MAX_PAGES}`);
	if (converted.kind === "unreadable") throw new Error(`${material.name} could not be opened`);
	const { doc, task } = await openPdfBytes(new Uint8Array(bytes), signal);
	try {
		const out: PaperContent = [];
		for (const [i, page] of converted.pages.entries()) {
			const png = await renderOpenPdfPage(await doc.getPage(i + 1), { dpi: 150, fitLongSide: 1500 }, signal);
			out.push({ type: "text", text: `--- Page ${i + 1} ---\n${page.kind === "text" ? page.markdown : "(no text layer)"}` }, { type: "image", data: png.toString("base64"), mimeType: "image/png" });
		}
		return out;
	} finally {
		await task.destroy().catch(() => {});
	}
}

/** The page a task's figure is on. */
async function figureOf(paper: ExamPaper, task: PaperTask, signal: AbortSignal): Promise<ImageContent | undefined> {
	const material = task.figure ? materialOf(paper.courseId, paper.materialId) : undefined;
	if (!material) return undefined;
	try {
		const file = stores.materialStore.filePath(paper.courseId, material);
		const bytes = fs.readFileSync(/* turbopackIgnore: true */ file);
		if (material.kind === "image") return { type: "image", data: bytes.toString("base64"), mimeType: imageMimeType(material.file) };
		if (material.kind !== "pdf") return undefined;
		const { doc, task: opened } = await openPdfBytes(new Uint8Array(bytes), signal);
		try {
			const png = await renderOpenPdfPage(await doc.getPage(task.pages[0] ?? 1), { dpi: 150, fitLongSide: 1500 }, signal);
			return { type: "image", data: png.toString("base64"), mimeType: "image/png" };
		} finally {
			await opened.destroy().catch(() => {});
		}
	} catch {
		return undefined; // the original is on another device: the text has to do
	}
}

const courseSkills = (courseId: string): Array<{ id: string; name: string }> => {
	const names = new Map(mergeSkillLines(stores.skillStore.readSkillLines()).map((s) => [s.id, s.name]));
	return (stores.courseStore.getCourse(courseId)?.skills ?? []).flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []));
};

async function readPaper(paper: ExamPaper): Promise<void> {
	try {
		const signal = () => AbortSignal.timeout(CALL_MS);
		const material = materialOf(paper.courseId, paper.materialId);
		if (!material) throw new Error("The source is gone");
		const skills = courseSkills(paper.courseId);
		const known = new Set(skills.map((s) => s.id));
		const limit = signal();
		const pages = await contentOf(paper.courseId, material, limit);
		const pictures = pages.some((p) => p.type === "image");
		const split = await paperAgents.split({ name: material.name, pages, skills }, { engine: need(engine(pictures, true)), signal: limit });
		const pointed = split.tasks.some((t) => (t.points ?? 0) > 0);
		const labels = new Set<string>();
		const tasks: PaperTask[] = split.tasks.map((t, i) => {
			let label = t.label.trim();
			while (labels.has(label)) label += "'";
			labels.add(label);
			return {
				id: `t${i + 1}`, label, points: pointed ? Math.max(0.5, Math.round((t.points ?? 1) * 10) / 10) : 10,
				pages: [...new Set(t.pages)].filter((p) => p >= 1 && (!material.pages || p <= material.pages)), text: t.text.trim(),
				...(t.figure ? { figure: true as const } : {}), skillIds: [...new Set(t.skills)].filter((s) => known.has(s)).slice(0, 3),
			};
		});
		const solution = paper.solutionId ? materialOf(paper.courseId, paper.solutionId) : undefined;
		if (solution) {
			const second = signal();
			const solutionPages = await contentOf(paper.courseId, solution, second);
			const official = await paperAgents.solutions({ pages: solutionPages, tasks }, { engine: need(engine(solutionPages.some((p) => p.type === "image"), true)), signal: second });
			for (const t of tasks) { const s = official.get(labelKey(t.label)); if (s) Object.assign(t, { solution: s, solutionBy: "official" }); }
		}
		if (!paperStore.paper(paper.courseId, paper.id)) return; // removed meanwhile
		const { error: _error, ...rest } = paper;
		paperStore.savePaper({ ...rest, title: split.title.trim().slice(0, 120), kind: split.kind, ...(split.minutes && split.minutes >= 10 && split.minutes <= 720 ? { minutes: Math.round(split.minutes) } : {}), ...(pointed ? {} : { evenPoints: true }), tasks, status: "ready", updatedAt: now() });
	} catch (err) {
		if (paperStore.paper(paper.courseId, paper.id)) paperStore.savePaper({ ...paper, status: "failed", error: messageOf(err), updatedAt: now() });
	}
}

/** Read one of the course's sources into tasks. */
export function addPaper(courseId: string, input: { materialId?: unknown; solutionId?: unknown }): Result<ExamPaper> {
	if (!stores.courseStore.getCourse(courseId)) return fail(404, "Unknown course");
	const material = typeof input.materialId === "string" ? materialOf(courseId, input.materialId) : undefined;
	if (!material) return fail(404, "Unknown source");
	const solution = typeof input.solutionId === "string" ? materialOf(courseId, input.solutionId) : undefined;
	if (input.solutionId !== undefined && input.solutionId !== null && !solution) return fail(404, "Unknown solution");
	if (solution?.id === material.id) return fail(400, "The paper and its solution are the same file");
	if (paperStore.papers(courseId).some((p) => p.materialId === material.id && p.status !== "failed")) return fail(409, "This paper is already here");
	const paper: ExamPaper = { id: newId("pap"), courseId, title: material.name.replace(/\.[a-z0-9]{1,5}$/i, ""), kind: "exam", materialId: material.id, ...(solution ? { solutionId: solution.id } : {}), tasks: [], status: "reading", addedAt: now(), updatedAt: now() };
	paperStore.savePaper(paper);
	inBackground(paper.id, () => readPaper(paper));
	emit("courses-changed", {});
	return { ok: true, value: paper };
}

// ─── making an exam ─────────────────────────────────────────────────────────

const twice = async <T>(work: () => Promise<T>): Promise<T> => { try { return await work(); } catch { return work(); } }; // a busy provider must not cost the whole exam

/** Write an exam after the old ones, and keep the tasks that are new and whose solutions hold. */
async function makePaper(paper: ExamPaper): Promise<void> {
	try {
		const all = paperStore.papers(paper.courseId);
		const from = new Set(paper.made?.from.map((f) => f.id));
		const old = all.filter((p) => from.has(p.id) && canBeModel(p)).sort(newestFirst);
		if (old.length === 0) throw new Error("The exams it is based on are gone");
		const known: KnownTask[] = all.filter((p) => p.id !== paper.id && p.kind === "exam").flatMap((p) => p.tasks.map((t) => ({ exam: p.title, label: t.label, text: t.text })));
		const used = known.filter((k) => all.some((p) => p.made && p.title === k.exam));
		const skills = courseSkills(paper.courseId);
		const ids = new Set(skills.map((s) => s.id));
		const shape = examShape(old);
		const written = await paperAgents.write({ exams: old, shape, topics: topicShares(old).filter((t) => ids.has(t.skill)), skills, used }, { engine: need(engine(false)), signal: AbortSignal.timeout(WRITE_MS) });
		const points = fitPoints(written.map((t) => t.points), shape);
		const drafts = written.map((t, i) => ({ id: `t${i + 1}`, label: t.label.trim(), points: points[i]!, pages: [], text: t.text.trim(), skillIds: [...new Set(t.skills)].filter((s) => ids.has(s)).slice(0, 3), solution: t.solution.trim(), solutionBy: "model" as const }));
		const group = (label: string) => /^\d+/.exec(label)?.[0];
		const sound = new Set<string>();
		const errors: unknown[] = [];
		await eachOf(drafts, async (task) => {
			try {
				for (let written = 0; ; written++) {
					const same = repeats(task.text, known);
					const check = same ? null : await twice(() => paperAgents.check({ statement: task.text, modelSolution: task.solution }, { engine: need(checkerEngine()), signal: AbortSignal.timeout(CALL_MS) }));
					if (check?.agrees) { sound.add(task.id); return; }
					if (written === REWRITES) return;
					const problem = same ? `It is almost the same as task ${same.label} of ${same.exam}. The exam needs a new problem.` : `Someone who solved it without seeing the solution came to something else, so the task or its solution is wrong. ${check?.note ?? ""}`;
					const siblings = drafts.filter((t) => t !== task && group(t.label) !== undefined && group(t.label) === group(task.label));
					const others = drafts.filter((t) => t !== task).map((t) => ({ exam: "this exam", label: t.label, text: t.text }));
					const next = await twice(() => paperAgents.rewrite({ task, problem, siblings, known: [...known, ...others] }, { engine: need(engine(false)), signal: AbortSignal.timeout(CALL_MS) }));
					if (!next) return; // left out
					task.text = next.text.trim();
					task.solution = next.solution.trim();
				}
			} catch (err) {
				errors.push(err);
			}
		});
		if (errors.length > 0) throw errors[0];
		const tasks = drafts.filter((t) => sound.has(t.id));
		const leftOut = drafts.length - tasks.length;
		if (tasks.length < leftOut || tasks.length === 0) throw new Error("Too many of its tasks did not hold when they were checked");
		if (!paperStore.paper(paper.courseId, paper.id)) return; // removed meanwhile
		const { error: _error, minutes: _minutes, evenPoints: _even, ...rest } = paper;
		// without the tasks that were left out there is less to do
		const share = tasks.reduce((n, t) => n + t.points, 0) / drafts.reduce((n, t) => n + t.points, 0);
		const minutes = shape.minutes ? Math.max(10, Math.round((shape.minutes * share) / 5) * 5) : undefined;
		paperStore.savePaper({ ...rest, ...(minutes ? { minutes } : {}), ...(shape.evenPoints ? { evenPoints: true } : {}), made: { from: paper.made!.from, ...(leftOut > 0 ? { leftOut } : {}) }, tasks, status: "ready", updatedAt: now() });
	} catch (err) {
		if (paperStore.paper(paper.courseId, paper.id)) paperStore.savePaper({ ...paper, status: "failed", error: messageOf(err), updatedAt: now() });
	}
}

/** Make a new exam after some of the course's old ones. */
export function makeExam(courseId: string, basedOn: unknown): Result<ExamPaper> {
	if (!stores.courseStore.getCourse(courseId)) return fail(404, "Unknown course");
	const all = paperStore.papers(courseId);
	const chosen = new Set(Array.isArray(basedOn) ? basedOn : []);
	const from = all.filter((p) => chosen.has(p.id) && canBeModel(p)).sort(newestFirst).map((p) => ({ id: p.id, title: p.title }));
	if (from.length === 0) return fail(400, "Choose at least one old exam");
	if (all.some((p) => p.made && settle.paper(p).status === "reading")) return fail(409, "A practice exam is already being made");
	const paper: ExamPaper = { id: newId("pap"), courseId, title: nextExamTitle(all), kind: "exam", made: { from }, tasks: [], status: "reading", addedAt: now(), updatedAt: now() };
	paperStore.savePaper(paper);
	inBackground(paper.id, () => makePaper(paper));
	emit("courses-changed", {});
	return { ok: true, value: paper };
}

/** Read a paper that failed, or was interrupted, again. */
export function rereadPaper(courseId: string, paperId: string): Result<ExamPaper> {
	const paper = paperStore.paper(courseId, paperId);
	if (!paper) return fail(404, "Unknown paper");
	if (paper.status === "ready" || runs().has(paper.id)) return fail(409, "This paper is not waiting to be read");
	const { error: _error, ...rest } = paper;
	const again: ExamPaper = { ...rest, status: "reading", updatedAt: now() };
	paperStore.savePaper(again);
	inBackground(again.id, () => (again.made ? makePaper(again) : readPaper(again)));
	emit("courses-changed", {});
	return { ok: true, value: again };
}

/** Take a paper away. Its graded attempts stay as sessions; unfinished ones go with it. */
export function removePaper(courseId: string, paperId: string): boolean {
	if (!paperStore.paper(courseId, paperId)) return false;
	for (const a of paperStore.attempts(courseId).filter((x) => x.paperId === paperId)) {
		paperStore.removeAttempt(courseId, a.id);
		stores.sketchStore.removeAll(a.id);
	}
	paperStore.removePaper(courseId, paperId);
	emit("courses-changed", {});
	return true;
}

// ─── what the pages show ────────────────────────────────────────────────────

/** A job this process is not running any more (the app was closed) shows as stopped, never as running for ever. */
const settle = {
	paper: (p: ExamPaper): ExamPaper => (p.status === "reading" && !runs().has(p.id) ? { ...p, status: "failed", error: p.made ? "Making it was interrupted" : "Reading was interrupted" } : p),
	attempt: (a: PaperAttempt): PaperAttempt => (a.status === "grading" && !runs().has(a.id) ? { ...a, status: "running", error: a.error ?? "Grading was interrupted. Your work is saved" } : a),
};
const byNewest = (a: { startedAt: string }, b: { startedAt: string }) => b.startedAt.localeCompare(a.startedAt);
const attemptsOf = (courseId: string, paperId?: string): PaperAttempt[] => paperStore.attempts(courseId).filter((a) => !paperId || a.paperId === paperId).map(settle.attempt).sort(byNewest);

export function paperList(courseId: string): PaperList | null {
	if (!stores.courseStore.getCourse(courseId)) return null;
	const papers = paperStore.papers(courseId).map(settle.paper).sort(newestFirst);
	const attempts = attemptsOf(courseId);
	const usable = stores.materialStore.list(courseId).filter((m) => m.kind === "pdf" || m.kind === "image" || m.kind === "text");
	const used = new Set(papers.flatMap((p) => [p.materialId, p.solutionId]));
	return {
		papers: papers.map((p) => {
			const mine = attempts.filter((a) => a.paperId === p.id);
			const running = mine.find((a) => a.status !== "graded");
			const best = mine.flatMap((a) => (a.status === "graded" ? scoreOf(a) ?? [] : [])).sort((a, b) => b.percent - a.percent || b.max - a.max)[0];
			return {
				id: p.id, title: p.title, kind: p.kind, status: p.status, ...(p.error ? { error: p.error } : {}), ...(p.made ? { made: true as const } : {}), ...(canBeModel(p) ? { model: true as const } : {}), tasks: p.tasks.length, points: Math.round(p.tasks.reduce((n, t) => n + t.points, 0) * 10) / 10,
				minutes: paperMinutes(p), taken: takenTasks(mine).size, ...(running ? { running: { id: running.id, startedAt: running.startedAt, minutes: running.minutes } } : {}), ...(best ? { best } : {}),
			};
		}),
		found: usable.filter((m) => looksLikePaper(m.name) && !used.has(m.id)).map((m) => { const s = solutionFor(m, usable); return { id: m.id, name: m.name, ...(s ? { solutionId: s.id, solutionName: s.name } : {}) }; }),
		sources: usable.map((m) => ({ id: m.id, name: m.name })),
	};
}

export function paperView(courseId: string, paperId: string): PaperView | null {
	const course = stores.courseStore.getCourse(courseId);
	const stored = course && paperStore.paper(courseId, paperId);
	if (!course || !stored) return null;
	const paper = settle.paper(stored);
	const attempts = attemptsOf(courseId, paperId);
	const taken = takenTasks(attempts);
	// a solution is shown once its task has its points, also in the middle of one taken a problem at a time
	const earned = new Set([...taken, ...attempts.flatMap((a) => Object.keys(a.results ?? {}))]);
	const material = materialOf(courseId, paper.materialId);
	const grading = attempts.find((a) => a.status === "grading");
	return {
		paper: { ...paper, tasks: paper.tasks.map(({ solution: _s, ...t }) => t) },
		courseTitle: course.title,
		...(material && !material.originalElsewhere ? { source: { owner: courseId, id: material.id, name: material.name, kind: material.kind, ...(material.pages ? { pages: material.pages } : {}) } } : {}),
		skills: Object.fromEntries(courseSkills(courseId).map((s) => [s.id, s.name])),
		attempts, taken: [...taken],
		solutions: Object.fromEntries(paper.tasks.filter((t) => earned.has(t.id) && t.solution).map((t) => [t.id, { text: t.solution!, by: t.solutionBy ?? "model" }])),
		...(grading ? { grading: { done: Object.keys(grading.results ?? {}).length, of: grading.taskIds.length } } : {}),
		setup: readExamSetup(),
	};
}

/** Keep how exams are taken and graded, for every course. */
export function saveExamSetup(raw: unknown): ExamSetup {
	const setup = sanitizeExamSetup(raw);
	writeExamSetup(setup);
	return setup;
}

// ─── an attempt ─────────────────────────────────────────────────────────────

export function startAttempt(courseId: string, paperId: string, input: { taskIds?: unknown; minutes?: unknown; rules?: unknown }): Result<PaperAttempt> {
	const paper = paperStore.paper(courseId, paperId);
	if (!paper || paper.status !== "ready") return fail(404, "Unknown paper");
	const open = attemptsOf(courseId, paperId).find((a) => a.status !== "graded");
	if (open) return { ok: true, value: open }; // one at a time: a second press, or another window, gets the same one
	const asked = Array.isArray(input.taskIds) ? new Set(input.taskIds) : null;
	const taskIds = paper.tasks.filter((t) => !asked || asked.has(t.id)).map((t) => t.id);
	if (taskIds.length === 0) return fail(400, "Choose at least one task");
	const minutes = typeof input.minutes === "number" && input.minutes >= 5 && input.minutes <= 720 ? Math.round(input.minutes) : minutesFor(paper, taskIds);
	const rules = sanitizeExamRules(input.rules ?? readExamSetup());
	const startedAt = now();
	// one problem at a time: the clock starts with the first problem
	const attempt: PaperAttempt = { id: newId("att"), paperId, courseId, taskIds, minutes, startedAt, updatedAt: startedAt, answers: {}, status: "running", rules, ...(rules.oneByOne ? { pausedAt: startedAt } : {}) };
	paperStore.saveAttempt(attempt);
	emit("courses-changed", {});
	return { ok: true, value: attempt };
}

function running(courseId: string, attemptId: string): Result<PaperAttempt> {
	const stored = paperStore.attempt(courseId, attemptId);
	if (!stored) return fail(404, "Unknown attempt");
	const attempt = settle.attempt(stored);
	return attempt.status === "running" ? { ok: true, value: attempt } : fail(409, attempt.status === "grading" ? "This attempt is being graded" : "This attempt is handed in");
}

/** Stop the clock, or start it again. Only an attempt started with pauses allowed has one, and only while there is time. */
export function pauseAttempt(courseId: string, attemptId: string, on: boolean): Result<PaperAttempt> {
	const open = running(courseId, attemptId);
	if (!open.ok) return open;
	const attempt = open.value;
	if (attempt.submittedAt) return fail(409, "This attempt is handed in");
	if (isBetween(attempt)) return fail(409, "The clock is stopped until you open a problem");
	if (on === (attempt.pausedAt !== undefined)) return open;
	if (on && (!attempt.rules?.pause || !attempt.rules.clock || timeLeft(attempt, Date.now()) <= 0)) return fail(409, "This clock cannot be paused");
	const next: PaperAttempt = { ...(on ? { ...attempt, pausedAt: now() } : unpaused(attempt, Date.now())), updatedAt: now() };
	paperStore.saveAttempt(next);
	emit("courses-changed", {});
	return { ok: true, value: next };
}

/** An attempt taken one problem at a time, and one of its problems that is not closed. */
function openProblem(courseId: string, attemptId: string, taskId: string): Result<PaperAttempt> {
	const open = running(courseId, attemptId);
	if (!open.ok) return open;
	const attempt = open.value;
	if (attempt.submittedAt) return fail(409, "This attempt is handed in");
	if (!attempt.rules?.oneByOne) return fail(409, "This exam is handed in as a whole");
	if (!attempt.taskIds.includes(taskId)) return fail(404, "This task is not part of the attempt");
	if (attempt.pausedAt && !isBetween(attempt)) return fail(409, "The clock is paused");
	return open;
}

/** One problem at a time: work on this one. The clock goes from here. */
export function openTask(courseId: string, attemptId: string, taskId: string): Result<PaperAttempt> {
	const open = openProblem(courseId, attemptId, taskId);
	if (!open.ok) return open;
	if (open.value.handed?.[taskId]) return fail(409, "This problem is handed in");
	const next: PaperAttempt = { ...unpaused(open.value, Date.now()), current: taskId, updatedAt: now() };
	paperStore.saveAttempt(next);
	emit("courses-changed", {});
	return { ok: true, value: next };
}

/** One problem at a time: hand this one in, and stop the clock while it is graded. Again after a failure, it is only graded. The last
 *  one hands the whole attempt in. */
export function handInTask(courseId: string, attemptId: string, taskId: string): Result<PaperAttempt> {
	const open = openProblem(courseId, attemptId, taskId);
	if (!open.ok) return open;
	const { error: _error, current: _current, ...rest } = open.value;
	if (rest.results?.[taskId]) return fail(409, "This problem is handed in");
	const blankLate = !isAnswered(rest.answers[taskId]) && noTimeLeft(open.value, Date.now());
	const handed = { ...rest.handed, [taskId]: rest.handed?.[taskId] ?? { at: now(), ...(blankLate ? { outOfTime: true as const } : {}) } };
	const last = rest.taskIds.every((id) => handed[id]);
	const stopped: PaperAttempt = { ...rest, handed, pausedAt: rest.pausedAt ?? now(), updatedAt: now() };
	const attempt: PaperAttempt = last ? { ...unpaused(stopped, Date.now()), status: "grading", submittedAt: now() } : { ...stopped, status: "grading" };
	paperStore.saveAttempt(attempt);
	inBackground(attempt.id, () => gradeAttempt(courseId, attempt.id, last ? undefined : taskId));
	emit("courses-changed", {});
	return { ok: true, value: attempt };
}

/** Save one task's work: the typed text, a handwritten page (it replaces the one before) or a photo (added), or take a photo away. */
export async function saveAnswer(courseId: string, attemptId: string, input: { taskId?: unknown; text?: unknown; sketch?: unknown; removePhoto?: unknown }): Promise<Result<TaskAnswer>> {
	const open = running(courseId, attemptId);
	if (!open.ok) return open;
	const taskId = String(input.taskId ?? "");
	if (!open.value.taskIds.includes(taskId)) return fail(404, "This task is not part of the attempt");
	if (open.value.submittedAt) return fail(409, "This attempt is handed in");
	if (open.value.handed?.[taskId]) return fail(409, "This problem is handed in");
	// between problems nothing is open, but a page drawn on before may still be on its way
	if (open.value.pausedAt && !isBetween(open.value)) return fail(409, "The clock is paused");
	let page: ReturnType<typeof sketchRefOf> | undefined;
	if (input.sketch !== undefined) {
		const normal = await normalizePhotoSketch({ type: "thinking", sketch: input.sketch });
		if (!normal.ok) return fail(400, normal.error);
		try {
			const sketch = parseSketchPayload((normal.input as { sketch: unknown }).sketch);
			await persistInputSketch(attemptId, { type: "thinking", problemCallId: taskId, text: "", sketch } as Parameters<typeof persistInputSketch>[1]);
			page = sketchRefOf(sketch);
		} catch (err) {
			return fail(400, err instanceof Error ? err.message : "The page could not be read");
		}
	}
	// read again: another task's answer may have been saved while the page was drawn
	const fresh = running(courseId, attemptId);
	if (!fresh.ok) return fresh;
	if (fresh.value.submittedAt) return fail(409, "This attempt is handed in");
	if (fresh.value.handed?.[taskId]) return fail(409, "This problem is handed in");
	const before = fresh.value.answers[taskId];
	const photos = (before?.photos ?? []).filter((p) => p.id !== input.removePhoto);
	if (page?.producer === "photo" && !photos.some((p) => p.id === page!.id)) {
		if (photos.length >= ANSWER_MAX_PHOTOS) return fail(400, `A task can have ${ANSWER_MAX_PHOTOS} photos`);
		photos.push(page);
	}
	const ink = page && page.producer !== "photo" ? page : before?.ink;
	const answer: TaskAnswer = { text: typeof input.text === "string" ? input.text.slice(0, ANSWER_MAX_CHARS) : (before?.text ?? ""), ...(ink ? { ink } : {}), ...(photos.length > 0 ? { photos } : {}), at: now() };
	const { error: _error, ...rest } = fresh.value;
	paperStore.saveAttempt({ ...rest, answers: { ...rest.answers, [taskId]: answer }, updatedAt: now() });
	return { ok: true, value: answer };
}

/** Give up an attempt that is not graded: its work is deleted. */
export function discardAttempt(courseId: string, attemptId: string): Result<null> {
	const open = running(courseId, attemptId);
	if (!open.ok) return open;
	paperStore.removeAttempt(courseId, attemptId);
	stores.sketchStore.removeAll(attemptId);
	emit("courses-changed", {});
	return { ok: true, value: null };
}

// ─── solutions and grading ──────────────────────────────────────────────────

/** The task with a solution to hold the work against: the course's, else one a model writes once and the paper keeps. */
async function withSolution(paper: ExamPaper, task: PaperTask): Promise<PaperTask> {
	const kept = paperStore.paper(paper.courseId, paper.id)?.tasks.find((t) => t.id === task.id) ?? task;
	if (kept.solution) return kept;
	const signal = AbortSignal.timeout(CALL_MS);
	const page = await figureOf(paper, task, signal);
	const solution = await paperAgents.solve({ task, ...(page ? { page } : {}) }, { engine: need(engine(page !== undefined)), signal });
	const solved: PaperTask = { ...kept, solution, solutionBy: "model" };
	const fresh = paperStore.paper(paper.courseId, paper.id);
	if (fresh) paperStore.savePaper({ ...fresh, tasks: fresh.tasks.map((t) => (t.id === task.id ? { ...t, solution, solutionBy: "model" } : t)), updatedAt: now() });
	return solved;
}

async function gradeOne(paper: ExamPaper, attempt: PaperAttempt, taskId: string): Promise<TaskResult | null> {
	const found = paper.tasks.find((t) => t.id === taskId);
	if (!found) return null;
	const task = await withSolution(paper, found);
	const answer = attempt.answers[taskId];
	const skills = courseSkills(paper.courseId).filter((s) => task.skillIds.includes(s.id));
	const handed = attempt.handed?.[taskId];
	if (!isAnswered(answer) && (handed ? handed.outOfTime : ranOut(attempt))) return { points: 0, max: task.points, verdict: "Left blank when the time ran out.", grades: [], outOfTime: true };
	if (!isAnswered(answer)) return { points: 0, max: task.points, verdict: "Left blank.", grades: skills.map((s) => ({ skill: s.id, grade: "again" as const })) };
	const image = sketchImagesFor(attempt.id);
	const work = [...(answer!.ink ? [answer!.ink] : []), ...(answer!.photos ?? [])].flatMap((ref) => ref.pages.flatMap((_, i) => { const page = image(ref.id, i); return page ? [{ type: "image" as const, ...page }] : []; }));
	const signal = AbortSignal.timeout(CALL_MS);
	const page = await figureOf(paper, task, signal);
	const input = { task, skills, answer: answer!.text, work, ...(page ? { page } : {}) };
	let graded: TaskGrade;
	try {
		graded = await paperAgents.grade(input, { engine: need(engine(work.length > 0 || page !== undefined)), signal });
	} catch {
		// once more: a busy provider or a malformed answer must not cost an exam's worth of work
		graded = await paperAgents.grade(input, { engine: need(engine(work.length > 0 || page !== undefined)), signal: AbortSignal.timeout(CALL_MS) });
	}
	return { points: clampPoints(graded.points, task.points), max: task.points, verdict: graded.verdict, ...(graded.reading ? { reading: graded.reading } : {}), grades: graded.grades };
}

/** Grade what has no points yet, or `only` one problem, after which the attempt goes on. */
async function gradeAttempt(courseId: string, attemptId: string, only?: string): Promise<void> {
	const paper = paperStore.paper(courseId, paperStore.attempt(courseId, attemptId)?.paperId ?? "");
	const attempt = paperStore.attempt(courseId, attemptId);
	if (!paper || !attempt) return;
	await ensureSketchPngs(attempt.id);
	const errors: string[] = [];
	await eachOf(attempt.taskIds.filter((id) => !attempt.results?.[id] && (only === undefined || id === only)), async (taskId) => {
		try {
			const result = await gradeOne(paper, attempt, taskId);
			const fresh = paperStore.attempt(courseId, attemptId);
			if (!fresh || !result) return;
			paperStore.saveAttempt({ ...fresh, results: { ...fresh.results, [taskId]: result }, updatedAt: now() });
			emit("courses-changed", {});
		} catch (err) {
			errors.push(messageOf(err));
		}
	});
	const done = paperStore.attempt(courseId, attemptId);
	if (!done) return;
	if (errors.length > 0) {
		paperStore.saveAttempt({ ...done, status: "running", error: `${errors.length === 1 ? "One task" : `${errors.length} tasks`} could not be graded: ${errors[0]}. Your work is saved` , updatedAt: now() });
		return;
	}
	if (only !== undefined) {
		paperStore.saveAttempt({ ...done, status: "running", updatedAt: now() });
		return;
	}
	const graded: PaperAttempt = { ...done, status: "graded", updatedAt: now() };
	const chatId = writeSession(paperStore.paper(courseId, paper.id) ?? paper, graded);
	paperStore.saveAttempt({ ...graded, ...(chatId ? { chatId } : {}) });
}

/** Hand the attempt in: it is graded in the background. Pressed again after a failure, only what is missing is graded. */
export function submitAttempt(courseId: string, attemptId: string): Result<PaperAttempt> {
	const open = running(courseId, attemptId);
	if (!open.ok) return open;
	if (!open.value.results && !open.value.taskIds.some((id) => isAnswered(open.value.answers[id]))) return fail(400, "There is nothing to grade yet");
	const { error: _error, current: _current, ...rest } = unpaused(open.value, Date.now());
	// one that hands itself in was over when its time was, also when the app was closed then
	const late = rest.rules?.autoHandIn ? Math.min(0, timeLeft(open.value, Date.now())) : 0;
	const attempt: PaperAttempt = { ...rest, status: "grading", submittedAt: rest.submittedAt ?? new Date(Date.now() + late).toISOString(), updatedAt: now() };
	paperStore.saveAttempt(attempt);
	inBackground(attempt.id, () => gradeAttempt(courseId, attempt.id));
	emit("courses-changed", {});
	return { ok: true, value: attempt };
}

/** A practice session of this course on these tasks, holding `messages`. */
function sessionOf(paper: ExamPaper, title: string, tasks: readonly PaperTask[], link: Pick<ChatCourseLink, "paper">, messages: LhMessage[]): string | null {
	const course = stores.courseStore.getCourse(paper.courseId);
	if (!course) return null;
	const ids = [...new Set(tasks.flatMap((t) => t.skillIds))];
	const chat = stores.chatStore.createChat(title, "practice", { courseId: course.id, mode: "practice", skillIds: ids, ...link });
	stampNewSession(chat.id, { language: courseLanguageOf(course), ...(lessonMinutesIn(course) !== undefined ? { lessonMinutes: lessonMinutesIn(course)! } : {}), difficulty: "exam" });
	stores.chatStore.saveMessages(chat.id, [
		newCourseContextMessage({ courseTitle: course.title, mode: "practice", skills: courseSessionSkills(ids), background: [], propositions: [], chains: [] }),
		...messages,
	]);
	stores.courseStore.updateCourse(course.id, {});
	return chat.id;
}
const sourceName = (paper: ExamPaper) => materialOf(paper.courseId, paper.materialId)?.name;

/** The graded attempt as a session: what it shows about each skill counts, and what was lost comes back as review. */
function writeSession(paper: ExamPaper, attempt: PaperAttempt): string | null {
	const score = scoreOf(attempt);
	const chatId = sessionOf(paper, `${paper.title}${score ? `: ${score.points} of ${score.max} points` : ""}`, paper.tasks.filter((t) => attempt.taskIds.includes(t.id) && countsTask(attempt, t.id)), { paper: { paperId: paper.id, attemptId: attempt.id, time: { until: Date.parse(attempt.submittedAt ?? attempt.updatedAt), minutes: attempt.minutes, ...(attempt.pausedMs ? { pausedMs: attempt.pausedMs } : {}) } } }, attemptMessages(paper, attempt, sourceName(paper)));
	if (chatId) paperStore.moveSketches(attempt.id, chatId);
	return chatId;
}

/** "Go through my mistakes": the graded attempt's session, and what to say first. */
export function reviewAttempt(courseId: string, attemptId: string): Result<{ id: string; prompt?: string }> {
	const attempt = paperStore.attempt(courseId, attemptId);
	const paper = attempt && paperStore.paper(courseId, attempt.paperId);
	const chat = attempt?.chatId ? stores.chatStore.getChat(attempt.chatId) : null;
	if (!attempt || !paper || !chat) return fail(404, "The session is gone");
	const prompt = reviewPrompt(paper);
	const said = chat.messages.some((m) => (m as { role?: string }).role === "user" && JSON.stringify((m as { content?: unknown }).content).includes(prompt.slice(0, 40)));
	return { ok: true, value: { id: chat.id, ...(said || !Object.values(attempt.results ?? {}).some(isMiss) ? {} : { prompt }) } };
}

/** One exact task as a practice problem, with the tutor and its hints. */
export async function practiceTask(courseId: string, paperId: string, taskId: string): Promise<Result<{ id: string }>> {
	const paper = paperStore.paper(courseId, paperId);
	const task = paper?.status === "ready" ? paper.tasks.find((t) => t.id === taskId) : undefined;
	if (!paper || !task) return fail(404, "Unknown task");
	let solved: PaperTask;
	try {
		solved = await withSolution(paper, task);
	} catch (err) {
		return fail(502, `The task could not be prepared: ${messageOf(err)}`);
	}
	const id = sessionOf(paper, `${paper.title}, task ${task.label}`, [solved], { paper: { paperId, taskId } }, posedTaskMessages(paper, solved, Date.now(), sourceName(paper)));
	return id ? { ok: true, value: { id } } : fail(404, "Unknown course");
}
