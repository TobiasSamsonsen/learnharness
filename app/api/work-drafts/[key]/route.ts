/** The server copy of the work typed on one problem and not sent yet (src/store/work-drafts.ts): GET it when this browser has
 *  none, PUT `{ text }` after a pause in the typing. An empty text removes it. */
import { deleteWorkDraft, readWorkDraft, saveWorkDraft, WORK_DRAFT_MAX_CHARS } from "@/src/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ key: string }> };
const KEY_MAX = 256;
const valid = (key: string): boolean => key.length > 0 && key.length <= KEY_MAX;

export async function GET(_req: Request, { params }: Ctx) {
	const { key } = await params;
	if (!valid(key)) return Response.json({ error: "Invalid key" }, { status: 400 });
	return Response.json({ text: readWorkDraft(key) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: Request, { params }: Ctx) {
	const { key } = await params;
	if (!valid(key)) return Response.json({ error: "Invalid key" }, { status: 400 });
	const text = ((await req.json().catch(() => null)) as { text?: unknown } | null)?.text;
	if (typeof text !== "string") return Response.json({ error: "Invalid draft" }, { status: 400 });
	if (text.length > WORK_DRAFT_MAX_CHARS) return Response.json({ error: "Draft too large" }, { status: 413 });
	if (text === "") deleteWorkDraft(key);
	else saveWorkDraft(key, text);
	return new Response(null, { status: 204 });
}
