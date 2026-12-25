/**
 * A made-up exam in the likeness of a course's old ones (docs/student-tools.md 1; owner, 2026-12-25): how long it has to be, which
 * topics it takes, and whether a task is too close to one that exists. PURE, browser-safe: what a model writes is measured here.
 */
import { totalPoints, type ExamPaper, type PaperTask } from "./exam-paper.ts";

type Old = Pick<ExamPaper, "title" | "minutes" | "evenPoints" | "tasks">;
interface Range { typical: number; min: number; max: number }

export interface ExamShape {
	/** The working time; absent when none of the old exams states one. */
	minutes?: number;
	points: number;
	/** The old exams name no points. */
	evenPoints?: true;
	tasks: Range;
	words: Range;
}

/** Tasks of one weight, on a paper that names no points. */
const EVEN_POINTS = 10;
const half = (n: number) => Math.round(n * 2) / 2;
const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;
function median(values: readonly number[]): number {
	const v = [...values].sort((a, b) => a - b), mid = Math.floor(v.length / 2);
	return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** What the old exams have in common: the middle one of each measure. */
export function examShape(papers: readonly Old[]): ExamShape {
	const timed = papers.flatMap((p) => (p.minutes ? [p.minutes] : []));
	const pointed = papers.filter((p) => !p.evenPoints);
	const tasks = Math.max(1, Math.round(median(papers.map((p) => p.tasks.length))));
	const words = Math.round(median(papers.map((p) => p.tasks.reduce((n, t) => n + wordCount(t.text), 0))));
	const slack = Math.max(1, Math.round(tasks * 0.2));
	return {
		...(timed.length > 0 ? { minutes: Math.round(median(timed) / 5) * 5 } : {}),
		...(pointed.length > 0 ? { points: half(median(pointed.map((p) => totalPoints(p.tasks)))) } : { points: tasks * EVEN_POINTS, evenPoints: true as const }),
		tasks: { typical: tasks, min: Math.max(1, tasks - slack), max: tasks + slack },
		words: { typical: words, min: Math.floor(words * 0.6), max: Math.ceil(words * 1.6) + 20 },
	};
}

/** The course's skills by their share of the old exams' points, the largest first. */
export function topicShares(papers: readonly Old[]): Array<{ skill: string; percent: number }> {
	const shares = new Map<string, number>();
	for (const p of papers) {
		const total = totalPoints(p.tasks) || 1;
		for (const t of p.tasks) for (const s of t.skillIds) shares.set(s, (shares.get(s) ?? 0) + t.points / total / t.skillIds.length / papers.length);
	}
	return [...shares].map(([skill, share]) => ({ skill, percent: Math.round(share * 100) })).sort((a, b) => b.percent - a.percent);
}

/** What makes a written exam the wrong length, said to its writer; null when it fits. */
export function shapeProblem(tasks: ReadonlyArray<Pick<PaperTask, "label" | "points" | "text">>, shape: ExamShape): string | null {
	const words = tasks.reduce((n, t) => n + wordCount(t.text), 0);
	const points = totalPoints(tasks);
	const labels = new Set(tasks.map((t) => t.label.trim()));
	return [
		tasks.length < shape.tasks.min || tasks.length > shape.tasks.max ? `It has ${tasks.length} tasks, counting every lettered part. The old exams have about ${shape.tasks.typical}: write ${shape.tasks.min} to ${shape.tasks.max}.` : null,
		words < shape.words.min || words > shape.words.max ? `Its tasks are ${words} words together. The old exams' are about ${shape.words.typical}: stay between ${shape.words.min} and ${shape.words.max}.` : null,
		!shape.evenPoints && Math.abs(points - shape.points) > shape.points * 0.1 ? `Its points add up to ${points}. They must add up to ${shape.points}.` : null,
		labels.size < tasks.length ? "Two tasks have the same label." : null,
	].filter(Boolean).join(" ") || null;
}

/** The points brought to exactly the total, in halves; what is over goes to the largest task. */
export function fitPoints(points: readonly number[], shape: Pick<ExamShape, "points" | "evenPoints">): number[] {
	if (shape.evenPoints) return points.map(() => EVEN_POINTS);
	const sum = points.reduce((n, p) => n + Math.max(0, p), 0);
	const out = points.map((p) => Math.max(0.5, half(sum > 0 ? (Math.max(0, p) / sum) * shape.points : shape.points / points.length)));
	const largest = out.indexOf(Math.max(...out));
	out[largest] = Math.max(0.5, half(out[largest]! + shape.points - out.reduce((n, p) => n + p, 0)));
	return out;
}

// ─── new problems, not old ones ─────────────────────────────────────────────

const triples = (tokens: readonly string[]): Set<string> => new Set(tokens.length < 3 ? [tokens.join(" ")] : tokens.slice(2).map((t, i) => `${tokens[i]} ${tokens[i + 1]} ${t}`));
function likeness(a: readonly string[], b: readonly string[]): number {
	const x = triples(a), y = triples(b);
	let shared = 0;
	for (const t of x) if (y.has(t)) shared++;
	return (2 * shared) / (x.size + y.size);
}
const allTokens = (text: string): string[] => text.toLowerCase().match(/\p{L}+|\d+|[^\s\p{L}\d]/gu) ?? [];
const wordTokens = (text: string): string[] => text.toLowerCase().replace(/\\[a-z]+/g, " ").match(/\p{L}{2,}/gu) ?? [];
/** From this many words on, the same wording with other numbers is the same problem. A short one ("find the eigenvalues of") is not. */
const LONG_WORDS = 25;

export interface KnownTask { exam: string; label: string; text: string }

/** The existing task that this one repeats, word for word or with only its numbers changed. */
export function repeats(text: string, known: readonly KnownTask[]): KnownTask | null {
	const all = allTokens(text), words = wordTokens(text);
	return known.find((k) => {
		if (likeness(all, allTokens(k.text)) >= 0.9) return true;
		const other = wordTokens(k.text);
		return Math.min(words.length, other.length) >= LONG_WORDS && likeness(words, other) >= 0.85;
	}) ?? null;
}

// ─── its place among the papers ─────────────────────────────────────────────

/** An old exam a new one can be made from: a real one, read into its tasks. */
export const canBeModel = (p: Pick<ExamPaper, "kind" | "status" | "made">): boolean => p.kind === "exam" && p.status === "ready" && !p.made;

const TITLE = "Practice exam";
/** "Practice exam 3" after 1 and 2, also when 1 is gone. */
export function nextExamTitle(papers: ReadonlyArray<Pick<ExamPaper, "title" | "made">>): string {
	const numbers = papers.flatMap((p) => (p.made ? [Number(/(\d+)$/.exec(p.title)?.[1] ?? 0)] : []));
	return `${TITLE} ${Math.max(0, ...numbers) + 1}`;
}
