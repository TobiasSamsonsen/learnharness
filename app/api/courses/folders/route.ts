/**
 * Course folders (src/server/courses.ts changeCourseFolders, owner 2026-11-14): a folder is a name on each course, so
 * these actions rewrite that name or archive state on every course in the folder.
 *
 *   POST { action: "rename", from, to } → { changed }: every course in `from` moves to `to`, merging into a folder of
 *        that name that already exists
 *   POST { action: "remove", name }     → { changed }: its courses leave the folder; no course is deleted
 *   POST { action: "archive", name }    → { changed }: every active course in the folder is archived
 *   POST { action: "unarchive", name }  → { changed }: every archived course in the folder is restored
 *   400 on a bad body or a name that is not 1 to 60 characters.
 */
import { changeCourseFolders } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { action?: unknown; from?: unknown; to?: unknown; name?: unknown } | null;
	let result;
	if (body?.action === "rename" && typeof body.from === "string" && typeof body.to === "string") {
		result = changeCourseFolders({ action: "rename", from: body.from, to: body.to });
	} else if (body?.action === "remove" && typeof body.name === "string") {
		result = changeCourseFolders({ action: "remove", name: body.name });
	} else if (body?.action === "archive" && typeof body.name === "string") {
		result = changeCourseFolders({ action: "archive", name: body.name });
	} else if (body?.action === "unarchive" && typeof body.name === "string") {
		result = changeCourseFolders({ action: "unarchive", name: body.name });
	} else {
		return Response.json({ error: 'Body must be {action:"rename",from,to}, {action:"remove",name}, {action:"archive",name}, or {action:"unarchive",name}' }, { status: 400 });
	}
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}
