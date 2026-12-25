import { blockLayout, type LabelMeasure, type LayoutNode, type PlanLayout } from "@/components/plan-layout";

/**
 * Plan labels measured in the font that really draws them, for usePlanLayout (plan-block.tsx).
 *
 * A session can hold dozens of plan blocks, most with the same steps, and each asks several times: at mount, on the next
 * frame, when the fonts are ready. Every answer therefore stays, under the font it was measured in, until a font arrives.
 * What is missing is asked for in one go: all texts are written first and read after, so the browser lays the page out
 * twice for a plan and not once per label.
 */
interface Answers {
	widths: Map<string, number>;
	breaks: Map<string, string[]>;
	layouts: Map<string, PlanLayout>;
}
const byFont = new Map<string, Answers>();
const MAX_LAYOUTS = 300;
const heard = new WeakSet<FontFaceSet>();

/** Forget everything when a font has loaded: it can change a title's width and leave every key as it was. */
function hearFonts(): void {
	const fonts = document.fonts;
	if (!fonts || heard.has(fonts)) return;
	heard.add(fonts);
	fonts.addEventListener("loadingdone", () => byFont.clear());
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const HANGUL = /\p{Script=Hangul}/u;

/** The lines the browser itself broke `title` into, read back from where
 *  each grapheme landed: a grapheme on a new row starts a new line. The
 *  breaker never splits words or hyphenates (CSS on the element), so this
 *  is the browser's word-level line breaking, every script's rules
 *  included. */
function linesOf(text: ChildNode | null, title: string): string[] {
	if (!text) return [""];
	const range = document.createRange();
	range.selectNodeContents(text);
	const rows = [...range.getClientRects()].filter((r) => r.width > 0);
	if (rows.every((r) => Math.abs(r.top - rows[0]!.top) <= r.height / 2)) return [title.trim()];
	const lines: string[] = [];
	let line = "";
	let top: number | null = null;
	for (const { segment, index } of graphemes.segment(title)) {
		range.setStart(text, index);
		range.setEnd(text, index + segment.length);
		const rect = [...range.getClientRects()].find((r) => r.width > 0);
		if (rect && top !== null && Math.abs(rect.top - top) > rect.height / 2) {
			lines.push(line.trim());
			line = "";
		}
		if (rect) top = rect.top;
		line += segment;
	}
	lines.push(line.trim());
	const kept = lines.filter((l) => l !== "");
	return kept.length > 0 ? kept : [""];
}

function breakAll(box: HTMLDivElement, titles: readonly string[], maxWidth: number, breaks: Map<string, string[]>): void {
	const missing = [...new Set(titles)].filter((title) => !breaks.has(`${maxWidth}\n${title}`));
	if (missing.length === 0) return;
	const cells = missing.map((title) => {
		const cell = document.createElement("div");
		cell.style.width = "max-content";
		cell.style.maxWidth = `${maxWidth}px`;
		// Korean separates words with spaces, but browsers break Hangul between
		// any two syllables by default; keep-all keeps its words whole. Chinese
		// and Japanese have no spaces and break between characters by their own
		// rules, so they keep the default.
		cell.style.wordBreak = HANGUL.test(title) ? "keep-all" : "normal";
		cell.textContent = title;
		return cell;
	});
	box.replaceChildren(...cells);
	missing.forEach((title, i) => breaks.set(`${maxWidth}\n${title}`, linesOf(cells[i]!.firstChild, title)));
	box.replaceChildren();
}

function widthAll(el: SVGTextElement, texts: readonly string[], widths: Map<string, number>): void {
	const missing = [...new Set(texts)].filter((text) => !widths.has(text));
	if (missing.length === 0) return;
	const probes = missing.map((text) => {
		const probe = el.cloneNode(false) as SVGTextElement;
		probe.textContent = text;
		return probe;
	});
	el.after(...probes);
	missing.forEach((text, i) => widths.set(text, probes[i]!.getComputedTextLength()));
	for (const probe of probes) probe.remove();
}

/**
 * The plan's layout with its labels as `el` (SVG text, for widths) and `box` (HTML, for line breaks) draw them. `key` names
 * the nodes and edges; `sample` is the width of a fixed text, which tells two fonts of one name apart. The same plan in the
 * same font gives the same object back.
 */
export function measuredPlanLayout(key: string, nodes: readonly LayoutNode[], edges: ReadonlyArray<{ from: string; to: string }>, el: SVGTextElement, box: HTMLDivElement, sample: number): PlanLayout {
	hearFonts();
	const style = getComputedStyle(el);
	const font = [style.font, style.fontFamily, style.fontSize, style.fontWeight, style.letterSpacing, style.fontFeatureSettings, style.fontVariationSettings, window.devicePixelRatio, sample].join("|");
	let answers = byFont.get(font);
	if (!answers) byFont.set(font, answers = { widths: new Map(), breaks: new Map(), layouts: new Map() });
	const { widths, breaks, layouts } = answers;
	const known = layouts.get(key);
	if (known) return known;
	const measure: LabelMeasure = {
		fontSize: parseFloat(style.fontSize),
		prepare(titles, notes, maxWidth) {
			breakAll(box, titles, maxWidth, breaks);
			widthAll(el, [...titles.flatMap((title) => breaks.get(`${maxWidth}\n${title}`)!), ...notes], widths);
		},
		width(text) {
			if (!widths.has(text)) widthAll(el, [text], widths);
			return widths.get(text)!;
		},
		lines(title, maxWidth) {
			breakAll(box, [title], maxWidth, breaks);
			return breaks.get(`${maxWidth}\n${title}`)!;
		},
	};
	const layout = blockLayout(nodes, edges, measure);
	if (layouts.size >= MAX_LAYOUTS) layouts.clear();
	layouts.set(key, layout);
	return layout;
}
