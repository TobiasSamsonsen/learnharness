/** The sources this session can open beside the chat: its course's and its own (docs/student-tools.md 5). */
import { sessionSources } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const sources = sessionSources((await params).id);
	return sources ? Response.json({ sources }) : Response.json({ error: "Unknown session" }, { status: 404 });
}
