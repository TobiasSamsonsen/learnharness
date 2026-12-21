/**
 * Clarify delivery & sanitization helpers (P0.3, 2026-12-21). PURE, browser-safe.
 *
 * Margin clarifications (`ChatRecord.clarifyThreads`) used to stay completely
 * hidden from the main tutor and final grader — causing the `mxn8ollc` 4-minute
 * grid spiral (where a ready demo waited unshown) and ungraded mid-final help.
 *
 * This mirrors `sideConversationEntries` in `core/side-chat.ts`: each
 * `ClarifyEntry` is delivered once as a hidden `customType: "clarify-context"`
 * marker at the next turn boundary.
 */

import type { ChatRecord, ClarifyThread } from "./contracts/chat.ts";
import type { LhMarkerMessage, LhMessage } from "./native-messages.ts";

/** Strip accidental `<fragment-type>...</fragment-type>` wrapper tags leaked by models. */
export function sanitizeClarifyReply(reply: string): string {
	return reply
		.replace(/<fragment-type[^>]*>\s*response\s*<\/fragment-type>/gi, "")
		.replace(/<\/?fragment-type[^>]*>/gi, "")
		.trim();
}

function deliveredClarifyEntryIds(messages: readonly LhMessage[]): Set<string> {
	const out = new Set<string>();
	for (const m of messages) {
		if (m.role !== "custom" || m.customType !== "clarify-context") continue;
		const d = m.details as { entryIds?: unknown } | null | undefined;
		if (!d || !Array.isArray(d.entryIds)) continue;
		for (const id of d.entryIds) if (typeof id === "string") out.add(id);
	}
	return out;
}

/** Build hidden native markers for any Clarify entries not yet delivered to the main tutor. */
export function clarifyConversationEntries(
	record: Pick<ChatRecord, "messages" | "clarifyThreads">,
	after: readonly LhMessage[] = record.messages,
): LhMarkerMessage[] {
	const threads: readonly ClarifyThread[] = record.clarifyThreads ?? [];
	if (threads.length === 0) return [];
	const delivered = deliveredClarifyEntryIds(after);
	const present = new Set(after.map((m) => m.id));
	const pending: Array<{ thread: ClarifyThread; entry: ClarifyThread["entries"][number] }> = [];
	for (const thread of threads) {
		for (const entry of thread.entries) {
			if (!delivered.has(entry.id)) pending.push({ thread, entry });
		}
	}
	if (pending.length === 0) return [];
	pending.sort((a, b) => (Date.parse(a.entry.at) || 0) - (Date.parse(b.entry.at) || 0));
	const byThread = new Map<string, { thread: ClarifyThread; entries: ClarifyThread["entries"] }>();
	for (const item of pending) {
		const group = byThread.get(item.thread.id) ?? { thread: item.thread, entries: [] };
		group.entries.push(item.entry);
		byThread.set(item.thread.id, group);
	}
	const out: LhMarkerMessage[] = [];
	for (const { thread, entries } of byThread.values()) {
		let n = 1;
		let id = `clarify_ctx_${thread.id}_${entries[0]!.id}`;
		while (present.has(id)) id = `clarify_ctx_${thread.id}_${++n}`;
		present.add(id);
		const lines = [
			"Recorded learner margin clarification",
			`Marked passage: “${thread.quote}”`,
		];
		for (const e of entries) {
			lines.push(`Learner: ${e.question}`, `Clarification reply: ${e.reply}`);
		}
		lines.push("End of margin clarification.");
		const lastAt = entries[entries.length - 1]!.at;
		out.push({
			id,
			role: "custom",
			customType: "clarify-context",
			content: lines.join("\n"),
			details: { threadId: thread.id, entryIds: entries.map((e) => e.id) },
			display: false,
			timestamp: Date.parse(lastAt) || 0,
		});
	}
	return out;
}
