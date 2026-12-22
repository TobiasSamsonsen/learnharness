/**
 * practice-grading — the pure side of the practice grader (owner, 2026-11-09).
 *
 * A concluded problem's per-skill grades used to be the tutor's own claim (the
 * conclude call's `grades`); a lenient tutor graded a hint-assisted solve
 * `good`. A SECOND model now reads the whole problem — pose to conclusion —
 * and grades each tagged skill (agent/subagents/grader.ts). This module slices
 * that span out of the record and renders it as the grader's evidence.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { PRACTICE_HINT_MARKER } from "./hints.ts";
import { PRACTICE_CONCLUDE_TOOL, PRACTICE_PROBLEM_TOOL, type LhMessage } from "./native-messages.ts";
import { readPluginProblemSnapshot, readPluginProblemSubmission } from "./plugin-problems.ts";
import { fullStatementOf } from "./problem-parts.ts";
import { hintPageId, isHintPageId } from "./sketch.ts";
import { readSketchCall } from "./sketch-gate.ts";

/** The read_sketch tool's name (agent/tools/sketch.ts), spelled here so core stays free of agent imports. */
const READ_SKETCH = "read_sketch";

const roleOf = (m: LhMessage): string | undefined => (m as { role?: string }).role;

function isProblemPoseBlock(block: { type?: string; id?: string; name?: string }, cleanResults: ReadonlyMap<string, ToolResultMessage>): boolean {
	if (block.type !== "toolCall" || !block.id) return false;
	const res = cleanResults.get(block.id);
	if (!res) return false;
	if (block.name === PRACTICE_PROBLEM_TOOL) return true;
	return Boolean(readPluginProblemSnapshot((res.details as { pluginProblem?: unknown } | null | undefined)?.pluginProblem));
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((b) => (b && typeof b === "object" && (b as { type?: unknown }).type === "text" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : ""))
		.filter((t) => t !== "")
		.join("\n");
}

/** The messages of ONE problem: from the newest cleanly-posed `problem` (or plugin problem)
 *  call before the conclude call, through the message holding that conclude
 *  call. Empty when the conclude call is not in `messages` or no clean pose
 *  precedes it. */
export function problemSpanOf(messages: readonly LhMessage[], concludeCallId: string): LhMessage[] {
	const end = messages.findIndex((m) => roleOf(m) === "assistant" && (m as AssistantMessage).content.some((b) => b.type === "toolCall" && b.id === concludeCallId));
	if (end < 0) return [];
	const clean = new Map<string, ToolResultMessage>();
	for (const m of messages) {
		if (roleOf(m) === "toolResult" && !(m as ToolResultMessage).isError) {
			const tr = m as ToolResultMessage;
			clean.set(tr.toolCallId, tr);
		}
	}
	for (let i = end; i >= 0; i--) {
		const m = messages[i]!;
		if (roleOf(m) !== "assistant") continue;
		if ((m as AssistantMessage).content.some((b) => isProblemPoseBlock(b, clean))) return messages.slice(i, end + 1);
	}
	return [];
}

/** The skill ids the span's pose tagged (the course's boxes fold over exactly these). */
export function taggedSkillsOf(span: readonly LhMessage[]): string[] {
	const clean = new Map<string, ToolResultMessage>();
	for (const m of span) {
		if (roleOf(m) === "toolResult" && !(m as ToolResultMessage).isError) {
			const tr = m as ToolResultMessage;
			clean.set(tr.toolCallId, tr);
		}
	}
	for (const m of span) {
		if (roleOf(m) !== "assistant") continue;
		for (const b of (m as AssistantMessage).content) {
			if (b.type !== "toolCall") continue;
			const isNative = b.name === PRACTICE_PROBLEM_TOOL;
			const snap = clean.has(b.id) ? readPluginProblemSnapshot((clean.get(b.id)!.details as { pluginProblem?: unknown } | null | undefined)?.pluginProblem) : undefined;
			if (!isNative && !snap) continue;
			const rawSkills = (b.arguments as { skills?: unknown } | undefined)?.skills ?? (snap?.input as { skills?: unknown } | undefined)?.skills;
			return Array.isArray(rawSkills) ? [...new Set(rawSkills.filter((s): s is string => typeof s === "string"))] : [];
		}
	}
	return [];
}

/** The span as the grader reads it: the problem, its committed solution, what the learner wrote
 *  (with the confidence they stated), every tutor reply, the sketch read-backs and the tutor's
 *  own conclusion. Tool acknowledgements and thinking are left out. */
export function renderProblemSpan(span: readonly LhMessage[], concludeCallId: string): string {
	const lines: string[] = [];
	// what the tutor read on the page each hint was written from (owner, 2026-11-19), the newest reading of each
	const pageReadings = new Map<string, string>();
	for (const m of span) {
		if (roleOf(m) !== "assistant") continue;
		for (const b of (m as AssistantMessage).content) {
			if (b.type !== "toolCall" || b.name !== READ_SKETCH) continue;
			const read = readSketchCall(b.arguments);
			if (read && isHintPageId(read.sketchId)) pageReadings.set(read.sketchId, read.reading.reading.replace(/\s+/g, " ").trim().slice(0, 800));
		}
	}
	for (const m of span) {
		const role = roleOf(m);
		if (role === "user") {
			const text = textOf((m as { content?: unknown }).content).trim();
			if (text) lines.push(`LEARNER: ${text}`);
		} else if (role === "custom") {
			const custom = m as { customType?: string; content?: unknown };
			if (custom.customType === "practice-thinking") lines.push(`LEARNER (work submitted):\n${textOf(custom.content).trim()}`);
			else if (custom.customType === "plugin-problem-submission") {
				const sub = readPluginProblemSubmission((m as { details?: unknown }).details);
				const body = textOf(custom.content).trim();
				if (body) lines.push(`LEARNER (plugin problem submission${sub?.thinking ? " + thinking" : ""}):\n${body}`);
			}
			else if (custom.customType === "sketch-dispute") {
				const disputeText = String((m as { details?: { text?: unknown } }).details?.text ?? "").trim() || textOf(custom.content).trim();
				lines.push(disputeText ? `LEARNER disputes the read-back of their sketch: ${disputeText}` : "LEARNER disputes the read-back of their sketch.");
			}
			else if (custom.customType === PRACTICE_HINT_MARKER) {
				const d = (m as { details?: { size?: unknown; text?: unknown; problemCallId?: unknown; n?: unknown } }).details;
				const page = typeof d?.problemCallId === "string" && typeof d.n === "number" ? pageReadings.get(hintPageId(d.problemCallId, d.n)) : undefined;
				lines.push(`HINT BY BUTTON (size ${String(d?.size)}, given on the learner's request): ${String(d?.text ?? "")}${page ? ` Work on the page when this hint was taken: ${page}.` : ""}`);
			}
		} else if (role === "assistant") {
			for (const b of (m as AssistantMessage).content) {
				if (b.type === "text") {
					if (b.text.trim()) lines.push(`TUTOR: ${b.text.trim()}`);
				} else if (b.type === "toolCall") {
					const args = (b.arguments ?? {}) as Record<string, unknown>;
					if (b.name === PRACTICE_PROBLEM_TOOL) {
						lines.push(`PROBLEM (${String(args.mode ?? "")}): ${fullStatementOf(args)}`);
						lines.push(`COMMITTED MODEL SOLUTION (hidden from the learner until the end): ${String(args.modelSolution ?? "")}`);
					} else if (b.name === READ_SKETCH) {
						const uncertain = Array.isArray(args.uncertain) && args.uncertain.length > 0 ? ` (doubtful: ${JSON.stringify(args.uncertain)})` : "";
						lines.push(`SKETCH READ-BACK (the tutor's transcription of the learner's handwriting)${uncertain}: ${String(args.reading ?? "")}`);
					} else if (b.name === PRACTICE_CONCLUDE_TOOL && b.id === concludeCallId) {
						lines.push(
							`TUTOR'S CONCLUSION: outcome ${String(args.outcome)}, hint rung ${String(args.rung)}, miss class ${String(args.missClass)}. Verdict: ${String(args.verdict ?? "")}`,
						);
					}
				}
			}
		}
	}
	return lines.join("\n\n");
}
