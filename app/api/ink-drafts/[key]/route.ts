/** The server copy of one page's UNSENT ink (owner plan, 2026-11-15): GET it after a reload that lost the browser's copy,
 *  PUT it after a pause in drawing, POST which strokes were sent, DELETE it once the page is cleared. The PUT body is the
 *  strokes JSON the client keeps locally. Every change is announced, so a second device on the same page follows. */
import { deleteInkDraft, forgetSentStrokes, INK_DRAFT_MAX_BYTES, readInkDraft, saveInkDraft } from "@/src/server";
import { emit, parseSketchPayload, newSketchId, SKETCH_MAX_STROKES } from "@/src/core";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ key: string }> };
const KEY = /^[A-Za-z0-9_-]{1,128}$/;
const STROKE_KEY = /^[a-z0-9-]{1,40}$/;

const clientOf = (req: Request): { clientId?: string } => {
	const clientId = req.headers.get("x-lh-client-id")?.trim().slice(0, 64);
	return clientId ? { clientId } : {};
};

export async function GET(_req: Request, { params }: Ctx) {
	const { key } = await params;
	if (!KEY.test(key)) return Response.json({ error: "Invalid key" }, { status: 400 });
	const body = readInkDraft(key);
	if (body === null) return Response.json({ error: "No draft" }, { status: 404 });
	return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

export async function PUT(req: Request, { params }: Ctx) {
	const { key } = await params;
	if (!KEY.test(key)) return Response.json({ error: "Invalid key" }, { status: 400 });
	const text = await req.text();
	if (text.length > INK_DRAFT_MAX_BYTES) return Response.json({ error: "Draft too large" }, { status: 413 });
	try {
		// the same validation a submit gets: a damaged draft is refused, never stored
		parseSketchPayload({ id: newSketchId(), producer: "web-canvas", strokes: JSON.parse(text) });
		saveInkDraft(key, text);
		emit("ink-draft-changed", { key, ...clientOf(req) });
	} catch {
		return Response.json({ error: "Invalid draft" }, { status: 400 });
	}
	return new Response(null, { status: 204 });
}

/** The page was sent: `{ sent: strokeKey[] }`. Strokes drawn since then stay in the draft. */
export async function POST(req: Request, { params }: Ctx) {
	const { key } = await params;
	if (!KEY.test(key)) return Response.json({ error: "Invalid key" }, { status: 400 });
	const sent = ((await req.json().catch(() => null)) as { sent?: unknown } | null)?.sent;
	if (!Array.isArray(sent) || sent.length > SKETCH_MAX_STROKES || !sent.every((k): k is string => typeof k === "string" && STROKE_KEY.test(k))) {
		return Response.json({ error: "Invalid stroke list" }, { status: 400 });
	}
	forgetSentStrokes(key, sent);
	emit("ink-draft-changed", { key, sent, ...clientOf(req) });
	return new Response(null, { status: 204 });
}

export async function DELETE(req: Request, { params }: Ctx) {
	const { key } = await params;
	if (!KEY.test(key)) return Response.json({ error: "Invalid key" }, { status: 400 });
	deleteInkDraft(key);
	emit("ink-draft-changed", { key, deleted: true, ...clientOf(req) });
	return new Response(null, { status: 204 });
}
