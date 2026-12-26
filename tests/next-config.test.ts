/** The dev server must not keep Turbopack's cache on disk: a restart then sends every page into an endless reload loop
 *  (vercel/next.js#100267; it cost several debugging sessions). See docs/development.md "Reload loop". */
import assert from "node:assert/strict";
import { it } from "node:test";
import nextConfig from "../next.config.ts";

it("next dev keeps no Turbopack cache on disk", () => {
	assert.equal(nextConfig.experimental?.turbopackFileSystemCacheForDev, false);
});

it("production server loads route entries lazily instead of preloading all entries on start", () => {
	assert.equal(nextConfig.experimental?.preloadEntriesOnStart, false);
});
