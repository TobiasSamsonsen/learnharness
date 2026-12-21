/**
 * The Default theme lives in three places: src/core/themes.ts, the literals of app/globals.css (the first frame before any
 * inline style) and the Electron preset list (the window before the page). They must say the same.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { BUILTIN_THEMES, DEFAULT_THEME, themeVars } from "../src/core/themes.ts";

const css = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf-8");
const root = css.slice(css.indexOf(":root,\n.dark {") === -1 ? css.indexOf(":root,\r\n.dark {") : css.indexOf(":root,\n.dark {"));
const literal = (name: string) => new RegExp(`\\n\\s*${name}: (#[0-9a-f]{6});`, "i").exec(root)?.[1]?.toLowerCase();

describe("theme agreement", () => {
	it("globals.css carries the Default theme's exact values", () => {
		for (const [name, value] of Object.entries(themeVars(DEFAULT_THEME.colors, DEFAULT_THEME.mode, DEFAULT_THEME.chrome))) {
			assert.equal(literal(name), value.toLowerCase(), name);
		}
	});
	it("Electron knows every preset's mode and background", () => {
		const { PRESET_APPEARANCE } = createRequire(import.meta.url)("../electron/appearance-chrome.cjs") as { PRESET_APPEARANCE: Record<string, unknown> };
		assert.deepEqual(PRESET_APPEARANCE, Object.fromEntries(BUILTIN_THEMES.map((t) => [t.id, { mode: t.mode, background: t.colors.background }])));
	});
});
