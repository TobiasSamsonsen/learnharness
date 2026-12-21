/**
 * color-roles: the Material 3 roles every theme gets (docs/ui-overhaul-plan.md 1.1). Pure maths, no DOM.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clearOf, contrastRatio, deriveRoles, hexToOklch, mixHex, oklchToHex, readableOn } from "../src/core/color-roles.ts";
import { BUILTIN_THEMES, DEFAULT_THEME, themeVars } from "../src/core/themes.ts";

const ACCENTS = ["primary", "practice", "review", "success", "error"];

describe("the color maths", () => {
	it("goes to OKLCH and back without moving a color", () => {
		for (const hex of ["#151210", "#e0b45a", "#8839ef", "#ffffff", "#000000", "#22c55e"]) assert.equal(oklchToHex(hexToOklch(hex)), hex);
	});
	it("knows the ends of the contrast scale", () => {
		assert.equal(contrastRatio("#000000", "#ffffff"), 21);
		assert.equal(contrastRatio("#abcdef", "#abcdef"), 1);
	});
	it("mixes from one end to the other", () => {
		assert.equal(mixHex("#151210", "#ece5da", 0), "#151210");
		assert.equal(mixHex("#151210", "#ece5da", 1), "#ece5da");
	});
	it("leaves a color that reads, and moves one that does not", () => {
		assert.equal(readableOn("#ece5da", ["#151210"]), "#ece5da");
		const moved = readableOn("#565c64", ["#1e222a"]);
		assert.notEqual(moved, "#565c64");
		assert.ok(contrastRatio(moved, "#1e222a") >= 4.5);
	});
	it("turns practice and review away from a theme accent of the same hue", () => {
		assert.equal(clearOf(45, { l: 0.7, c: 0.15, h: 200 }), 45);
		assert.ok(Math.abs(clearOf(45, { l: 0.7, c: 0.15, h: 50 }) - 50) >= 39);
		assert.equal(clearOf(45, { l: 0.7, c: 0.01, h: 50 }), 45, "a gray accent has no hue to collide with");
	});
});

describe("every built-in theme", () => {
	for (const theme of BUILTIN_THEMES) {
		it(`${theme.id}: text reads on every surface and every accent`, () => {
			const r = deriveRoles(theme.colors, theme.mode, theme.chrome);
			const at = (name: string) => r[`--m3-${name}`]!;
			const reads = (ink: string, on: string) => assert.ok(contrastRatio(at(ink), at(on)) >= 4.5, `${ink} on ${on}: ${contrastRatio(at(ink), at(on)).toFixed(2)}`);
			for (const a of ACCENTS) {
				reads(`on-${a}`, a);
				reads(`on-${a}-container`, `${a}-container`);
				for (const s of ["surface", "surface-container-low", "surface-container"]) reads(`${a}-text`, s);
			}
			for (const s of ["surface", "surface-container-low", "surface-container"]) { reads("on-surface-variant", s); reads("on-surface", s); }
			assert.ok(Object.values(r).every((v) => /^#[0-9a-f]{6}$/i.test(v)));
		});
	}
	it("the theme's own accent is the main button, untouched", () => {
		for (const theme of BUILTIN_THEMES) {
			const vars = themeVars(theme.colors, theme.mode, theme.chrome);
			const wanted = theme.chrome?.primary ?? theme.colors.accent;
			const d = Math.abs(hexToOklch(vars["--primary"]!).h - hexToOklch(wanted).h);
			assert.ok(Math.min(d, 360 - d) < 3, `${theme.id} keeps its hue`);
		}
		assert.equal(themeVars(DEFAULT_THEME.colors, "dark", DEFAULT_THEME.chrome)["--primary"], "#e0b45a");
	});
});
