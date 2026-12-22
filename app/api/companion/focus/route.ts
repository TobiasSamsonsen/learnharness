import { getCompanionFocus, updateCompanionFocus } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json({ focus: getCompanionFocus() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
	let body: { path?: unknown; chatId?: unknown; sketchKey?: unknown; openSketch?: unknown };
	try {
		body = (await req.json()) as { path?: unknown; chatId?: unknown; sketchKey?: unknown; openSketch?: unknown };
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const targetPath = typeof body.path === "string" ? body.path.trim() : "";
	if (!targetPath.startsWith("/") || targetPath.startsWith("//") || targetPath.length > 512) {
		return Response.json({ error: "Invalid path" }, { status: 400 });
	}
	const chatId = typeof body.chatId === "string" && body.chatId.trim() ? body.chatId.trim().slice(0, 128) : undefined;
	const sketchKey = typeof body.sketchKey === "string" && body.sketchKey.trim() ? body.sketchKey.trim().slice(0, 128) : undefined;
	const openSketch = body.openSketch === true;
	const focus = updateCompanionFocus({ path: targetPath, ...(chatId ? { chatId } : {}), ...(sketchKey ? { sketchKey } : {}), ...(openSketch ? { openSketch: true } : {}) });
	return Response.json({ focus }, { headers: { "Cache-Control": "no-store" } });
}
