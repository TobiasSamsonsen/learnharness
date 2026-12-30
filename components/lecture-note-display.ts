/**
 * How the marks in a lecture's text ([diagram: …], [marked: …], [crossed out: …], [unclear: …]) are shown on the page. The file keeps
 * them as they are; only the Text view dresses them. Pure.
 */

/** The marks of a text: where each starts and ends, its kind and what it says (brackets inside, as in $[0, 2]$, belong to it). */
function marks(text: string): { kind: string; body: string; start: number; end: number }[] {
	const out: { kind: string; body: string; start: number; end: number }[] = [];
	const open = /\[(diagram|marked|crossed out|unclear):\s*/g;
	for (let m = open.exec(text); m; m = open.exec(text)) {
		let depth = 1;
		let i = open.lastIndex;
		for (; i < text.length && depth > 0; i++) {
			if (text[i] === "[") depth++;
			else if (text[i] === "]") depth--;
		}
		if (depth > 0) continue; // never closed: ordinary text
		out.push({ kind: m[1]!, body: text.slice(open.lastIndex, i - 1).trim(), start: m.index, end: i });
		open.lastIndex = i;
	}
	return out;
}

/** What the reader guessed at each unclear place. */
export function unclearPlaces(text: string): string[] {
	const found: string[] = [];
	for (const m of marks(text)) {
		if (m.kind === "unclear") found.push(m.body);
		else found.push(...unclearPlaces(m.body));
	}
	return found;
}

const SHOWN: Record<string, (body: string) => string> = {
	diagram: (b) => `**Diagram:** ${b}`,
	marked: (b) => `*(marked: ${b})*`,
	"crossed out": (b) => `*(crossed out: ${b})*`,
	unclear: (b) => `**[unclear: ${b}]**`,
};

export function displayNoteText(text: string): string {
	let out = "";
	let at = 0;
	for (const m of marks(text)) {
		out += text.slice(at, m.start) + SHOWN[m.kind]!(m.kind === "unclear" ? m.body : displayNoteText(m.body));
		at = m.end;
	}
	return out + text.slice(at);
}
