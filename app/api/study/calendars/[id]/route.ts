/** PATCH { off?, name? } → the calendar; DELETE → { ok }: it and what was read from it are removed from this device. */
import { changeCalendar, removeCalendar } from "@/src/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => null)) as { off?: unknown; name?: unknown } | null;
	const result = changeCalendar(id, { ...(typeof body?.off === "boolean" ? { off: body.off } : {}), ...(typeof body?.name === "string" ? { name: body.name } : {}) });
	return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: result.status });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	return removeCalendar(id) ? Response.json({ ok: true }) : Response.json({ error: "Unknown calendar" }, { status: 404 });
}
