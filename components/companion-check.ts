import type { CompanionMark } from "@/src/core";
import { useCompanion } from "@/components/companion-provider";
import { useOptionalServerEvent } from "@/components/server-events";
import { adoptRemoteDraft, hasNewInk, pagePayload, readInk, readKept, sendPage, uploadInk } from "@/components/sketch/ink-memory";
import type { SketchPayload } from "@/src/core";

/**
 * ONE CHECK FROM TWO DEVICES (owner, 2026-12-22, G7): Check on the connected tablet sends the computer's typed lines and the
 * drawing together. The tablet saves its last strokes and asks; the computer that has the problem open takes the check over,
 * reads the drawing and sends everything. When none does, the tablet sends its drawing alone. A claim that comes too late is
 * refused by the server, so nothing goes out twice.
 */

const post = async (body: unknown) => {
	const res = await fetch("/api/companion/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	return (await res.json()) as { claimed?: boolean; ok?: boolean };
};

/** The tablet: does the computer take this check over? */
export async function askComputerToCheck(key: string, mark: CompanionMark): Promise<boolean> {
	try {
		await uploadInk(key);
		return (await post({ key, mark })).claimed === true;
	} catch {
		return false;
	}
}

/** The computer: take over checks for this problem. `send` is the page's own send. */
export function useTakeOverCheck(key: string, ready: boolean, send: (mark: CompanionMark, sketch?: SketchPayload, onAccepted?: () => void) => Promise<boolean>): void {
	const { tablet } = useCompanion();
	useOptionalServerEvent("companion-check", (e) => {
		if (tablet || !ready || e.key !== key) return;
		void (async () => {
			if (!(await post({ claim: e.id })).ok) return;
			await adoptRemoteDraft(key);
			const state = readInk(key);
			if (!hasNewInk(state)) return void (await send(e.mark));
			const payload = pagePayload(readKept(key), state.strokes, "web-canvas", state.thawed !== undefined);
			await sendPage(key, payload, state.strokes, (accepted) => send(e.mark, payload, accepted));
		})().catch((err) => console.error("[companion] the check could not be sent:", err));
	});
}
