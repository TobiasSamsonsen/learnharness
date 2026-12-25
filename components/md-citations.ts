import type { Element, ElementContent, Root } from "hast";
import { citationPieces } from "@/src/core";

/** Text that is not prose, or is a link already. */
const SKIP = new Set(["pre", "code", "a", "button", "cite"]);

/**
 * Page citations as elements (docs/student-tools.md 5): "(notes.pdf, p. 4)" becomes a `cite` that components/source-viewer.tsx
 * draws. Runs after sanitize, so nothing a model writes can make one itself.
 */
export function rehypeSourceCitations() {
	const walk = (parent: Root | Element) => {
		const out: ElementContent[] = [];
		let changed = false;
		for (const child of parent.children as ElementContent[]) {
			if (child.type === "element") {
				if (!SKIP.has(child.tagName)) walk(child);
				out.push(child);
				continue;
			}
			// the cheap test first: this runs over every text of every message
			if (child.type !== "text" || !/\(.*\d/s.test(child.value)) {
				out.push(child);
				continue;
			}
			const pieces = citationPieces(child.value);
			if (!pieces.some((p) => p.cite)) {
				out.push(child);
				continue;
			}
			changed = true;
			for (const piece of pieces) {
				const text = { type: "text" as const, value: piece.text };
				out.push(piece.cite ? { type: "element", tagName: "cite", properties: { dataSourceName: piece.cite.name, dataSourcePage: String(piece.cite.page) }, children: [text] } : text);
			}
		}
		if (changed) parent.children = out;
	};
	return (tree: Root) => walk(tree);
}
