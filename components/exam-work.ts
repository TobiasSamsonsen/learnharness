import { hasNewInk, hydrateInk, pagePayload, readInk, readKept, sendPage, writeKept } from "@/components/sketch/ink-memory";
import { parseSketchPayload, type SketchRef } from "@/src/core";
import type { SaveTask } from "@/components/exam-task";

/** An exam task's ink on this device (components/sketch/ink-memory.ts), by attempt and task. */
export const taskKey = (attemptId: string, taskId: string): string => `${attemptId}_${taskId}`;

/** The page the server holds, so that new ink is added to it. */
export async function loadKept(attemptId: string, taskId: string, ink: Pick<SketchRef, "id"> | undefined): Promise<void> {
	const key = taskKey(attemptId, taskId);
	if (!ink || readKept(key)?.id === ink.id) return;
	const res = await fetch(`/api/chats/${encodeURIComponent(attemptId)}/sketches/${ink.id}/strokes`);
	if (!res.ok) throw new Error("Your earlier page could not be read. Try again.");
	writeKept(key, { id: ink.id, strokes: parseSketchPayload({ id: ink.id, producer: "web-canvas", strokes: await res.json() }).strokes });
}

/** Send ink that is only on this device yet. Null when there was none or it went; else why not. */
export async function sendTaskInk(attemptId: string, taskId: string, ink: Pick<SketchRef, "id"> | undefined, save: SaveTask): Promise<string | null> {
	const key = taskKey(attemptId, taskId);
	try {
		await hydrateInk(key);
		const state = readInk(key);
		if (!hasNewInk(state)) return null;
		await loadKept(attemptId, taskId, ink);
		const payload = pagePayload(readKept(key), state.strokes, undefined, state.thawed !== undefined);
		let error: string | null = null;
		await sendPage(key, payload, state.strokes, async () => {
			const saved = await save(taskId, { sketch: payload });
			if ("error" in saved) error = saved.error;
			return error === null;
		});
		return error;
	} catch (err) {
		return err instanceof Error ? err.message : "The page could not be saved.";
	}
}
