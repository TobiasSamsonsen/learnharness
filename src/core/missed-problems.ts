/**
 * Missed problems (owner, 2026-11-16) — PURE, browser-safe. A course practice or review problem the learner gave up on,
 * moved on from, was taught, or solved only with hints is a MISS. Misses are DERIVED from the chats, nothing is stored:
 * the next practice or review of the same skills tells the tutor to pose a VARIANT of each open miss (same idea, a fresh
 * surface), and the course page lists them with a button to retry. A miss is CLOSED once a later problem that covers
 * all of its skills is solved cleanly.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { ProblemOutcome } from "./mastery.ts";
import { PRACTICE_CONCLUDE_TOOL, PRACTICE_PROBLEM_TOOL, type LhMessage } from "./native-messages.ts";
import { readPluginProblemSnapshot } from "./plugin-problems.ts";
import { fullStatementOf } from "./problem-parts.ts";
import type { PlanTree } from "./contracts/plan.ts";
import { FINISH_LESSON_TOOL } from "./course-session.ts";

/** The outcomes that make a problem a miss. */
const MISS_OUTCOMES = new Set<string>(["surrendered", "movedOn", "taught", "solvedWithHints"]);
/** The longest problem statement kept (the prompt and the page show it; a longer one is cut). */
export const MISSED_STATEMENT_MAX = 600;

/** Minimum spacing before a same-session solve can close an open miss (owner, 2026-12-21): 12 hours. */
export const MISS_CLOSE_SPACING_MS = 12 * 60 * 60 * 1000;
/** Longest tutor verdict excerpt retained on a missed problem. */
export const MISSED_VERDICT_MAX = 240;

/** One concluded course problem. */
export interface ConcludedProblem {
	chatId: string;
	/** ms of the conclude call. */
	at: number;
	statement: string;
	/** The skill ids the problem was tagged with. */
	skills: string[];
	outcome: ProblemOutcome;
	/** Diagnostic metadata from the conclude call (P1.8, 2026-12-21). */
	missClass?: string;
	rung?: string;
	verdict?: string;
	/** Independent grader per-skill grades from the conclude toolResult, when present. */
	graderGrades?: Record<string, string>;
	/** A part of a finished lesson's plan that was never taught (skipped for time): no problem was posed, the statement
	 *  names the plan node. */
	skippedInLesson?: true;
}

/** A miss that is still open. */
export interface MissedProblem extends ConcludedProblem {
	/** Stable id: the chat and the conclude time. */
	id: string;
}

/** Every cleanly concluded problem of one practice or review chat, in order. A dismissed problem, and a pose or conclude
 *  that errored, count for nothing (the same rule as skillEventsOf). */
export function concludedProblemsOf(messages: readonly LhMessage[], chatId: string): ConcludedProblem[] {
	const cleanResults = new Map<string, ToolResultMessage>();
	for (const m of messages) {
		if ((m as { role?: string }).role === "toolResult" && !(m as ToolResultMessage).isError) {
			const tr = m as ToolResultMessage;
			cleanResults.set(tr.toolCallId, tr);
		}
	}
	const out: ConcludedProblem[] = [];
	let active: { statement: string; skills: string[] } | null = null;
	for (const m of messages) {
		if ((m as { role?: string }).role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		for (const block of assistant.content) {
			if (block.type !== "toolCall") continue;
			const result = cleanResults.get(block.id);
			if (!result) continue;
			const snap = readPluginProblemSnapshot((result.details as { pluginProblem?: unknown } | null | undefined)?.pluginProblem);
			if (block.name === PRACTICE_PROBLEM_TOOL || snap) {
				const args = ((block.arguments ?? snap?.input ?? {}) as { statement?: unknown; skills?: unknown });
				active = {
					statement: fullStatementOf(args).slice(0, MISSED_STATEMENT_MAX),
					skills: Array.isArray(args.skills) ? [...new Set(args.skills.filter((s): s is string => typeof s === "string"))] : [],
				};
			} else if (block.name === PRACTICE_CONCLUDE_TOOL) {
				const args = (block.arguments ?? {}) as { outcome?: unknown; missClass?: unknown; rung?: unknown; verdict?: unknown };
				const outcome = args.outcome;
				if (active && active.skills.length > 0 && typeof outcome === "string" && outcome !== "dismissed") {
					const rawGrades = (result.details as { grades?: unknown } | null | undefined)?.grades;
					let graderGrades: Record<string, string> | undefined;
					if (Array.isArray(rawGrades) && rawGrades.length > 0) {
						graderGrades = {};
						for (const g of rawGrades) {
							const entry = g as { skill?: unknown; grade?: unknown };
							if (typeof entry.skill === "string" && typeof entry.grade === "string") {
								graderGrades[entry.skill] = entry.grade;
							}
						}
					}
					const missClass = typeof args.missClass === "string" && args.missClass.trim() ? args.missClass.trim() : undefined;
					const rung = typeof args.rung === "string" && args.rung.trim() ? args.rung.trim() : undefined;
					const verdict = typeof args.verdict === "string" && args.verdict.trim() ? args.verdict.replace(/\s+/g, " ").trim().slice(0, MISSED_VERDICT_MAX) : undefined;
					out.push({
						chatId,
						at: assistant.timestamp,
						statement: active.statement,
						skills: active.skills,
						outcome: outcome as ProblemOutcome,
						...(missClass ? { missClass } : {}),
						...(rung ? { rung } : {}),
						...(verdict ? { verdict } : {}),
						...(graderGrades ? { graderGrades } : {}),
					});
				}
				active = null;
			}
		}
	}
	return out;
}

/** True when a later conclusion `q` cleanly closes miss `p`: different session OR >= 12h later,
 *  covers all of `p.skills`, and independent grader rated every skill of `p` good/easy
 *  (falling back to tutor `outcome === "solved"` only when no grader grades exist). */
function closesMiss(p: ConcludedProblem, q: ConcludedProblem): boolean {
	if (q.at <= p.at) return false;
	const spaced = q.chatId !== p.chatId || q.at - p.at >= MISS_CLOSE_SPACING_MS;
	if (!spaced) return false;
	if (!p.skills.every((s) => q.skills.includes(s))) return false;
	if (q.graderGrades && Object.keys(q.graderGrades).length > 0) {
		return p.skills.every((s) => {
			const g = q.graderGrades![s];
			return g === "good" || g === "easy";
		});
	}
	return q.outcome === "solved";
}

/** The open misses among a course's concluded problems (any order), newest first. */
export function openMisses(problems: readonly ConcludedProblem[]): MissedProblem[] {
	const sorted = [...problems].sort((a, b) => a.at - b.at);
	const open: MissedProblem[] = [];
	sorted.forEach((p, i) => {
		if (!MISS_OUTCOMES.has(p.outcome)) return;
		const closed = sorted.slice(i + 1).some((q) => closesMiss(p, q));
		if (!closed) open.push({ ...p, id: `${p.chatId}:${p.at}` });
	});
	return open.reverse();
}

/** The open misses a session on `skillIds` should retest: those sharing a skill with it, newest first, at most `max`. */
export function missesForSession(open: readonly MissedProblem[], skillIds: readonly string[], max = 6): MissedProblem[] {
	return open.filter((p) => p.skills.some((s) => skillIds.includes(s))).slice(0, max);
}

export const RECENT_SOLVED_STATEMENT_MAX = 240;

/**
 * Recently solved problems per skill in this session (newest first, up to `perSkill` per skill,
 * deduplicated and capped at `maxTotal`), so Practice/Review varies the angle and surface.
 */
export function recentSolvedForSession(
	problems: readonly ConcludedProblem[],
	skillIds: readonly string[],
	perSkill = 2,
	maxTotal = 8,
): ConcludedProblem[] {
	const wanted = new Set(skillIds);
	const solved = problems
		.filter((p) => p.outcome === "solved" && p.skills.some((s) => wanted.has(s)))
		.sort((a, b) => b.at - a.at);
	const counts = new Map<string, number>();
	const picked: ConcludedProblem[] = [];
	const seen = new Set<string>();
	for (const p of solved) {
		const key = `${p.chatId}:${p.at}`;
		if (seen.has(key)) continue;
		const matching = p.skills.filter((s) => wanted.has(s));
		if (!matching.some((s) => (counts.get(s) ?? 0) < perSkill)) continue;
		seen.add(key);
		for (const s of matching) counts.set(s, (counts.get(s) ?? 0) + 1);
		picked.push({ ...p, statement: p.statement.slice(0, RECENT_SOLVED_STATEMENT_MAX) });
		if (picked.length >= maxTotal) break;
	}
	return picked;
}

/**
 * The parts of a finished Learn lesson that were skipped (owner, 2026-12-03): the plan nodes the tutor names in
 * finish_lesson's `skipped` (left untaught, e.g. for time). The skill still counts as learned; each named node becomes
 * a miss on the lesson's skills, so the next practice or review of them poses a problem on it, and the course page lists
 * it. Like every miss it closes once a later problem on those skills is solved cleanly. The tutor names them because
 * "no question tagged this node" was measured on 13 lessons and flagged 7, nearly all nodes taught in prose or covered
 * by the final problem; only one was a real skip. Ids not in the plan are ignored.
 */
export function skippedLessonPartsOf(
	messages: readonly LhMessage[],
	tree: PlanTree | null | undefined,
	chatId: string,
	skillIds: readonly string[],
): ConcludedProblem[] {
	if (!tree || tree.nodes.length === 0 || skillIds.length === 0) return [];
	const results = new Map<string, ToolResultMessage>();
	for (const m of messages) {
		if ((m as { role?: string }).role === "toolResult") results.set((m as ToolResultMessage).toolCallId, m as ToolResultMessage);
	}
	for (const m of messages) {
		if ((m as { role?: string }).role !== "assistant") continue;
		for (const block of (m as AssistantMessage).content) {
			if (block.type !== "toolCall" || block.name !== FINISH_LESSON_TOOL) continue;
			const result = results.get(block.id);
			if (!result || result.isError) continue;
			const named = (block.arguments as { skipped?: unknown } | undefined)?.skipped;
			const ids = new Set(Array.isArray(named) ? named.filter((s): s is string => typeof s === "string") : []);
			const at = (m as AssistantMessage).timestamp;
			return tree.nodes
				.filter((node) => ids.has(node.id))
				.map((node) => ({
					chatId,
					at,
					statement: `Skipped in the lesson: ${node.title}${node.summary ? ` (${node.summary})` : ""}`.slice(0, MISSED_STATEMENT_MAX),
					skills: [...skillIds],
					outcome: "movedOn" as ProblemOutcome,
					skippedInLesson: true as const,
				}));
		}
	}
	return [];
}
