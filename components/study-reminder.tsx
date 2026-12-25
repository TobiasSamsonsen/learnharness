"use client";

import { useEffect } from "react";
import { minutesLabel, type TodayOverview } from "@/src/core";

/**
 * A reminder when planned study time starts (docs/student-tools.md 3): a notification from this window, on this device, only when
 * asked for. The app is not running in the background, so the plan's calendar file carries reminders of its own.
 */

const KEY = "lh:study-reminders";
const SAID = "lh:study-reminded";
const CHANGED = "lh:study-reminders-changed";
const CHECK_MS = 60_000;
/** A start this long ago is not worth a reminder any more. */
const LATE_MS = 10 * 60_000;

export type ReminderState = "on" | "off" | "blocked" | "unavailable";

export function reminderState(): ReminderState {
	if (typeof window === "undefined" || !("Notification" in window)) return "unavailable";
	if (Notification.permission === "denied") return "blocked";
	try {
		return localStorage.getItem(KEY) === "1" && Notification.permission === "granted" ? "on" : "off";
	} catch {
		return "unavailable";
	}
}

export async function setReminders(on: boolean): Promise<ReminderState> {
	if (reminderState() === "unavailable") return "unavailable";
	if (on && Notification.permission !== "granted") await Notification.requestPermission();
	localStorage.setItem(KEY, on && Notification.permission === "granted" ? "1" : "0");
	window.dispatchEvent(new Event(CHANGED));
	return reminderState();
}

/** The start to remind of now: begun within the last ten minutes. Pure. */
export function startingNow(times: ReadonlyArray<{ start: number; end: number }>, now: number): number | null {
	return times.find((t) => t.start <= now && now - t.start < LATE_MS)?.start ?? null;
}

export function StudyReminder() {
	useEffect(() => {
		let timer: ReturnType<typeof setInterval> | undefined;
		// the plan moves its start along with the clock, so the times are read before they come
		let known: { times: Array<{ start: number; end: number }>; left: number; day: string } | null = null;
		const check = async () => {
			const now = Date.now();
			const day = new Date(now).toDateString();
			const at = known?.day === day ? startingNow(known.times, now) : null;
			if (at !== null && localStorage.getItem(SAID) !== String(at)) {
				localStorage.setItem(SAID, String(at));
				const n = new Notification("Time to study", { body: `${minutesLabel(known!.left)} planned today.`, tag: "lh-study" });
				n.onclick = () => { window.focus(); n.close(); };
			}
			try {
				const { study } = (await (await fetch("/api/schedule", { cache: "no-store" })).json()) as TodayOverview;
				const coming = (study?.times ?? []).filter((t) => t.start - now > 90_000); // a time that has begun is told as starting now
				known = { day, left: study?.left ?? 0, times: [...(known?.day === day ? known.times.filter((t) => t.start <= now) : []), ...coming] };
			} catch {
				// asleep or offline: what is known stands
			}
		};
		const arm = () => {
			clearInterval(timer);
			if (reminderState() !== "on") return;
			void check();
			timer = setInterval(() => void check(), CHECK_MS);
		};
		arm();
		window.addEventListener(CHANGED, arm);
		return () => { clearInterval(timer); window.removeEventListener(CHANGED, arm); };
	}, []);
	return null;
}
