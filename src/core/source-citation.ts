/**
 * Page citations in the tutor's text, "(name, p. 4)", as links to that page (docs/student-tools.md 5). PURE, browser-safe.
 *
 * The tutor writes them by the rule in core/materials.ts, in the learner's language and sometimes with a shortened name. What
 * looks like a citation is only a link when its name leads to exactly one of the session's sources.
 */

/** A source as the viewer needs it: whose folder it is in, and what can be shown. */
export interface ViewableSource {
	/** The course's id, or the lesson's own chat id. */
	owner: string;
	id: string;
	name: string;
	kind: "pdf" | "text" | "image" | "web";
	pages?: number;
	url?: string;
	/** The file is on the device it was added on; there is nothing to show here. */
	elsewhere?: boolean;
}

export interface CitationPiece {
	text: string;
	cite?: { name: string; page: number };
}

const GROUP = /\((?:[^()]|\([^()]*\)){4,200}\)/gu;
const CITE = /([^\s;,(](?:[^;()]|\([^()]*\))*?),\s*(?:pp?|ss?|side|sider|seite|pages?|slides?|lysbilder?)\.?\s*(\d{1,4})(?!\d)(?:\s*[–—-]\s*\d{1,4})?/giu;
const LEAD = /^(?:see|se|jf\.?|cf\.?|from|fra|i|in)\s+/iu;

/** A text cut at its page citations. */
export function citationPieces(text: string): CitationPiece[] {
	const out: CitationPiece[] = [];
	let at = 0;
	for (const group of text.matchAll(GROUP)) {
		const inside = group[0].slice(1, -1);
		for (const m of inside.matchAll(CITE)) {
			const whole = m[1]!;
			const lead = LEAD.exec(whole)?.[0].length ?? 0;
			const from = group.index + 1 + m.index + lead;
			const to = group.index + 1 + m.index + m[0].length;
			const page = Number(m[2]);
			if (page < 1) continue;
			if (from > at) out.push({ text: text.slice(at, from) });
			out.push({ text: text.slice(from, to), cite: { name: whole.slice(lead).trim(), page } });
			at = to;
		}
	}
	if (at < text.length) out.push({ text: text.slice(at) });
	return out;
}

const plain = (name: string) =>
	name
		.normalize("NFKC")
		.toLowerCase()
		.replace(/\.(pdf|txt|md|markdown|text|png|jpe?g|webp|gif)$/u, "")
		.replace(/[^\p{L}\p{N}]+/gu, "");

function sharedStart(a: string, b: string): number {
	let n = 0;
	while (n < a.length && n < b.length && a[n] === b[n]) n++;
	return n;
}

/** The one source a cited name means, or null: the same name, else the only one that contains it, else the only one that starts like it. */
export function resolveSource<T extends { name: string }>(name: string, sources: readonly T[]): T | null {
	const wanted = plain(name);
	if (wanted === "") return null;
	const only = (test: (n: string) => boolean): T | null | undefined => {
		const hits = sources.filter((s) => test(plain(s.name)));
		return hits.length === 1 ? hits[0]! : hits.length > 1 ? null : undefined;
	};
	const exact = sources.find((s) => plain(s.name) === wanted);
	if (exact) return exact;
	if (wanted.length >= 4) {
		const part = only((n) => n.length >= 4 && (n.includes(wanted) || wanted.includes(n)));
		if (part !== undefined) return part;
	}
	// "hjelpeheftet" for hjelpehefte_v24.pdf
	return only((n) => sharedStart(n, wanted) >= Math.max(7, wanted.length * 0.7)) ?? null;
}
