/**
 * Displayed Markdown as HAST, and the linear emphasis strip (ported 2026-12-03 from YasushikoX/learnharness b6952958,
 * core/speech-text.ts, which also verbalises math for speech; only the parts core/visible-text.ts needs are kept here).
 * The same CommonMark/GFM/math + raw HTML + sanitisation pipeline the chat renderer uses. Pure, no DOM.
 */
import type { Element, ElementContent, Root, RootContent } from "hast";
import { raw } from "hast-util-raw";
import { defaultSchema, sanitize, type Schema } from "hast-util-sanitize";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { mathFromMarkdown } from "mdast-util-math";
import { toHast } from "mdast-util-to-hast";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { math } from "micromark-extension-math";
import { repairMathForDisplay, transformMathDelimiters } from "./math-delims.ts";

// default plus `tel:` links and code `metastring`, as in Streamdown's
// `defaultRehypePlugins.sanitize`), also stripping `<style>` bodies so CSS text is
// never read aloud. Kept a copy so this module stays free of React; the test
// `tests/speech-text.test.ts` fails when it drifts from the renderer's schema.
export const SPEECH_SANITIZE_SCHEMA: Schema = {
	...defaultSchema,
	protocols: { ...defaultSchema.protocols, href: [...(defaultSchema.protocols?.href ?? []), "tel"] },
	attributes: { ...defaultSchema.attributes, code: [...(defaultSchema.attributes?.code ?? []), "metastring"] },
	strip: [...(defaultSchema.strip ?? ["script"]), "style"],
};

// Structural GFM extensions (tables, footnotes, task lists) plus math.
// Micromark's attention/strikethrough/autolink-literal tokenizers have
// quadratic worst cases on repeated `*`/`_`/`~`; emphasis is stripped in a
// dedicated linear pass over prose text nodes instead.
const MD_EXTENSIONS = [
	gfmTable(),
	gfmFootnote(),
	gfmTaskListItem(),
	math({ singleDollarTextMath: true }),
	{ disable: { null: ["attention"] } },
];
const MDAST_EXTENSIONS = [
	gfmTableFromMarkdown(),
	gfmFootnoteFromMarkdown(),
	gfmTaskListItemFromMarkdown(),
	mathFromMarkdown(),
];

// ─── English LaTeX verbalization ─────────────────────────────────────────────

export function stripLinearEmphasis(text: string, opts: { unicodeWords?: boolean } = {}): string {
	const unicode = opts.unicodeWords === true;
	let result = stripPairedDouble(text, "*", false, unicode);
	result = stripPairedDouble(result, "_", true, unicode);
	result = stripPairedDouble(result, "~", false, unicode);
	result = stripPairedSingle(result, "*", false, unicode);
	result = stripPairedSingle(result, "_", true, unicode);
	return result;
}

function isWordChar(ch: string | undefined, unicode = false): boolean {
	return ch !== undefined && (unicode ? /[\p{L}\p{N}\p{M}_]/u : /[A-Za-z0-9_]/).test(ch);
}

function stripPairedDouble(text: string, marker: string, respectWordBoundary: boolean, unicode = false): string {
	const drop = new Uint8Array(text.length);
	const stack: number[] = [];
	let i = 0;
	while (i < text.length - 1) {
		if (text[i] === marker && text[i + 1] === marker) {
			const prev = i > 0 ? text[i - 1] : undefined;
			const next = i + 2 < text.length ? text[i + 2] : undefined;
			const canClose =
				stack.length > 0 &&
				prev !== undefined &&
				!/\s/.test(prev) &&
				(!respectWordBoundary || !isWordChar(next, unicode));
			const canOpen =
				next !== undefined &&
				!/\s/.test(next) &&
				(!respectWordBoundary || !isWordChar(prev, unicode));

			if (canClose) {
				const openPos = stack.pop()!;
				drop[openPos] = 1;
				drop[openPos + 1] = 1;
				drop[i] = 1;
				drop[i + 1] = 1;
			} else if (canOpen) {
				stack.push(i);
			}
			i += 2;
			continue;
		}
		i++;
	}
	if (stack.length === 0 && !drop.includes(1)) return text;
	let out = "";
	for (let k = 0; k < text.length; k++) {
		if (!drop[k]) out += text[k]!;
	}
	return out;
}

function stripPairedSingle(text: string, marker: string, respectWordBoundary: boolean, unicode = false): string {
	const drop = new Uint8Array(text.length);
	const stack: number[] = [];
	for (let i = 0; i < text.length; i++) {
		if (text[i] !== marker) continue;
		const prev = i > 0 ? text[i - 1] : undefined;
		const next = i + 1 < text.length ? text[i + 1] : undefined;
		// Do not consume part of an unpaired double marker
		if (prev === marker || next === marker) continue;

		const canClose =
			stack.length > 0 &&
			prev !== undefined &&
			!/\s/.test(prev) &&
			(!respectWordBoundary || !isWordChar(next, unicode));
		const canOpen =
			next !== undefined &&
			!/\s/.test(next) &&
			(!respectWordBoundary || !isWordChar(prev, unicode));

		if (canClose) {
			const openPos = stack.pop()!;
			drop[openPos] = 1;
			drop[i] = 1;
		} else if (canOpen) {
			stack.push(i);
		}
	}
	if (!drop.includes(1)) return text;
	let out = "";
	for (let k = 0; k < text.length; k++) {
		if (!drop[k]) out += text[k]!;
	}
	return out;
}

export function displayedMarkdownHast(markdown: string): Root {
	const needsMathPrepass = markdown.includes("\\") || (markdown.includes("$") && /[\b\t\n\v\f\r]/.test(markdown));
	const prepared = (needsMathPrepass ? transformMathDelimiters(repairMathForDisplay(markdown)) : markdown).replace(/\r\n?/g, "\n");
	const mdast = fromMarkdown(prepared, {
		extensions: MD_EXTENSIONS,
		mdastExtensions: MDAST_EXTENSIONS,
	});
	const rawHast = raw(toHast(mdast, { allowDangerousHtml: true }) as Root) as Root;
	return sanitize(rawHast, SPEECH_SANITIZE_SCHEMA) as Root;
}
