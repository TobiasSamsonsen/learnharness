/**
 * Lesson length. PURE, browser-safe.
 *
 * Owner, 2026-12-27: it replaced the paces (Thorough, Efficient, Crash course). On the learner's own lessons a crash course
 * took as long as an efficient lesson, because the words changed how the tutor taught and nothing set how much. A lesson now
 * has a length in minutes (ChatSettings.lessonMinutes), stamped at birth from the course's or the general default and
 * changeable while it runs. The tutor gets it as a number of questions, counted at the learner's own speed
 * (core/study-time.ts), and plans a map that fits.
 *
 * The length is a target for the PLAN, never a cut-off: a lesson always goes on to its final problem.
 *
 * No limit (0) adds NOTHING to the prompt: the method's own "thorough, not coverage".
 *
 * A COURSE session is told its exam, stated plainly from the course's exam date ("The learner's exam: 14 Dec 2026, 30 days left").
 */

/** What a lesson's length used to be. Still read from records written before 2026-12-27, and never written. */
export type Pace = "thorough" | "efficient" | "crash";
const OLD_PACE: Record<Pace, number> = { thorough: 0, efficient: 45, crash: 25 };

export interface LessonLength {
	/** 0 = no limit. */
	minutes: number;
	label: string;
	/** The one-line description under it. */
	blurb: string;
}

export const LESSON_LENGTHS: readonly LessonLength[] = [
	{ minutes: 25, label: "25 min", blurb: "The key idea and the procedure" },
	{ minutes: 45, label: "45 min", blurb: "The steps the final problem needs" },
	{ minutes: 60, label: "60 min", blurb: "More steps, and more checks on the way" },
	{ minutes: 0, label: "No limit", blurb: "Mastery before moving on" },
] as const;

export const NO_LIMIT = 0;
export const DEFAULT_LESSON_MINUTES = 45;
/** At this length or under, a lesson keeps to the key idea and the procedure. */
const SHORT_LESSON = 30;

export const isPace = (value: unknown): value is Pace => typeof value === "string" && Object.hasOwn(OLD_PACE, value);

/** A lesson length from storage or a request: no limit, or 10 to 240 whole minutes. */
export const isLessonMinutes = (value: unknown): value is number =>
	typeof value === "number" && Number.isInteger(value) && (value === NO_LIMIT || (value >= 10 && value <= 240));

export const lessonLengthLabel = (minutes: number): string => (minutes === NO_LIMIT ? "No limit" : `${minutes} min`);

/** The length a record sets: its own, else what its old pace stood for, else undefined. */
export function lessonMinutesIn(record: { lessonMinutes?: number; pace?: Pace } | undefined): number | undefined {
	return record?.lessonMinutes ?? (record?.pace ? OLD_PACE[record.pace] : undefined);
}

/** A session's length: its own stamp, else no limit. A session from before lengths was taught without one, so a missing
 *  stamp never means the CURRENT default (which would change a running session under it). */
export const sessionLessonMinutes = (settings: { lessonMinutes?: number; pace?: Pace } | undefined): number => lessonMinutesIn(settings) ?? NO_LIMIT;

/** The next shorter length on the list; undefined at the shortest. */
export function shorterLength(minutes: number): number | undefined {
	const timed = LESSON_LENGTHS.map((l) => l.minutes).filter((m) => m !== NO_LIMIT && (minutes === NO_LIMIT || m < minutes));
	return timed.length > 0 ? Math.max(...timed) : undefined;
}

/** Which agent a length section is for. Practice sessions have their own prompts and are sized by difficulty. */
export type LengthRole = "prober" | "teacher";

/** How many questions fit in a lesson, the final problem included: never fewer than a check and the final. */
export const lessonQuestions = (minutes: number, minutesPerQuestion: number): number => Math.max(2, Math.round(minutes / Math.max(1, minutesPerQuestion)));

/** The final problem's size in a lesson with a length (owner, 2026-11-17: the finals read from the tablet were harder than the
 *  lesson and at or above exam level). A lesson without a limit keeps the course-session wording. */
const FINAL_SIZE_TEXT =
	" In a course lesson, the FINAL problem is ONE question, no larger than the hardest check he passed in this lesson: the same sizes " +
	"(matrix size, number of steps), no extra parts, on a fresh case. This overrides \"at the level the course's past exams ask\".";

function teacherText(minutes: number, minutesPerQuestion: number): string {
	const questions = lessonQuestions(minutes, minutesPerQuestion);
	const short = minutes <= SHORT_LESSON;
	const steps = Math.max(1, questions - (short ? 1 : 2));
	return (
		`The learner has chosen a lesson of about ${minutes} minutes. At his speed that is about ${questions} questions in all, ` +
		"counting the probing before the plan, any opener and the final problem. This overrides \"thorough, not coverage\", \"never rush forward\" and \"no size ceiling\" in your method. " +
		`Make the lesson fit when you PLAN it: teach only what the final problem needs, in at most ${steps} ${steps === 1 ? "step" : "steps"}, and give the map no more nodes than that. ` +
		"What he already holds, and what is only nice to know, is not a node. One check question per step, and at most one opener. When one answer shows the step, accept it: no confirmation question. " +
		"A right answer after hints still moves on: no recheck. " +
		(short
			? "Skip the opener. After `plan_init`, skip the confirmation stop: give a compact 2–4 line plan AND teach step 1 immediately in the same turn. " +
				"For each step teach the key idea, the procedure, the cue that tells him when to use it, and AT LEAST ONE concrete worked example (never abstract pseudocode alone). "
			: "") +
		"A wrong answer on a step or on a prerequisite IS a real gap: repair it briefly and ask that step again before moving on, also when that takes the lesson past its length. " +
		"The length is a target for your plan, NEVER a cut-off. When the lesson runs over, go on as planned to the final problem and finish properly: do not stop, hurry, drop the repair, or offer to end because of the time. " +
		"Make sure the final problem tests the actual gap probing exposed (not only the last node), and never call `finish_lesson` when you already see the final answer is wrong — repair first and pose a new final. " +
		"When you leave depth out, say in one line what you skipped so he can ask for it. Never skip a prerequisite he demonstrably lacks." +
		FINAL_SIZE_TEXT
	);
}

function proberText(minutes: number): string {
	const ask = minutes <= SHORT_LESSON
		? "Ask at most ONE question that locates his starting point, and none when what you are given already shows it"
		: "Ask one or two questions that locate his starting point";
	return (
		`The learner has chosen a lesson of about ${minutes} minutes, and probing is part of it. ${ask}, ` +
		"and hand off as soon as the picture is clear. This overrides the number of questions named in your method."
	);
}

/** The system-prompt section on a lesson's length and exam, or "" when there is nothing to say (no limit and no exam: the
 *  prompt stays byte-identical to what it always was). */
export function lessonLengthSection(role: LengthRole, length: { minutes: number; minutesPerQuestion: number }, exam?: string): string {
	const lines: string[] = [];
	if (length.minutes !== NO_LIMIT) lines.push(role === "teacher" ? teacherText(length.minutes, length.minutesPerQuestion) : proberText(length.minutes));
	// A course session's exam (owner, 2026-11-14): built by the app from the exam date, so it is stated, not quoted.
	if (exam) {
		lines.push(
			`The learner's exam: ${exam}. Use it to judge how much to cover and what to cut${length.minutes === NO_LIMIT ? ", but keep the usual depth unless he asks to move faster" : ""}.`,
		);
	}
	return lines.length > 0 ? `<lesson_length>\n${lines.join("\n")}\n</lesson_length>` : "";
}
