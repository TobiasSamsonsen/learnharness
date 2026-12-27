"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { NowBlock, StudyBlock, TodayFinal } from "@/src/core";

/** What a course session is started with (POST /api/courses/[id]/sessions). */
export interface SessionBody { mode: "learn" | "practice" | "review"; skillId?: string; lessonMinutes?: number; minutes?: number; size?: number; mixed?: true }

/** The session a planned block stands for; null for one that is not a session (a paper, a hand-in). Pure. `timed` gives it the block's time; a lesson has its own length instead. */
export function sessionFor(block: NowBlock | StudyBlock, timed: boolean): SessionBody | null {
	const minutes = timed ? { minutes: Math.max(5, Math.round(block.minutes)) } : {};
	switch (block.kind) {
		case "review": return { mode: "review", size: block.skills, ...minutes };
		case "lesson": return { mode: "learn", skillId: block.skillId, ...("length" in block && block.length ? { lessonMinutes: block.length } : {}) };
		case "practice": return { mode: "practice", ...minutes };
		case "mixed": return { mode: "practice", mixed: true, ...minutes };
		default: return null;
	}
}

export const paperHref = (courseId: string, paperId: string, minutes?: number) => `/course/${courseId}/paper/${paperId}${minutes ? `?minutes=${minutes}` : ""}`;

/** What the last-week row says. Pure. */
export const FINAL_TITLE: Record<TodayFinal["kind"], string> = { paper: "Take an old paper", mixed: "Mixed problems", light: "A light round before the exam" };

/** Start a course session and open it; the course page when it cannot be started. */
export function useStartSession() {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const start = useCallback(async (courseId: string, body: SessionBody) => {
		setBusy(true);
		try {
			const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (!res.ok) return router.push(`/course/${courseId}`);
			const { id, prompt } = (await res.json()) as { id: string; prompt: string };
			router.push(`/chat/${id}?prompt=${encodeURIComponent(prompt)}`);
		} catch {
			router.push(`/course/${courseId}`);
		} finally {
			setBusy(false);
		}
	}, [router]);
	return { busy, start };
}

/** "16:15–17:45, 19:00–19:30" on this device's clock. Pure. */
export const timesLabel = (times: ReadonlyArray<{ start: number; end: number }>): string => times.map((t) => `${clockOf(t.start)}–${clockOf(t.end)}`).join(", ");
export const clockOf = (ms: number): string => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
