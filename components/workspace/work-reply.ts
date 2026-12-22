import { MARK_WORK_TOOL, lineMarksOf, type ArtifactPartProps, type SketchRef } from "@/src/core";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { WorkReply } from "@/components/workspace/reply-card";

/** The view messages as this module reads them (structural: the chat page's own type is wider). */
interface ViewMessage {
	role: string;
	parts: ReadonlyArray<{ type: string; text?: string; state?: string; input?: unknown; data?: unknown; toolCallId?: string; reveal?: unknown; output?: unknown; problemInput?: unknown }>;
}

/** One submission on a practice problem, as the record keeps it. */
export interface SentWork {
	problemCallId: string;
	text: string;
	sketch?: SketchRef;
	images?: readonly ImageContent[];
}

const workOf = (part: ViewMessage["parts"][number], problem: string): SentWork | null => {
	if (part.type !== "data-practice-thinking") return null;
	const d = part.data as SentWork | null;
	return d?.problemCallId === problem ? d : null;
};

/** The tutor's answer to the newest submission on `problem`: its words and its marks since then. Null before the first
 *  submission. Pure. */
export function workReplyOf(messages: readonly ViewMessage[], problem: string, busy: boolean): WorkReply | null {
	let at: { m: number; p: number; work: SentWork } | null = null;
	messages.forEach((m, mi) => m.parts.forEach((part, pi) => {
		const work = workOf(part, problem);
		if (work) at = { m: mi, p: pi, work };
	}));
	const found = at as { m: number; p: number; work: SentWork } | null;
	if (!found) return null;
	const reply: WorkReply = { busy, text: "", marks: null, sent: found.work.text, sentInk: !!found.work.sketch || !!found.work.images?.length };
	const words: string[] = [];
	for (let i = found.m; i < messages.length; i++) {
		messages[i]!.parts.forEach((part, pi) => {
			if (i === found.m && pi <= found.p) return;
			if (messages[i]!.role === "assistant" && part.type === "text" && part.text?.trim()) words.push(part.text);
			if (part.type === `tool-${MARK_WORK_TOOL}` && part.state === "output-available") reply.marks = lineMarksOf(part.input) ?? reply.marks;
		});
	}
	reply.text = words.join("\n\n");
	return reply;
}

/** A concluded problem with everything its last screen shows, or null while it is still open (or was dismissed). Pure. */
export function solvedProblemOf(messages: readonly ViewMessage[], problem: string): { part: ArtifactPartProps["part"]; work: SentWork[]; statement: string } | null {
	const work: SentWork[] = [];
	let posed = false;
	let statement = "";
	for (const m of messages) {
		for (const part of m.parts) {
			if (part.type === "tool-problem" && part.toolCallId === problem) {
				posed = true;
				const s = (part.input as { statement?: unknown } | null)?.statement;
				statement = typeof s === "string" ? s : "";
			}
			const sent = workOf(part, problem);
			if (sent) work.push(sent);
			// one problem is open at a time: the first conclusion after the pose is this problem's
			if (posed && part.type === "tool-conclude" && part.state === "output-available") {
				return (part.input as { outcome?: unknown } | null)?.outcome === "dismissed" ? null : { part: part as ArtifactPartProps["part"], work, statement };
			}
		}
	}
	return null;
}
