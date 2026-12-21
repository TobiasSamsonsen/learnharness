/**
 * COLOR ROLES (UI overhaul, 2026-12-22, docs/ui-overhaul-plan.md 1.1): the
 * Material 3 roles worked out from a theme's twelve colors. Pure and
 * browser-safe; themes.ts turns the result into CSS variables, so first
 * paint, the live provider and plugins all read the same values.
 *
 * The maths runs in OKLCH, where one lightness step looks the same in every
 * hue. Every text role reaches 4.5:1 on the surface it is meant for: a color
 * that falls short is moved in lightness only, in small steps, so a theme
 * keeps its hue and any color that already reads well stays exactly as is.
 */

import type { ThemeChrome, ThemeColors, ThemeMode } from "./themes.ts";

/** Lightness 0-1, chroma from 0, hue in degrees. */
export interface Oklch {
	l: number;
	c: number;
	h: number;
}

/** The contrast body text needs (WCAG AA). */
export const TEXT_CONTRAST = 4.5;

function channels(hex: string): [number, number, number] {
	const full = hex.length === 4 ? hex.slice(1).split("").map((c) => c + c).join("") : hex.slice(1);
	return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255];
}

const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** A #hex color in OKLCH (Ottosson's matrices). */
export function hexToOklch(hex: string): Oklch {
	const [r, g, b] = channels(hex).map(toLinear) as [number, number, number];
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	const h = (Math.atan2(B, A) * 180) / Math.PI;
	return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

function oklchToLinear({ l, c, h }: Oklch): [number, number, number] {
	const A = c * Math.cos((h * Math.PI) / 180);
	const B = c * Math.sin((h * Math.PI) / 180);
	const L = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
	const M = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
	const S = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
	return [
		4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
		-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
		-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
	];
}

/** OKLCH as #rrggbb. A color the screen cannot show loses chroma, never hue or lightness. */
export function oklchToHex(color: Oklch): string {
	const l = Math.min(1, Math.max(0, color.l));
	let c = Math.max(0, color.c);
	let rgb = oklchToLinear({ l, c, h: color.h });
	while (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) {
		c = Math.max(0, c - 0.004);
		rgb = oklchToLinear({ l, c, h: color.h });
	}
	return `#${rgb
		.map((v) => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0"))
		.join("")}`;
}

function relativeLuminance(hex: string): number {
	const [r, g, b] = channels(hex).map(toLinear) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast of two #hex colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
	const x = relativeLuminance(a);
	const y = relativeLuminance(b);
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `from` moved `t` (0-1) of the way to `to`, in OKLab. */
export function mixHex(from: string, to: string, t: number): string {
	const a = hexToOklch(from);
	const b = hexToOklch(to);
	const at = (o: Oklch, f: (r: number) => number) => o.c * f((o.h * Math.PI) / 180);
	const A = at(a, Math.cos) * (1 - t) + at(b, Math.cos) * t;
	const B = at(a, Math.sin) * (1 - t) + at(b, Math.sin) * t;
	return oklchToHex({ l: a.l * (1 - t) + b.l * t, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180) / Math.PI });
}

/** `color` as it is when it reads on every one of `surfaces`; else the nearest lightness that does (black or white at
 *  the very end). The direction is away from the surfaces. */
export function readableOn(color: string, surfaces: readonly string[], ratio = TEXT_CONTRAST): string {
	const reads = (hex: string) => surfaces.every((s) => contrastRatio(hex, s) >= ratio);
	if (reads(color)) return color;
	const base = hexToOklch(color);
	const mean = surfaces.reduce((sum, s) => sum + hexToOklch(s).l, 0) / Math.max(1, surfaces.length);
	const step = mean < 0.6 ? 0.01 : -0.01;
	for (let l = base.l; l >= 0 && l <= 1; l += step) {
		const next = oklchToHex({ ...base, l });
		if (reads(next)) return next;
	}
	return step > 0 ? "#ffffff" : "#000000";
}

/** One accent and what sits on it. */
interface Family {
	base: string;
	on: string;
	container: string;
	onContainer: string;
	/** The accent as text or an icon on the page and its cards. */
	text: string;
}

function family(base: string, mode: ThemeMode, surfaces: readonly string[], cardLightness: number, on?: string): Family {
	const { c, h } = hexToOklch(base);
	const dark = oklchToHex({ l: 0.2, c: Math.min(c, 0.05), h });
	const light = "#ffffff";
	const preferred = on ?? (mode === "light" && contrastRatio(light, base) >= TEXT_CONTRAST ? light : undefined);
	const label = preferred && contrastRatio(preferred, base) >= TEXT_CONTRAST
		? preferred
		: contrastRatio(dark, base) >= contrastRatio(light, base) ? dark : light;
	// a mid-tone accent on which neither ink reads moves away from the ink
	const fill = readableOn(base, [label]);
	const container = mode === "dark"
		? oklchToHex({ l: Math.max(0.36, cardLightness + 0.1), c: Math.min(c, 0.07), h })
		: oklchToHex({ l: 0.9, c: Math.min(c, 0.06), h });
	const onContainer = readableOn(oklchToHex({ l: mode === "dark" ? 0.92 : 0.34, c: Math.min(c, 0.09), h }), [container]);
	return { base: fill, on: label, container, onContainer, text: readableOn(base, surfaces) };
}

/** The hue of practice (a coral) and of reviews (the sky blue "due" has always worn). */
const PRACTICE_HUE = 45;
const REVIEW_HUE = 238;

/** Turn `hue` 40 degrees away when the theme's own accent sits within 25 of it, so the two never look alike. */
export function clearOf(hue: number, primary: Oklch): number {
	if (primary.c < 0.03) return hue;
	const d = ((hue - primary.h + 540) % 360) - 180;
	return Math.abs(d) >= 25 ? hue : (primary.h + (d < 0 ? -40 : 40) + 360) % 360;
}

/** The Material 3 roles as CSS variables (`--m3-*`). */
export function deriveRoles(c: ThemeColors, mode: ThemeMode, chrome?: ThemeChrome): Record<string, string> {
	const low = c.surface;
	const container = mixHex(c.surface, c.text, 0.05);
	const high = mixHex(c.surface, c.text, 0.11);
	const highest = mixHex(c.surface, c.text, 0.17);
	const page = [c.background, low, container];
	const card = hexToOklch(c.surface).l;
	const primary = chrome?.primary ?? c.accent;
	const tone = (h: number) => oklchToHex(mode === "dark" ? { l: 0.8, c: 0.1, h } : { l: 0.52, c: 0.12, h });
	const own = hexToOklch(primary);
	const families: Record<string, Family> = {
		primary: family(primary, mode, page, card, chrome?.primaryForeground),
		practice: family(tone(clearOf(PRACTICE_HUE, own)), mode, page, card),
		review: family(tone(clearOf(REVIEW_HUE, own)), mode, page, card),
		success: family(c.success, mode, page, card),
		error: family(c.error, mode, page, card),
	};
	const out: Record<string, string> = {
		"--m3-surface": c.background,
		"--m3-surface-container-low": low,
		"--m3-surface-container": container,
		"--m3-surface-container-high": high,
		"--m3-surface-container-highest": highest,
		"--m3-on-surface": c.text,
		"--m3-on-surface-variant": readableOn(c.textMuted, page),
		"--m3-outline": c.border,
		"--m3-outline-variant": mixHex(c.border, c.surface, 0.5),
	};
	for (const [name, f] of Object.entries(families)) {
		out[`--m3-${name}`] = f.base;
		out[`--m3-on-${name}`] = f.on;
		out[`--m3-${name}-container`] = f.container;
		out[`--m3-on-${name}-container`] = f.onContainer;
		out[`--m3-${name}-text`] = f.text;
	}
	return out;
}
