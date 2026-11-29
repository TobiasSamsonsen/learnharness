/**
 * Ends the Claude CLI processes the server keeps between turns (fork addition, 2026-11-29). The Android app's "Sign in again"
 * popup calls this after a new sign-in: a kept process still holds the old, expired login.
 *
 *   DELETE → { killed: number }
 *
 * Behind the same token gate as every other /api route.
 */
import { killLiveProcesses } from "@/src/server";

export const dynamic = "force-dynamic";

export async function DELETE() {
	return Response.json({ killed: killLiveProcesses() });
}
