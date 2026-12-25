/**
 * Calendars (docs/student-tools.md 3): read the iCalendar text any calendar app gives out, find the free time around its
 * events, and write the study plan as a calendar file. PURE, browser-safe.
 *
 * Only what planning needs is read: when an event is, and whether it takes the time. Times with a zone become instants, so a
 * lecture given in Oslo time stays right on a laptop that travels.
 */

export interface CalendarEvent {
	/** Epoch ms. */
	start: number;
	end: number;
	title: string;
	/** A whole-day entry (a birthday, a holiday): shown, but takes no study time. */
	allDay?: true;
}

const DAY = 86_400_000;
/** The mark of our own exported entries: they are the plan, never something to plan around. */
export const OWN_UID = "@learnharness.plan";
/** No calendar repeats its way past this. */
const MAX_OCCURRENCES = 3000;

interface Prop { name: string; params: Record<string, string>; value: string }

/** The file's lines, with folded ones joined. */
function unfold(text: string): string[] {
	return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): Prop | null {
	// the value starts at the first colon outside quotes
	let quoted = false;
	let colon = -1;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (c === '"') quoted = !quoted;
		else if (c === ":" && !quoted) { colon = i; break; }
	}
	if (colon <= 0) return null;
	const [name = "", ...rest] = line.slice(0, colon).split(";");
	const params: Record<string, string> = {};
	for (const p of rest) {
		const eq = p.indexOf("=");
		if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
	}
	return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

const unescapeText = (v: string) => v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

// ─── time zones ─────────────────────────────────────────────────────────────

/** Outlook writes Windows names. The ones a European or American student meets; any other falls back to this device's zone. */
const WINDOWS_ZONES: Record<string, string> = {
	"W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris", "Central Europe Standard Time": "Europe/Budapest",
	"Central European Standard Time": "Europe/Warsaw", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
	"FLE Standard Time": "Europe/Helsinki", "GTB Standard Time": "Europe/Bucharest", "E. Europe Standard Time": "Europe/Chisinau",
	"Russian Standard Time": "Europe/Moscow", "Turkey Standard Time": "Europe/Istanbul", "Eastern Standard Time": "America/New_York",
	"Central Standard Time": "America/Chicago", "Mountain Standard Time": "America/Denver", "Pacific Standard Time": "America/Los_Angeles",
	"India Standard Time": "Asia/Kolkata", "China Standard Time": "Asia/Shanghai", "Tokyo Standard Time": "Asia/Tokyo",
	"AUS Eastern Standard Time": "Australia/Sydney", UTC: "UTC",
};

const formatters = new Map<string, Intl.DateTimeFormat | null>();
function formatterFor(zone: string): Intl.DateTimeFormat | null {
	const known = formatters.get(zone);
	if (known !== undefined) return known;
	let f: Intl.DateTimeFormat | null = null;
	try {
		f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
	} catch {
		f = null;
	}
	formatters.set(zone, f);
	return f;
}

/** The zone a TZID means, or null for "this device's". */
function zoneOf(tzid: string | undefined): string | null {
	if (!tzid) return null;
	const name = WINDOWS_ZONES[tzid] ?? tzid.replace(/^\/[^/]+\/(?:[^/]+\/)?(?=[A-Z][A-Za-z_]+\/)/, "");
	return formatterFor(name) ? name : null;
}

/** A wall-clock time as if it were UTC: what recurrence counts in, so a weekly lecture keeps its hour across a clock change. */
type Wall = number;

/** How far a zone's clock is ahead of UTC at an instant. */
function offsetAt(instant: number, zone: string | null): number {
	if (zone === "UTC") return 0;
	if (zone === null) return -new Date(instant).getTimezoneOffset() * 60_000;
	const parts: Record<string, number> = {};
	for (const p of formatterFor(zone)!.formatToParts(new Date(instant))) if (p.type !== "literal") parts[p.type] = Number(p.value);
	return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - instant;
}

function wallToInstant(wall: Wall, zone: string | null | "UTC"): number {
	if (zone === "UTC") return wall;
	if (zone === null) {
		const d = new Date(wall);
		return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
	}
	const guess = wall - offsetAt(wall, zone);
	return wall - offsetAt(guess, zone);
}

interface Stamp { wall: Wall; zone: string | null | "UTC"; date: boolean }

function parseStamp(value: string, params: Record<string, string>): Stamp | null {
	const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
	if (!m) return null;
	const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
	const date = m[4] === undefined;
	return { wall, zone: m[7] ? "UTC" : date ? null : zoneOf(params.TZID), date };
}

function parseDuration(value: string): number | null {
	const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
	if (!m) return null;
	const ms = (Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * DAY + (Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) * 1000;
	return m[1] === "-" ? 0 : ms;
}

// ─── repeating ──────────────────────────────────────────────────────────────

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

interface Rule { freq: string; interval: number; count?: number; until?: number; byDay: Array<{ n: number; day: number }>; byMonthDay: number[]; byMonth: number[]; bySetPos: number[]; weekStart: number }

/** `zone` is the event's own: repeats are counted on its clock, and an end given in UTC is put on that clock first. */
function parseRule(value: string, zone: string | null): Rule | null {
	const parts: Record<string, string> = {};
	for (const p of value.split(";")) {
		const [k, v] = p.split("=");
		if (k && v) parts[k.toUpperCase()] = v.toUpperCase();
	}
	if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(parts.FREQ ?? "")) return null;
	const numbers = (v: string | undefined) => (v ?? "").split(",").filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n !== 0);
	const until = parts.UNTIL ? parseStamp(parts.UNTIL, {}) : null;
	return {
		freq: parts.FREQ!,
		interval: Math.max(1, Number(parts.INTERVAL ?? 1) || 1),
		...(parts.COUNT ? { count: Number(parts.COUNT) || 0 } : {}),
		// a date alone covers its whole day
		...(until ? { until: until.date ? until.wall + DAY - 1 : until.zone === "UTC" ? until.wall + offsetAt(until.wall, zone) : until.wall } : {}),
		byDay: (parts.BYDAY ?? "").split(",").flatMap((d) => {
			const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d);
			return m ? [{ n: Number(m[1] ?? 0), day: WEEKDAYS.indexOf(m[2]!) }] : [];
		}),
		byMonthDay: numbers(parts.BYMONTHDAY),
		byMonth: numbers(parts.BYMONTH),
		bySetPos: numbers(parts.BYSETPOS),
		weekStart: Math.max(0, WEEKDAYS.indexOf(parts.WKST ?? "MO")),
	};
}

/** The days (UTC midnights) of one month a monthly or yearly rule names. */
function daysOfMonth(year: number, month: number, rule: Rule, own: number): number[] {
	const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const out = new Set<number>();
	if (rule.byMonthDay.length > 0) for (const d of rule.byMonthDay) { const day = d > 0 ? d : length + d + 1; if (day >= 1 && day <= length) out.add(day); }
	if (rule.byDay.length > 0) {
		const named = new Set<number>();
		for (const { n, day } of rule.byDay) {
			const matching: number[] = [];
			for (let d = 1; d <= length; d++) if (new Date(Date.UTC(year, month, d)).getUTCDay() === day) matching.push(d);
			if (n === 0) matching.forEach((d) => named.add(d));
			else { const hit = matching.at(n > 0 ? n - 1 : n); if (hit !== undefined) named.add(hit); }
		}
		if (rule.byMonthDay.length > 0) { for (const d of [...out]) if (!named.has(d)) out.delete(d); } else named.forEach((d) => out.add(d));
	}
	if (rule.byMonthDay.length === 0 && rule.byDay.length === 0 && own <= length) out.add(own);
	const sorted = [...out].sort((a, b) => a - b);
	const picked = rule.bySetPos.length > 0 ? rule.bySetPos.flatMap((p) => { const d = sorted.at(p > 0 ? p - 1 : p); return d === undefined ? [] : [d]; }) : sorted;
	return picked.map((d) => Date.UTC(year, month, d));
}

/** The wall-clock starts of a repeating event up to `limit`, the first one included. */
function occurrences(start: Wall, rule: Rule, limit: Wall): Wall[] {
	const time = start - Math.floor(start / DAY) * DAY;
	const day0 = start - time;
	const first = new Date(day0);
	const out: Wall[] = [];
	const end = Math.min(limit, rule.until ?? Infinity);
	// counted from the first even when far in the past, so COUNT stays right
	const take = (day: number): boolean => {
		const at = day + time;
		if (at < start) return true;
		if (at > end || (rule.count !== undefined && out.length >= rule.count) || out.length >= MAX_OCCURRENCES) return false;
		out.push(at);
		return true;
	};
	const inMonth = (day: number) => rule.byMonth.length === 0 || rule.byMonth.includes(new Date(day).getUTCMonth() + 1);
	if (rule.freq === "DAILY") {
		for (let day = day0; ; day += rule.interval * DAY) {
			if (day + time > end) break;
			if (!inMonth(day) || (rule.byDay.length > 0 && !rule.byDay.some((d) => d.day === new Date(day).getUTCDay()))) continue;
			if (!take(day)) break;
		}
	} else if (rule.freq === "WEEKLY") {
		const weekStart = day0 - ((first.getUTCDay() - rule.weekStart + 7) % 7) * DAY;
		const days = (rule.byDay.length > 0 ? rule.byDay.map((d) => d.day) : [first.getUTCDay()]).map((d) => (d - rule.weekStart + 7) % 7).sort((a, b) => a - b);
		weeks: for (let week = weekStart; week <= end; week += rule.interval * 7 * DAY) {
			for (const d of days) if (inMonth(week + d * DAY) && !take(week + d * DAY)) break weeks;
		}
	} else {
		const step = rule.freq === "MONTHLY" ? rule.interval : 1;
		months: for (let i = 0; i < 12 * 60; i += step) {
			const year = first.getUTCFullYear() + Math.floor((first.getUTCMonth() + i) / 12);
			const month = (first.getUTCMonth() + i) % 12;
			if (Date.UTC(year, month, 1) > end) break;
			if (rule.freq === "YEARLY") {
				if ((year - first.getUTCFullYear()) % rule.interval !== 0) continue;
				if (rule.byMonth.length > 0 ? !rule.byMonth.includes(month + 1) : month !== first.getUTCMonth()) continue;
			} else if (rule.byMonth.length > 0 && !rule.byMonth.includes(month + 1)) continue;
			for (const day of daysOfMonth(year, month, rule, first.getUTCDate())) if (!take(day)) break months;
		}
	}
	return out;
}

// ─── events ─────────────────────────────────────────────────────────────────

/** Does this text look like a calendar at all? */
export const isCalendarText = (text: string): boolean => /^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text);

/** The calendar's own name, when it says one. */
export function calendarName(text: string): string | undefined {
	for (const line of unfold(text)) {
		const p = parseLine(line);
		if (p?.name === "X-WR-CALNAME") return unescapeText(p.value).slice(0, 80) || undefined;
		if (p?.name === "BEGIN" && p.value.toUpperCase() === "VEVENT") return undefined;
	}
	return undefined;
}

/** Every event of a calendar that touches [from, to), repeats included, in order. */
export function calendarEvents(text: string, from: number, to: number): CalendarEvent[] {
	const events: Prop[][] = [];
	let current: Prop[] | null = null;
	let depth = 0;
	for (const line of unfold(text)) {
		const p = parseLine(line);
		if (!p) continue;
		if (p.name === "BEGIN") {
			if (p.value.toUpperCase() === "VEVENT") { current = []; depth = 0; } else if (current) depth++;
		} else if (p.name === "END") {
			if (p.value.toUpperCase() === "VEVENT") { if (current) events.push(current); current = null; } else if (current) depth--;
		} else if (current && depth === 0) current.push(p); // an alarm inside an event has lines of its own
	}
	const get = (props: Prop[], name: string) => props.find((p) => p.name === name);
	const uidOf = (props: Prop[]) => get(props, "UID")?.value ?? "";
	// one moved or cancelled time of a repeating event is an entry of its own, which stands in for that time
	const replaced = new Map<string, Set<number>>();
	for (const props of events) {
		const id = get(props, "RECURRENCE-ID");
		const at = id && parseStamp(id.value, id.params);
		if (at) (replaced.get(uidOf(props)) ?? replaced.set(uidOf(props), new Set()).get(uidOf(props))!).add(wallToInstant(at.wall, at.zone));
	}
	const out: CalendarEvent[] = [];
	for (const props of events) {
		if (uidOf(props).endsWith(OWN_UID)) continue;
		if (get(props, "STATUS")?.value.toUpperCase() === "CANCELLED" || get(props, "TRANSP")?.value.toUpperCase() === "TRANSPARENT") continue;
		const startProp = get(props, "DTSTART");
		const start = startProp && parseStamp(startProp.value, startProp.params);
		if (!start) continue;
		const endProp = get(props, "DTEND");
		const end = endProp ? parseStamp(endProp.value, endProp.params) : null;
		const duration = get(props, "DURATION");
		const first = wallToInstant(start.wall, start.zone);
		const length = end ? (start.date ? end.wall - start.wall : wallToInstant(end.wall, end.zone) - first) : duration ? (parseDuration(duration.value) ?? 0) : start.date ? DAY : 0;
		if (length <= 0 && !start.date) continue;
		const isException = get(props, "RECURRENCE-ID") !== undefined;
		const rule = isException ? null : parseRule(get(props, "RRULE")?.value ?? "", start.zone);
		const walls = rule ? occurrences(start.wall, rule, to + 2 * DAY) : [start.wall];
		for (const p of props) {
			if (p.name !== "RDATE" || isException) continue;
			for (const v of p.value.split(",")) { const at = parseStamp(v, p.params); if (at && !walls.includes(at.wall)) walls.push(at.wall); }
		}
		const skipped = new Set(isException ? [] : (replaced.get(uidOf(props)) ?? []));
		for (const p of props) if (p.name === "EXDATE") for (const v of p.value.split(",")) { const at = parseStamp(v, p.params); if (at) skipped.add(wallToInstant(at.wall, at.zone)); }
		const title = unescapeText(get(props, "SUMMARY")?.value ?? "") || "Busy";
		for (const wall of walls) {
			const at = wallToInstant(wall, start.zone);
			if (skipped.has(at) || at >= to || at + length <= from) continue;
			out.push({ start: at, end: at + length, title: title.slice(0, 120), ...(start.date ? { allDay: true as const } : {}) });
		}
	}
	return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

// ─── free time ──────────────────────────────────────────────────────────────

export interface TimeSpan { start: number; end: number }

/** A gap shorter than this is a walk between two lectures, not study time. */
export const SHORTEST_GAP_MS = 20 * 60_000;

/** The free parts of a window around the events that take time. */
export function freeSpans(window: TimeSpan, events: readonly CalendarEvent[], shortest = SHORTEST_GAP_MS): TimeSpan[] {
	const out: TimeSpan[] = [];
	let at = window.start;
	for (const e of [...events].filter((x) => !x.allDay && x.end > window.start && x.start < window.end).sort((a, b) => a.start - b.start)) {
		if (e.start - at >= shortest) out.push({ start: at, end: e.start });
		at = Math.max(at, e.end);
	}
	if (window.end - at >= shortest) out.push({ start: at, end: window.end });
	return out;
}

/** When to study `minutes` in the free time: the longest gaps, told in the order of the day. */
export function placeStudy(free: readonly TimeSpan[], minutes: number): TimeSpan[] {
	let left = minutes * 60_000;
	const picked: TimeSpan[] = [];
	for (const gap of [...free].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)) {
		if (left <= 0) break;
		const take = Math.min(left, gap.end - gap.start);
		picked.push({ start: gap.start, end: gap.start + take });
		left -= take;
	}
	return picked.sort((a, b) => a.start - b.start);
}

// ─── the plan as a calendar file ────────────────────────────────────────────

const escapeText = (v: string) => v.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Lines over 75 octets are folded, counted in bytes: a title may be Norwegian. */
function fold(line: string): string {
	const out: string[] = [];
	let piece = "";
	let size = 0;
	for (const c of line) {
		const bytes = new TextEncoder().encode(c).length;
		if (size + bytes > 74) { out.push(piece); piece = " "; size = 1; }
		piece += c;
		size += bytes;
	}
	out.push(piece);
	return out.join("\r\n");
}

export interface PlannedEntry { id: string; title: string; note?: string; /** A study session. */ span?: TimeSpan; /** Or a whole day: an exam, a deadline. */ date?: string }

/** The study plan as an .ics file for any calendar app. The same entry keeps its id, so importing again updates it. */
export function planToCalendar(entries: readonly PlannedEntry[], now: number): string {
	const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LearnHarness//Study plan//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Study plan"];
	for (const e of entries) {
		lines.push("BEGIN:VEVENT", `UID:${e.id}${OWN_UID}`, `DTSTAMP:${utcStamp(now)}`);
		if (e.span) lines.push(`DTSTART:${utcStamp(e.span.start)}`, `DTEND:${utcStamp(e.span.end)}`);
		else if (e.date) {
			const [y, m, d] = e.date.split("-").map(Number) as [number, number, number];
			const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, "");
			lines.push(`DTSTART;VALUE=DATE:${e.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next}`, "TRANSP:TRANSPARENT");
		}
		lines.push(`SUMMARY:${escapeText(e.title)}`);
		if (e.note) lines.push(`DESCRIPTION:${escapeText(e.note)}`);
		if (e.span) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeText(e.title)}`, "TRIGGER:-PT10M", "END:VALARM");
		lines.push("END:VEVENT");
	}
	lines.push("END:VCALENDAR");
	return `${lines.map(fold).join("\r\n")}\r\n`;
}
