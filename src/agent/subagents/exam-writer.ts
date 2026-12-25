/**
 * The writer of a made-up exam (docs/student-tools.md 1): a whole exam in the likeness of the course's old ones, and one task again
 * when it repeats an old one or its solution did not hold. The length is measured in code (core/exam-make.ts) and a wrong one goes
 * back to the writer; the solutions are tested by a model that does not see them (solution-checker.ts).
 */
import { Type, type Static } from "typebox";
import { repeats, shapeProblem, type ExamShape, type KnownTask } from "../../core/exam-make.ts";
import type { PaperTask } from "../../core/exam-paper.ts";
import type { PiEngine } from "../models.ts";
import { runSubmitAgent } from "./submit-agent.ts";

interface Deps { engine: PiEngine | undefined; signal?: AbortSignal }

const TASK_RULES = `- New problems. Test the same knowledge as the old tasks, at the same difficulty, but with another situation, another function, matrix, circuit, text or data, or another thing asked for. An old task with only its numbers or names changed is not new.
- Every task can be solved as it stands: everything needed is given, nothing contradicts itself, and the numbers are chosen so that the work and the answer are as clean as on the old exams. Solve it yourself before you submit it.
- text: the complete wording, in Markdown with LaTeX ($...$, $$...$$), in the language of the old exams. What several parts share is repeated in full in each of them, so that every part can be read alone.
- No drawings, and never refer to one. Describe in words what a figure would have shown, or give a table in Markdown.
- solution: the steps that earn points and the final answer last, in the same language. Never put any of it in the text.`;

const WRITE = `You write a new exam for a university course, for a student who prepares with it. You see the course's old exams. A student who has taken those should recognise yours as one more of the same kind: the same length, build, style, difficulty and language, and the same mix of topics.

- Build: follow how the old exams are put together, which kinds of tasks come first, how they are split into lettered parts and how the points are shared. One entry per part that is given points: "1a", "1b", "2".
- Topics: give every topic about the share of the points it has on the old exams (the shares are listed). What comes every year comes here too; of what comes now and then, take some.
${TASK_RULES}
- skills: the ids from the course's skill list that the part really tests, one to three, the main one first. None when nothing in the list fits.

The length you are given is a requirement. It is measured, and an exam that does not keep it is sent back to you.`;

const REWRITE = `You rewrite one task of an exam that was written for a university course. You are told what is wrong with it. Write another task in its place: the same topic, the same difficulty and about the same length, worth the same points.

${TASK_RULES}
- When the task is one part of several, keep the setting that the other parts give, unless the setting itself is what is wrong.`;

const examSchema = Type.Object({
	tasks: Type.Array(Type.Object({
		label: Type.String({ minLength: 1, maxLength: 12, description: '"1a", "2"' }),
		points: Type.Number({ minimum: 0 }),
		text: Type.String({ minLength: 1 }),
		solution: Type.String({ minLength: 1 }),
		skills: Type.Array(Type.String()),
	}), { minItems: 1, maxItems: 80 }),
});
const taskSchema = Type.Object({ text: Type.String({ minLength: 1 }), solution: Type.String({ minLength: 1 }) });

export type WrittenTask = Static<typeof examSchema>["tasks"][number];
export interface OldExam { title: string; tasks: ReadonlyArray<Pick<PaperTask, "label" | "points" | "text" | "figure" | "skillIds">> }

/** What the old exams may take of the prompt; the newest come first and are always whole. */
const OLD_MAX_CHARS = 200_000;

function oldExams(exams: readonly OldExam[]): string {
	const parts: string[] = [];
	let used = 0;
	for (const e of exams) {
		const part = `### ${e.title}\n${e.tasks.map((t) => `[${t.label}] ${t.points} points${t.skillIds.length > 0 ? `, skills ${t.skillIds.join(", ")}` : ""}${t.figure ? ", with a figure you do not see" : ""}\n${t.text}`).join("\n\n")}`;
		if (parts.length > 0 && used + part.length > OLD_MAX_CHARS) break;
		parts.push(part);
		used += part.length;
	}
	return parts.join("\n\n");
}

export async function writeExam(input: {
	/** Newest first. */
	exams: readonly OldExam[];
	shape: ExamShape;
	topics: ReadonlyArray<{ skill: string; percent: number }>;
	skills: ReadonlyArray<{ id: string; name: string }>;
	/** Tasks of earlier made-up exams, which must not come again. */
	used: readonly KnownTask[];
}, deps: Deps): Promise<WrittenTask[]> {
	const { shape } = input;
	const out = await runSubmitAgent({
		...deps, signal: deps.signal, role: "checker", onStep: () => {}, maxTurns: 5,
		toolName: "submit_exam", toolDescription: "Submit the whole exam.", parameters: examSchema, fill: (v: Static<typeof examSchema>) => v,
		validate: (v) => shapeProblem(v.tasks, shape),
		systemPrompt: WRITE, neverSubmitted: "The exam did not come out at the right length",
		prompt: [
			`THE LENGTH:\n- ${shape.tasks.min} to ${shape.tasks.max} tasks, counting every lettered part (typical: ${shape.tasks.typical})\n- ${shape.evenPoints ? "the old exams name no points: give every task 10" : `${shape.points} points in all`}\n- ${shape.words.min} to ${shape.words.max} words of task text in all (typical: ${shape.words.typical})${shape.minutes ? `\n- ${shape.minutes} minutes of work for a student who knows the course` : ""}`,
			`THE COURSE'S SKILLS:\n${input.skills.map((s) => `${s.id}: ${s.name}`).join("\n") || "(none)"}`,
			`SHARE OF THE POINTS ON THE OLD EXAMS:\n${input.topics.map((t) => `${t.skill}: ${t.percent}%`).join("\n") || "(not known: judge from the tasks)"}`,
			...(input.used.length > 0 ? [`USED ON EARLIER PRACTICE EXAMS, do not repeat:\n${input.used.map((t) => `- ${t.text.replace(/\s+/g, " ").slice(0, 300)}`).join("\n")}`] : []),
			`THE OLD EXAMS:\n\n${oldExams(input.exams)}`,
		].join("\n\n"),
	});
	return out.tasks;
}

const NOT_REWRITTEN = "The task could not be rewritten";

/** Null when nothing new enough came out of it: the exam does without the task. */
export async function rewriteTask(input: {
	task: Pick<PaperTask, "label" | "points" | "text"> & { solution: string };
	/** What is wrong with it. */
	problem: string;
	/** The other parts of the same task. */
	siblings: ReadonlyArray<Pick<PaperTask, "label" | "text">>;
	known: readonly KnownTask[];
}, deps: Deps): Promise<{ text: string; solution: string } | null> {
	const { task } = input;
	return runSubmitAgent({
		...deps, signal: deps.signal, role: "checker", onStep: () => {}, maxTurns: 3,
		toolName: "submit_exam_task", toolDescription: "Submit the new task.", parameters: taskSchema, fill: (v: Static<typeof taskSchema>) => v,
		validate: (v) => { const same = repeats(v.text, input.known); return same ? `This is still almost the same as task ${same.label} of ${same.exam}. Write a different problem.` : null; },
		systemPrompt: REWRITE, neverSubmitted: NOT_REWRITTEN,
		prompt: [
			`TASK ${task.label}, ${task.points} points:\n${task.text}`,
			`ITS SOLUTION:\n${task.solution}`,
			`WHAT IS WRONG:\n${input.problem}`,
			...(input.siblings.length > 0 ? [`THE OTHER PARTS OF THE SAME TASK:\n${input.siblings.map((s) => `[${s.label}] ${s.text}`).join("\n\n")}`] : []),
		].join("\n\n"),
	}).catch((err: unknown) => { if (err instanceof Error && err.message === NOT_REWRITTEN) return null; throw err; });
}
