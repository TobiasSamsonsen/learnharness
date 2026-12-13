/**
 * GET /api/settings — THE user settings record (settings-storage wave,
 * 2026-09-19): the whole delta record at data/settings.json (config.
 * SETTINGS_FILE, via the SettingsStore port). Non-secret by construction —
 * secrets live in auth.json / .env.local and never enter this record.
 *
 *   GET → 200 {settings} (the sanitized delta record — absent keys mean
 *         "factory default", never guessed server-side) or 200
 *         {settings: null} on first boot.
 *
 * Section writes go through PUT /api/settings/[section]; the chat defaults
 * also remain writable via the legacy /api/settings/defaults alias.
 * Resolution to concrete values is the client's/core's job
 * (core/settings-resolution.ts resolveSettings — browser-safe). The response
 * also carries a non-persisted dictationEngine selection: the saved engine,
 * then the fork's older general.dictationEngine, then local Whisper.
 */

import { readSettingsSnapshot, fileAccessConfigurationError } from "@/src/server";
import { selectedDictationEngine } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET() {
	const fileAccessError = fileAccessConfigurationError();
	const { settings, dictationRoutingValid } = readSettingsSnapshot();
	// Runtime selection, not part of the saved record (fork: never null —
	// local Whisper is the default). Reconfirmed by the recorder before it
	// captures any audio.
	const dictationEngine = dictationRoutingValid
		? selectedDictationEngine(settings?.dictation?.engine, settings?.general?.dictationEngine)
		: undefined;
	return Response.json({ settings, dictationEngine, ...(fileAccessError ? { fileAccessError } : {}) }, { headers: { "Cache-Control": "no-store" } });
}
