/**
 * Setting up GitHub sync (owner, 2026-12-26; src/server/sync/setup.ts).
 *
 *   POST { action: "compare" }  → { comparison, error }: this device and the repo, item by item. Changes nothing.
 *   POST { action: "run", mode, choices, fingerprint }
 *                               → { status, changed, error }: carries out the choice on exactly the versions that
 *                                 were compared; `changed` means a side had moved on and nothing was done.
 *   anything else               → 400.
 */
import { getSyncService } from "@/src/server";
import type { SetupChoice } from "@/src/core";

export const dynamic = "force-dynamic";

const CHOICES = new Set(["device", "repo", "send", "leave"]);

function choicesOf(v: unknown): Record<string, SetupChoice> | null {
	if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
	const entries = Object.entries(v);
	return entries.every(([, c]) => typeof c === "string" && CHOICES.has(c)) ? (Object.fromEntries(entries) as Record<string, SetupChoice>) : null;
}

export async function POST(req: Request) {
	const body = (await req.json().catch(() => null)) as { action?: unknown; mode?: unknown; choices?: unknown; fingerprint?: unknown } | null;
	if (body?.action === "compare") return Response.json(await getSyncService().compare());
	const choices = choicesOf(body?.choices);
	if (body?.action !== "run" || (body.mode !== "repo" && body.mode !== "combine") || !choices || typeof body.fingerprint !== "string") {
		return Response.json({ error: "Body must be {action: \"compare\"} or {action: \"run\", mode, choices, fingerprint}" }, { status: 400 });
	}
	return Response.json(await getSyncService().setUp(body.mode, choices, body.fingerprint));
}
