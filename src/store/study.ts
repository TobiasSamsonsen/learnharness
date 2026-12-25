import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { sanitizeStudySettings, type StudySettings } from "../core/study-plan.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

/**
 * The study plan's own files (docs/student-tools.md 3).
 *
 *   study-plan.json            when the learner studies; synced
 *   calendars/index.json       the calendars added on this device
 *   calendars/<id>.ics         what each held when last read
 *
 * A calendar's address is a key to it: anyone who has it can read the calendar. So the calendars stay on the device, and the
 * address never leaves the server again once it is saved.
 */

const planFile = () => path.join(/* turbopackIgnore: true */ PATHS.data, "study-plan.json");
const calendarDir = () => path.join(/* turbopackIgnore: true */ PATHS.data, "calendars");
const indexFile = () => path.join(/* turbopackIgnore: true */ calendarDir(), "index.json");
const textFile = (id: string) => path.join(/* turbopackIgnore: true */ calendarDir(), `${id}.ics`);

export interface StoredCalendar {
	id: string;
	name: string;
	/** Absent for a calendar added as a file. */
	url?: string;
	/** ISO — when its content was last read. */
	readAt?: string;
	error?: string;
	/** Kept in the list, not planned around. */
	off?: true;
}

function readJson(file: string): unknown {
	try {
		return JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf8"));
	} catch {
		return null;
	}
}

export const readStudySettings = (): StudySettings | null => sanitizeStudySettings(readJson(planFile()));

export function writeStudySettings(settings: StudySettings): void {
	fs.mkdirSync(/* turbopackIgnore: true */ PATHS.data, { recursive: true });
	writeFileAtomicSync(planFile(), JSON.stringify(settings, null, "\t"));
}

export function readCalendars(): StoredCalendar[] {
	const raw = readJson(indexFile());
	return Array.isArray(raw) ? raw.filter((c): c is StoredCalendar => typeof c === "object" && c !== null && /^cal_[a-z0-9]+$/.test(String((c as StoredCalendar).id)) && typeof (c as StoredCalendar).name === "string") : [];
}

export function writeCalendars(calendars: readonly StoredCalendar[]): void {
	fs.mkdirSync(/* turbopackIgnore: true */ calendarDir(), { recursive: true });
	writeFileAtomicSync(indexFile(), JSON.stringify(calendars, null, "\t"));
}

export function writeCalendarText(id: string, text: string): void {
	fs.mkdirSync(/* turbopackIgnore: true */ calendarDir(), { recursive: true });
	writeFileAtomicSync(textFile(id), text);
}

/** The calendar's text and when it was written (0: none yet). */
export function readCalendarText(id: string): { text: string; at: number } {
	try {
		const file = textFile(id);
		return { text: fs.readFileSync(/* turbopackIgnore: true */ file, "utf8"), at: fs.statSync(/* turbopackIgnore: true */ file).mtimeMs };
	} catch {
		return { text: "", at: 0 };
	}
}

export function deleteCalendarText(id: string): void {
	fs.rmSync(/* turbopackIgnore: true */ textFile(id), { force: true });
}
