import { randomBytes } from "node:crypto";
import { calendarEvents, calendarName, freeSpans, isCalendarText, placeStudy, type CalendarEvent, type TimeSpan } from "../core/calendar.ts";
import { formatLocalDate } from "../core/schedule.ts";
import { addDays, clockMinutes, DEFAULT_STUDY, hasStudyDays, sanitizeStudySettings, wishedMinutes, type CalendarView, type StudySettings } from "../core/study-plan.ts";
import { safeFetch } from "../agent/tools/safe-fetch.ts";
import { deleteCalendarText, readCalendars, readCalendarText, readStudySettings, writeCalendars, writeCalendarText, writeStudySettings, type StoredCalendar } from "../store/study.ts";
import { emit } from "../core/events.ts";

/**
 * When the learner studies, and what their calendars leave room for (docs/student-tools.md 3). What fills the time is
 * planned in courses.ts (studyOf), which knows the courses.
 */

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

// ─── the wishes ─────────────────────────────────────────────────────────────

export const studySettings = (): StudySettings | null => readStudySettings();

export function saveStudySettings(raw: unknown, now = Date.now()): Result<StudySettings> {
	const settings = sanitizeStudySettings(raw, formatLocalDate(new Date(now)));
	if (!settings) return { ok: false, status: 400, error: "Study days need seven numbers of minutes, and hours with at least half an hour between them" };
	writeStudySettings(settings);
	emit("courses-changed", {});
	return { ok: true, value: settings };
}

/** Change one day: other minutes, or null for what the weekday says. */
export function setStudyDay(date: string, minutes: number | null, now = Date.now()): Result<StudySettings> {
	const settings = readStudySettings() ?? DEFAULT_STUDY;
	const { [date]: _was, ...rest } = settings.overrides ?? {};
	return saveStudySettings({ ...settings, overrides: minutes === null ? rest : { ...rest, [date]: minutes } }, now);
}

// ─── calendars ──────────────────────────────────────────────────────────────


const CALENDARS_MAX = 12;
const CALENDAR_MAX_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
/** A calendar older than this is read again when a plan is asked for. */
const STALE_MS = 30 * 60_000;

function viewOf(c: StoredCalendar): CalendarView {
	let source = "File";
	if (c.url) try { source = new URL(c.url).hostname.replace(/^www\./, ""); } catch { source = "Link"; }
	return { id: c.id, name: c.name, source, ...(c.readAt ? { readAt: c.readAt } : {}), ...(c.error ? { error: c.error } : {}), ...(c.off ? { off: true as const } : {}) };
}

export const listCalendars = (): CalendarView[] => readCalendars().map(viewOf);

/** What went wrong, without the address: an error from fetch can carry it. */
function reasonOf(err: unknown): string {
	const e = err as { name?: string; message?: string };
	if (e.name === "TimeoutError" || e.name === "AbortError") return "The calendar did not answer in time";
	if (e.message?.startsWith("calendar:")) return e.message.slice(9).trim();
	return "The calendar could not be reached";
}

async function fetchCalendar(url: string): Promise<string> {
	const res = await safeFetch(url, { headers: { Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) {
		void res.body?.cancel().catch(() => {});
		throw new Error(res.status === 401 || res.status === 403 || res.status === 404 ? "calendar: This address is not open. Copy the secret or private iCal address" : `calendar: The calendar answered with error ${res.status}`);
	}
	if (Number(res.headers.get("content-length") ?? 0) > CALENDAR_MAX_BYTES) throw new Error("calendar: The calendar is too large");
	const text = await res.text();
	if (text.length > CALENDAR_MAX_BYTES) throw new Error("calendar: The calendar is too large");
	if (!isCalendarText(text)) throw new Error("calendar: This address does not give a calendar. It should end in .ics or be called an iCal address");
	return text;
}

export async function addCalendar(input: { url?: unknown; text?: unknown; name?: unknown }, now = Date.now()): Promise<Result<CalendarView>> {
	const calendars = readCalendars();
	if (calendars.length >= CALENDARS_MAX) return { ok: false, status: 409, error: `At most ${CALENDARS_MAX} calendars` };
	const given = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
	let text: string;
	let url: string | undefined;
	if (typeof input.text === "string") {
		if (!isCalendarText(input.text) || input.text.length > CALENDAR_MAX_BYTES) return { ok: false, status: 400, error: "That file is not a calendar (.ics)" };
		text = input.text;
	} else {
		let parsed: URL;
		try {
			parsed = new URL(String(input.url ?? "").trim().replace(/^webcals?:\/\//i, "https://"));
		} catch {
			return { ok: false, status: 400, error: "Paste the calendar's iCal address" };
		}
		if (parsed.protocol !== "https:") return { ok: false, status: 400, error: "The address must start with https:// or webcal://" };
		url = parsed.href;
		if (calendars.some((c) => c.url === url)) return { ok: false, status: 409, error: "This calendar is already added" };
		try {
			text = await fetchCalendar(url);
		} catch (err) {
			return { ok: false, status: 502, error: reasonOf(err) };
		}
	}
	const calendar: StoredCalendar = { id: `cal_${randomBytes(6).toString("hex")}`, name: given || calendarName(text) || "Calendar", ...(url ? { url } : {}), readAt: new Date(now).toISOString() };
	writeCalendarText(calendar.id, text);
	// read again: adding waited for the network
	writeCalendars([...readCalendars(), calendar]);
	emit("courses-changed", {});
	return { ok: true, value: viewOf(calendar) };
}

export function changeCalendar(id: string, change: { off?: boolean; name?: string }): Result<CalendarView> {
	const calendars = readCalendars();
	const found = calendars.find((c) => c.id === id);
	if (!found) return { ok: false, status: 404, error: "Unknown calendar" };
	const { off: _off, ...rest } = found;
	const next: StoredCalendar = { ...rest, ...((change.off ?? found.off) ? { off: true as const } : {}), ...(change.name?.trim() ? { name: change.name.trim().slice(0, 80) } : {}) };
	writeCalendars(calendars.map((c) => (c.id === id ? next : c)));
	emit("courses-changed", {});
	return { ok: true, value: viewOf(next) };
}

export function removeCalendar(id: string): boolean {
	const calendars = readCalendars();
	if (!calendars.some((c) => c.id === id)) return false;
	writeCalendars(calendars.filter((c) => c.id !== id));
	deleteCalendarText(id);
	emit("courses-changed", {});
	return true;
}

const reading = new Set<string>();

/** Read the linked calendars again: all of them, or only those gone stale. One that fails keeps what it had. */
export async function refreshCalendars(opts: { all?: boolean; now?: number } = {}): Promise<void> {
	const now = opts.now ?? Date.now();
	const due = readCalendars().filter((c) => c.url && !reading.has(c.id) && (opts.all || !c.readAt || now - Date.parse(c.readAt) > STALE_MS));
	if (due.length === 0) return;
	due.forEach((c) => reading.add(c.id));
	const results = await Promise.all(due.map(async (c) => {
		try {
			return { id: c.id, text: await fetchCalendar(c.url!) };
		} catch (err) {
			return { id: c.id, error: reasonOf(err) };
		} finally {
			reading.delete(c.id);
		}
	}));
	let changed = false;
	const at = new Date(now).toISOString();
	const next = readCalendars().map((c) => {
		const r = results.find((x) => x.id === c.id);
		if (!r) return c;
		const { error: was, ...rest } = c;
		if (r.text !== undefined) {
			if (r.text !== readCalendarText(c.id).text) { writeCalendarText(c.id, r.text); changed = true; }
			changed ||= was !== undefined;
			return { ...rest, readAt: at };
		}
		changed ||= was !== r.error;
		// not asked again before it is stale: an address that is gone is not asked at every page view
		return { ...rest, readAt: at, error: r.error! };
	});
	writeCalendars(next);
	if (changed) emit("courses-changed", {});
}

const eventCache = new Map<string, { at: number; from: number; to: number; events: CalendarEvent[] }>();

/** Every event of the calendars in use, in order. */
export function eventsBetween(from: number, to: number): CalendarEvent[] {
	return readCalendars().filter((c) => !c.off).flatMap((c) => {
		const { text, at } = readCalendarText(c.id);
		const hit = eventCache.get(c.id);
		if (hit && hit.at === at && hit.from <= from && hit.to >= to) return hit.events.filter((e) => e.end > from && e.start < to);
		let events: CalendarEvent[] = [];
		try {
			events = text ? calendarEvents(text, from, to) : [];
		} catch {
			// a calendar this reader cannot read takes no time; the others still count
		}
		eventCache.set(c.id, { at, from, to, events });
		return events;
	}).sort((a, b) => a.start - b.start || a.end - b.end);
}

// ─── the days ───────────────────────────────────────────────────────────────

export interface StudyDayRoom {
	date: string;
	weekday: number;
	/** What the learner wished for. */
	wished: number;
	/** What the calendar leaves of it (today: from now on, less what is done). */
	minutes: number;
	free: TimeSpan[];
	events: CalendarEvent[];
}

const at = (date: string, minutes: number): number => {
	const [y, m, d] = date.split("-").map(Number) as [number, number, number];
	return new Date(y, m - 1, d, 0, minutes).getTime();
};

/** The room for study on `count` days from `start`. */
export function studyRoom(settings: StudySettings, start: string, count: number, now: number, doneToday: number): StudyDayRoom[] {
	const today = formatLocalDate(new Date(now));
	const events = eventsBetween(at(start, 0), at(addDays(start, count), 0));
	return Array.from({ length: count }, (_, i) => {
		const date = addDays(start, i);
		const [y, m, d] = date.split("-").map(Number) as [number, number, number];
		const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
		const wished = wishedMinutes(settings, date, weekday);
		const day = { start: at(date, 0), end: at(addDays(date, 1), 0) };
		const own = events.filter((e) => e.end > day.start && e.start < day.end);
		const window = { start: Math.max(at(date, clockMinutes(settings.from)), date === today ? now : 0), end: at(date, clockMinutes(settings.to)) };
		const free = window.end > window.start ? freeSpans(window, own) : [];
		const open = free.reduce((n, s) => n + s.end - s.start, 0) / 60_000;
		const wanted = Math.max(0, wished - (date === today ? doneToday : 0));
		return { date, weekday, wished, minutes: Math.floor(Math.min(wanted, open)), free, events: own };
	});
}

/** When on that day to study. */
export const studyTimes = (room: StudyDayRoom, minutes = room.minutes): TimeSpan[] => (minutes >= 5 ? placeStudy(room.free, minutes) : []);

export { hasStudyDays };
