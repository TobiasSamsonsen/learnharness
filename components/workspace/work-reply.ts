import { donePartOf, fullStatementOf, MARK_WORK_TOOL, lineMarksOf, type ArtifactPartProps, type SketchRef } from "@/src/core";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { WorkReply } from "@/components/workspace/reply-card";

/** The view messages as this module reads them (structural: the chat page's own type is wider). */
interface ViewMessage {
	role: string;
	parts: ReadonlyArray<ViewPart>;
}
interface ViewPart { type: string; text?: string; state?: string; input?: unknown; data?: unknown; toolCallId?: string; reveal?: unknown; output?: unknown; problemInput?: unknown }

/** What the tutor can show beside its words: pictures and demos. */
const SHOWN_TOOLS = new Set(["tool-visual", "tool-demo", "tool-show_image", "tool-show_figure"]);

/** The pictures and demos of the newest answer on `problem`, in order. Pure. */
export function shownWithReply<P extends ViewPart>(messages: readonly { role: string; parts: readonly P[] }[], problem: string): P[] {
	let shown: P[] = [];
	for (const m of messages) for (const part of m.parts) {
		if (workOf(part, problem)) shown = [];
		else if (m.role === "assistant" && SHOWN_TOOLS.has(part.type) && part.state !== "input-streaming") shown.push(part);
	}
	return shown;
}

/** One submission on a practice problem, as the record keeps it. */
export interface SentWork {
	problemCallId: string;
	text: string;
	sketch?: SketchRef;
	images?: readonly ImageContent[];
	/** The part it was for. */
	part?: string;
}

/** How many checks the problem took, as one question would count them: the first check of each part is not a retry. Pure. */
export function checksOf(work: readonly SentWork[]): number {
	const parts = new Set(work.flatMap((w) => (w.part ? [w.part] : [])));
	return work.length - Math.max(0, parts.size - 1);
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
	const reply: WorkReply = { busy, text: "", marks: null, sent: found.work.text, sentInk: !!found.work.sketch || !!found.work.images?.length, ...(found.work.sketch ? { sketchId: found.work.sketch.id } : {}) };
	const words: string[] = [];
	for (let i = found.m; i < messages.length; i++) {
		messages[i]!.parts.forEach((part, pi) => {
			if (i === found.m && pi <= found.p) return;
			if (messages[i]!.role === "assistant" && part.type === "text" && part.text?.trim()) words.push(part.text);
			if (part.type === `tool-${MARK_WORK_TOOL}` && part.state === "output-available") {
				reply.marks = lineMarksOf(part.input) ?? reply.marks;
				const done = donePartOf(part.input);
				if (done) reply.partDone = done;
			}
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
				statement = fullStatementOf(part.input);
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
