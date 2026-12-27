"use client";

import { createContext } from "react";
import type { SketchReadings } from "@/components/artifacts/read-sketch-card";
import type { PluginSurfaceTarget } from "@/src/core";

// In a file of its own, not in chat.tsx: the cards that read it are reachable from the root layout, and through chat.tsx
// every page would load the whole session screen.
/**
 * Server-sync channel for artifact renderers: the CENTRAL jobs poll in Chat
 * calls syncFromServer() when a background job settles — the wake turn's
 * steer + response are already persisted by then, so fresh messages replace
 * local state in one pull. sendText feeds the demo error-fix loop.
 * (contracts.ts "THE ASYNC PROTOCOL" §4.)
 */
export const ChatActionsContext = createContext<{
	chatId: string;
	syncFromServer: () => Promise<void>;
	/** Send a user message into the session (demo error-fix loop, W6). */
	sendText: (text: string) => void;
	/** Opens the model setup dialog (BYOK, 2026-09-22): refused job cards
	 *  deep-link into the same SetupDialog the send interception uses. */
	openSetup: () => void;
	/** The read-back card's dispute (Android plan M2): whether this
	 *  reading may be disputed right now, and the send. "available" only on
	 *  the newest reading of a sketch while idle with no question waiting. */
	sketchDispute?: {
		state: (sketchId: string, toolCallId: string) => "available" | "disputed" | "none";
		/** Is this call the newest reading of its sketch? (An older reading's
		 *  doubts are history, not a request.) */
		isNewest: (sketchId: string, toolCallId: string) => boolean;
		send: (sketchId: string, text?: string) => void;
		};
		/** Which sketches an answer or thinking card shows: their readings render inside that card (owner, 2026-10-29). */
		sketchReadings?: SketchReadings;
		/** This session's page, for a card that can move into the right panel (a demo). */
		surfaceTarget?: PluginSurfaceTarget;
		} | null>(null);
