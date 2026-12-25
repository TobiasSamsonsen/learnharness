/**
 * How an old exam is taken and what its result is called (docs/student-tools.md 1; owner, 2026-12-25): the clock, pauses, what
 * happens when the time is up, whether it counts toward the skills, and the grading scale with its limits. PURE, browser-safe.
 *
 * One setup for every course, kept as the learner left it. Points and percent are always shown; a grade is only a name for the
 * percent, so changing the scale never grades anything again.
 */

export const GRADE_SCALES = ["percent", "nb-letter", "en-letter", "pass", "nb-number", "de-number", "gpa", "own"] as const;
export type GradeScaleId = (typeof GRADE_SCALES)[number];

/** A grade, and the percent it takes. */
export interface GradeStep { name: string; from: number }
/** Best grade first; `below` is what is left when no limit is reached. */
export interface GradeScale { steps: GradeStep[]; below: string }

const scale = (below: string, steps: ReadonlyArray<readonly [string, number]>): GradeScale => ({ below, steps: steps.map(([name, from]) => ({ name, from })) });

export const SCALE_NAMES: Record<GradeScaleId, string> = {
	percent: "Percent only", "nb-letter": "Norwegian A–F", "en-letter": "English/American A–F", pass: "Pass or fail",
	"nb-number": "Norwegian 1–6", "de-number": "German 1.0–5.0", gpa: "American GPA", own: "Your own",
};

export const STANDARD_SCALES: Record<Exclude<GradeScaleId, "percent">, GradeScale> = {
	"nb-letter": scale("F", [["A", 89], ["B", 77], ["C", 65], ["D", 53], ["E", 41]]),
	"en-letter": scale("F", [["A", 90], ["B", 80], ["C", 70], ["D", 60]]),
	pass: scale("Fail", [["Pass", 41]]),
	"nb-number": scale("1", [["6", 90], ["5", 75], ["4", 60], ["3", 45], ["2", 30]]),
	"de-number": scale("5.0", [["1.0", 95], ["1.3", 90], ["1.7", 85], ["2.0", 80], ["2.3", 75], ["2.7", 70], ["3.0", 65], ["3.3", 60], ["3.7", 55], ["4.0", 50]]),
	gpa: scale("0.0", [["4.0", 93], ["3.7", 90], ["3.3", 87], ["3.0", 83], ["2.7", 80], ["2.3", 77], ["2.0", 73], ["1.7", 70], ["1.3", 67], ["1.0", 60]]),
	own: scale("Fail", [["Excellent", 85], ["Good", 65], ["Pass", 40]]),
};

/** How an attempt runs; it keeps these as they were when it started. */
export interface ExamRules {
	/** Off: no time limit. */
	clock: boolean;
	/** The clock can be stopped. */
	pause: boolean;
	/** Handed in by itself when the time is up. */
	autoHandIn: boolean;
	/** The result changes the skills and brings misses back. */
	counts: boolean;
	/** One problem at a time: each is handed in and graded before the next, and the clock stops in between (owner, 2026-12-25). */
	oneByOne: boolean;
}

export interface ExamSetup extends ExamRules {
	scale: GradeScaleId;
	/** Scales the learner changed; any other is the standard one. */
	scales?: Partial<Record<GradeScaleId, GradeScale>>;
}

export const DEFAULT_EXAM_SETUP: ExamSetup = { clock: true, pause: false, autoHandIn: false, counts: true, oneByOne: false, scale: "percent" };
export const GRADE_STEPS_MAX = 20;
const NAME_MAX = 24;

/** What is wrong with a scale, for the learner; null when it can be used. */
export function scaleProblem(s: GradeScale): string | null {
	if (s.steps.length === 0) return "A scale needs at least one grade";
	if (s.steps.length > GRADE_STEPS_MAX) return `A scale can have ${GRADE_STEPS_MAX} grades`;
	if ([...s.steps.map((x) => x.name), s.below].some((n) => n.trim() === "" || n.length > NAME_MAX)) return "Every grade needs a short name";
	if (s.steps.some((x) => !Number.isFinite(x.from) || x.from < 1 || x.from > 100)) return "Every limit is a percent from 1 to 100";
	if (s.steps.some((x, i) => i > 0 && x.from >= s.steps[i - 1]!.from)) return "Each grade needs a lower percent than the one above it";
	return null;
}

function readScale(raw: unknown, id: GradeScaleId): GradeScale | null {
	const r = raw as { steps?: unknown; below?: unknown } | null | undefined;
	if (id === "percent" || !r || !Array.isArray(r.steps)) return null;
	const steps = r.steps.map((x) => ({ name: String((x as GradeStep | null)?.name ?? "").trim(), from: Number((x as GradeStep | null)?.from) }));
	const standard = STANDARD_SCALES[id];
	// only the learner's own scale has names of its own; the others keep theirs
	const named = id === "own" ? { steps, below: String(r.below ?? "").trim() } : { steps: standard.steps.map((s, i) => ({ name: s.name, from: steps[i]?.from ?? NaN })), below: standard.below };
	return (id === "own" || steps.length === standard.steps.length) && scaleProblem(named) === null ? named : null;
}

const flag = (raw: unknown, otherwise: boolean): boolean => (typeof raw === "boolean" ? raw : otherwise);

export function sanitizeExamRules(raw: unknown): ExamRules {
	const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const clock = flag(r.clock, DEFAULT_EXAM_SETUP.clock);
	return { clock, pause: flag(r.pause, DEFAULT_EXAM_SETUP.pause), autoHandIn: flag(r.autoHandIn, DEFAULT_EXAM_SETUP.autoHandIn), counts: flag(r.counts, DEFAULT_EXAM_SETUP.counts), oneByOne: flag(r.oneByOne, DEFAULT_EXAM_SETUP.oneByOne) };
}

/** A setup from a file or a request. What cannot be read is the standard. */
export function sanitizeExamSetup(raw: unknown): ExamSetup {
	const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const given = (typeof r.scales === "object" && r.scales !== null ? r.scales : {}) as Record<string, unknown>;
	const scales = Object.fromEntries(GRADE_SCALES.flatMap((id) => { const s = readScale(given[id], id); return s ? [[id, s]] : []; }));
	return {
		...sanitizeExamRules(raw),
		scale: (GRADE_SCALES as readonly unknown[]).includes(r.scale) ? (r.scale as GradeScaleId) : DEFAULT_EXAM_SETUP.scale,
		...(Object.keys(scales).length > 0 ? { scales } : {}),
	};
}

/** The chosen scale with the learner's limits; null for percent only. */
export function scaleOf(setup: ExamSetup, id: GradeScaleId = setup.scale): GradeScale | null {
	return id === "percent" ? null : (setup.scales?.[id] ?? STANDARD_SCALES[id]);
}

/** What a percent is called; null for percent only. */
export function gradeName(setup: ExamSetup, percent: number): string | null {
	const s = scaleOf(setup);
	return s ? (s.steps.find((x) => percent >= x.from)?.name ?? s.below) : null;
}
