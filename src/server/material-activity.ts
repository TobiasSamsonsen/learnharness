/**
 * PDF WORK IN THE BACKGROUND AGENTS DOCK (fork addition, owner 2026-12-03: "if it happens in the background, it should show
 * as a background agent"). One row per owner (a course, or a lesson with its own materials) with the first reads still
 * running or waiting (materials.ts) and the term index being built (material-digest-run.ts). END stops only the index:
 * first reads finish (owner's choice). The upstream feed (observability.ts) adds this list as one array.
 */
import { abortDigests, digestActivity } from "./material-digest-run.ts";
import { materialReadsByOwner } from "./materials.ts";
import { stores } from "./stores.ts";

export interface ActivityMaterialWork {
	/** The owner id (course or lesson): the row's id and END's target. */
	id: string;
	owner: "course" | "lesson";
	title: string;
	/** First reads running or waiting. */
	reading: number;
	/** The PDF being indexed, with its part, or null. */
	indexing: { name: string; part?: { i: number; n: number } } | null;
	/** PDFs waiting to be indexed behind it. */
	waiting: number;
	/** ms epoch: when this owner's PDF work was first seen (the dock's elapsed time). */
	startedAt: number;
	/** The row's second line, e.g. "reading 2 · indexing 3 of 14 · 2013_Eksamen TTK4100.pdf, part 2/4". */
	activity: string;
}

/** When each owner's work was first seen; forgotten once it has none. */
const firstSeen = new Map<string, number>();

/** The row's activity line (English, like the rest of the dock). Pure. */
export function materialActivityLine(reading: number, d: { current: { name: string; part?: { i: number; n: number } } | null; done: number; total: number } | undefined): string {
	const parts: string[] = [];
	if (reading > 0) parts.push(`reading ${reading}`);
	if (d && d.total > 0) {
		parts.push(`indexing ${Math.min(d.done + 1, d.total)} of ${d.total}`);
		if (d.current) parts.push(d.current.part ? `${d.current.name}, part ${d.current.part.i}/${d.current.part.n}` : d.current.name);
	}
	return parts.join(" · ");
}

/** Every owner with PDF work in progress, courses first, then by title. */
export function materialActivities(): ActivityMaterialWork[] {
	const reads = materialReadsByOwner();
	const digests = new Map(digestActivity().map((a) => [a.ownerId, a]));
	const ids = new Set([...reads.keys(), ...digests.keys()]);
	for (const id of firstSeen.keys()) if (!ids.has(id)) firstSeen.delete(id);
	const out: ActivityMaterialWork[] = [];
	for (const id of ids) {
		const course = stores.courseStore.getCourse(id);
		const chat = course ? null : stores.chatStore.getChat(id);
		if (!course && !chat) continue; // removed meanwhile
		const d = digests.get(id);
		const reading = reads.get(id) ?? 0;
		if (!firstSeen.has(id)) firstSeen.set(id, Math.min(Date.now(), d?.startedAt ?? Date.now()));
		out.push({
			id,
			owner: course ? "course" : "lesson",
			title: course?.title ?? chat?.title ?? id,
			reading,
			indexing: d?.current ?? null,
			waiting: d?.waiting ?? 0,
			startedAt: firstSeen.get(id)!,
			activity: materialActivityLine(reading, d),
		});
	}
	return out.sort((a, b) => (a.owner === b.owner ? a.title.localeCompare(b.title) : a.owner === "course" ? -1 : 1));
}

/** END on a row: stop the owner's index build and drop its waiting PDFs. False when there was none. */
export function abortMaterialActivity(ownerId: string): boolean {
	return abortDigests(ownerId);
}
