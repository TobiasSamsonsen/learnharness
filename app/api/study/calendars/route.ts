/**
 * The calendars the plan works around (docs/student-tools.md 3). An address is a key to its calendar, so no reply carries one.
 *
 *   POST { url, name? } or { text, name? } → the calendar: add one by its iCal address, or from an .ics file
 *   PUT → { calendars }: read the linked ones again now
 */
import { addCalendar, listCalendars, refreshCalendars } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { url?: unknown; text?: unknown; name?: unknown } | null;
	const result = await addCalendar(body ?? {});
	return result.ok ? Response.json(result.value, { status: 201 }) : Response.json({ error: result.error }, { status: result.status });
}

export async function PUT() {
	await refreshCalendars({ all: true });
	return Response.json({ calendars: listCalendars() });
}
