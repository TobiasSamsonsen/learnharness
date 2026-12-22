/**
 * The ending of a course session (src/server/courses.ts sessionResult; owner, 2026-12-22): the page that opens when it
 * finishes and the card at the end of its conversation.
 *
 *   GET → SessionResult (core/contracts/course.ts)
 *   404 when the chat is not a session of an existing course.
 */
import { sessionResult } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const result = sessionResult(id);
	if (!result) return Response.json({ error: "Not a course session" }, { status: 404 });
	return Response.json(result);
}
