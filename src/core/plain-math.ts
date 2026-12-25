/**
 * Maths typed the way people type it on a keyboard, shown as maths (docs/student-tools.md 7). PURE, browser-safe.
 *
 * `x^2/3 + sqrt(2)` on a line is read as a formula without dollars or LaTeX. Only what is SHOWN changes: the record, and so
 * the tutor, keep the characters the learner typed. A piece that does not read cleanly as maths stays as it was typed; a
 * wrong formula on screen is worse than plain text.
 */
import { typedLineSource } from "./line-marks.ts";

const GREEK = new Set(
	"alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega".split(" "),
);
/** Functions written upright; the argument may stand without parentheses (`sin x`). */
const FUNCTIONS: Record<string, string> = {
	sin: "\\sin", cos: "\\cos", tan: "\\tan", cot: "\\cot", sec: "\\sec", csc: "\\csc", arcsin: "\\arcsin", arccos: "\\arccos", arctan: "\\arctan", asin: "\\arcsin", acos: "\\arccos", atan: "\\arctan",
	sinh: "\\sinh", cosh: "\\cosh", tanh: "\\tanh", ln: "\\ln", log: "\\log", lg: "\\lg", exp: "\\exp", det: "\\det", dim: "\\dim", ker: "\\ker", gcd: "\\gcd", max: "\\max", min: "\\min",
	rank: "\\operatorname{rank}", span: "\\operatorname{span}", tr: "\\operatorname{tr}",
};
/** Words in the list above that are also ordinary words: maths only right before a parenthesis or `_`. */
const NEEDS_CALL = new Set(["max", "min", "exp", "det", "dim", "ker", "rank", "span", "tr", "sec", "log", "lg", "tan", "gcd"]);
/** Signs that take bounds and stand before their expression. */
const BIG: Record<string, string> = { int: "\\int", integral: "\\int", sum: "\\sum", prod: "\\prod", lim: "\\lim" };
const NAMED: Record<string, string> = { inf: "\\infty", infinity: "\\infty", infty: "\\infty" };
const UNITS = new Set("kg mg cm mm km ms Hz kHz MHz Pa kPa MPa kN Nm kJ kW mA mV mol rad deg".split(" "));
const DIFFERENTIALS = new Set(["dx", "dy", "dz", "dt", "dr", "ds", "du", "dv", "dV", "dA"]);

const RELATIONS: Record<string, string> = {
	"<=>": "\\Leftrightarrow", "<->": "\\leftrightarrow", "=>": "\\Rightarrow", "->": "\\to", "<=": "\\le", ">=": "\\ge", "!=": "\\ne", "~=": "\\approx", "=": "=", "<": "<", ">": ">",
	"≤": "\\le", "≥": "\\ge", "≠": "\\ne", "≈": "\\approx", "→": "\\to", "⇒": "\\Rightarrow", "⇔": "\\Leftrightarrow", "∈": "\\in",
};
const SYMBOLS: Record<string, string> = { "√": "sqrt", "π": "pi", "∞": "inf", "∫": "int", "∑": "sum", "Σ": "sum" };
const SUPERSCRIPTS: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };

type Kind = "num" | "word" | "rel" | "op" | "open" | "close" | "comma" | "text";
interface Token {
	kind: Kind;
	v: string;
	/** Where it stands in the source. */
	from: number;
	to: number;
	/** White space stands before it. */
	gap: boolean;
}

/** A date is one piece of text: its dashes and slashes are no signs. */
const DATE = /^\d+([-/.])\d+\1\d+$/;
const LEX = /(\s+)|(\d+(?:-\d+-|\/\d+\/|\.\d+\.)\d+|\d+(?:[.,]\d+)?)|([A-Za-zÀ-ÖØ-öø-ÿα-ωΑ-Ω]+)|(<=>|<->|=>|->|<=|>=|!=|~=|[=<>≤≥≠≈→⇒⇔∈])|([-+*/^_!'·×±−|%°²³¹⁰⁴⁵⁶⁷⁸⁹√∞∫∑])|([([])|([)\]])|([,;])|([\s\S])/gu;

function lex(text: string): Token[] {
	const out: Token[] = [];
	let gap = false;
	for (const m of text.matchAll(LEX)) {
		if (m[1] !== undefined) {
			gap = true;
			continue;
		}
		const kind: Kind = m[2] !== undefined ? (DATE.test(m[2]) ? "text" : "num") : m[3] !== undefined ? "word" : m[4] !== undefined ? "rel" : m[5] !== undefined ? "op" : m[6] !== undefined ? "open" : m[7] !== undefined ? "close" : m[8] !== undefined ? "comma" : "text";
		out.push({ kind, v: m[0], from: m.index, to: m.index + m[0].length, gap });
		gap = false;
	}
	return out;
}

/** Letters that are one variable or a product of variables (`xy`), with nothing to say they are a word. */
const isShort = (v: string) => /^[A-Za-zα-ωΑ-Ω]{1,2}$/u.test(v);

/** Can this word stand in a formula, given what touches it? */
function mathWord(tokens: readonly Token[], i: number): boolean {
	const t = tokens[i]!;
	const v = t.v;
	const prev = tokens[i - 1];
	const next = tokens[i + 1];
	if (v.length === 1) return true;
	// `x_max`: a name as an index
	if (prev?.v === "_" && !t.gap) return true;
	if (GREEK.has(v) || v in NAMED || v in BIG || v === "sqrt") return true;
	if (v in FUNCTIONS) return !NEEDS_CALL.has(v) || (next !== undefined && !next.gap && (next.v === "(" || next.v === "_"));
	if (UNITS.has(v)) return prev !== undefined && (prev.kind === "num" || prev.v === "/" || prev.v === "*" || prev.v === "·");
	const touches = (n: Token | undefined, gap: boolean | undefined) => n !== undefined && !gap && (n.kind === "num" || /^[\^_/*+=]$/.test(n.v));
	if (DIFFERENTIALS.has(v)) return touches(prev, t.gap) || touches(next, next?.gap) || tokens.some((o) => o.v === "int" || o.v === "integral" || o.v === "∫");
	return isShort(v) && (touches(prev, t.gap) || touches(next, next?.gap));
}

class NotMath extends Error {}

/** One formula: a recursive reading of the tokens into LaTeX. Throws NotMath on anything it cannot read whole. */
class Reader {
	private i = 0;
	private readonly t: readonly Token[];
	constructor(t: readonly Token[]) {
		this.t = t;
	}
	all(): string {
		const out = this.relation();
		if (this.i < this.t.length) throw new NotMath();
		return out;
	}
	private peek(k = 0) {
		return this.t[this.i + k];
	}
	private relation(): string {
		const out: string[] = [];
		// a line may go on from the one above: "= 3x"
		if (this.peek()?.kind === "rel") out.push(RELATIONS[this.t[this.i++]!.v]!);
		out.push(this.sum());
		while (this.peek()?.kind === "rel") {
			out.push(RELATIONS[this.t[this.i++]!.v]!);
			out.push(this.sum());
		}
		return out.join(" ");
	}
	private sum(): string {
		let out = this.sign();
		out += this.product();
		for (;;) {
			const op = this.peek();
			if (op?.kind !== "op" || !/^[-+±−]$/.test(op.v)) return out;
			this.i++;
			if (op.v === "+" && this.peek()?.v === "-" && !this.peek()!.gap) {
				this.i++;
				out += ` \\pm ${this.product()}`;
				continue;
			}
			out += ` ${op.v === "±" ? "\\pm" : op.v === "+" ? "+" : "-"} ${this.sign()}${this.product()}`;
		}
	}
	private sign(): string {
		const s = this.peek();
		if (s?.kind !== "op" || !/^[-+±−]$/.test(s.v)) return "";
		this.i++;
		// "+-" is plus or minus
		if (s.v === "+" && this.peek()?.v === "-") {
			this.i++;
			return "\\pm ";
		}
		return s.v === "±" ? "\\pm " : s.v === "+" ? "+" : "-";
	}
	/** Factors side by side, `*` and `/`. A fraction takes everything written together before the slash and one factor after it. */
	private product(): string {
		const done: string[] = [];
		let run = [this.factor()];
		for (;;) {
			const n = this.peek();
			if (n?.kind === "op" && /^[*·×]$/.test(n.v)) {
				this.i++;
				// `2**3` is a power in Python and a slip elsewhere: not read
				done.push(run.map((f) => f.tex).join(" "), n.v === "×" ? "\\times" : "\\cdot");
				run = [this.factor()];
			} else if (n?.v === "/") {
				this.i++;
				const minus = this.peek()?.v === "-" ? (this.i++, "-") : "";
				const below = this.factor();
				const above = run.length === 1 ? run[0]!.bare : run.map((f) => f.tex).join(" ");
				const tex = `\\frac{${above}}{${minus}${below.bare}}`;
				run = [{ tex, bare: tex }];
			} else if (this.startsFactor(n)) run.push(this.factor());
			else {
				done.push(run.map((f) => f.tex).join(" "));
				return done.join(" ");
			}
		}
	}
	private startsFactor(n: Token | undefined): boolean {
		// a number right after a factor is no product anyone writes ("x 2"), except across a function or a fraction, which read their own
		return n !== undefined && (n.kind === "word" || n.kind === "open" || n.v === "√" || n.v === "∞" || n.v === "∫" || n.v === "∑");
	}
	/** `bare` is the same without the parentheses that a fraction bar, a root or an exponent makes unnecessary. */
	private factor(): { tex: string; bare: string } {
		const base = this.atom();
		let tex = base.tex;
		let bare = base.bare;
		let sub = "";
		let sup = "";
		for (;;) {
			const n = this.peek();
			if (n === undefined) break;
			if (n.v === "^" || n.v === "_") {
				this.i++;
				const part = this.script();
				if (n.v === "^") {
					if (sup !== "") throw new NotMath();
					sup = part;
				} else {
					if (sub !== "") throw new NotMath();
					sub = part;
				}
			} else if (n.v in SUPERSCRIPTS && !n.gap) {
				this.i++;
				sup += SUPERSCRIPTS[n.v]!;
			} else if (n.v === "'" && !n.gap) {
				this.i++;
				tex += "'";
				bare = tex;
			} else if (n.v === "!" && !n.gap) {
				this.i++;
				tex += "!";
				bare = tex;
			} else if (n.v === "°" || n.v === "%") {
				this.i++;
				tex += n.v === "°" ? "^\\circ" : "\\%";
				bare = tex;
			} else break;
		}
		if (sub !== "" || sup !== "") {
			tex = `${tex}${sub !== "" ? `_{${sub}}` : ""}${sup !== "" ? `^{${sup}}` : ""}`;
			bare = tex;
		}
		if (base.wants) {
			// a function without parentheses takes the next factor: sin x, ln 2
			const n = this.peek();
			if (n && (n.kind === "num" || this.startsFactor(n))) {
				const arg = this.factor();
				tex = `${tex} ${arg.tex}`;
				bare = tex;
			}
		}
		return { tex, bare };
	}
	private script(): string {
		const minus = this.peek()?.v === "-" ? (this.i++, "-") : "";
		const n = this.peek();
		if (n?.kind === "word" && n.v.length > 1 && !GREEK.has(n.v) && !(n.v in NAMED) && !isShort(n.v)) {
			this.i++;
			return `${minus}\\text{${n.v}}`;
		}
		return `${minus}${this.atom(true).bare}`;
	}
	private atom(inScript = false): { tex: string; bare: string; wants?: boolean } {
		const t = this.t[this.i++];
		if (!t) throw new NotMath();
		if (t.kind === "num") {
			const tex = t.v.replace(",", "{,}");
			return { tex, bare: tex };
		}
		if (t.kind === "open") return this.group(t);
		if (t.v === "|") {
			const inside = this.sum();
			if (this.t[this.i++]?.v !== "|") throw new NotMath();
			const tex = `\\left|${inside}\\right|`;
			return { tex, bare: tex };
		}
		const v = SYMBOLS[t.v] ?? t.v;
		if (v === "sqrt") {
			const arg = this.factorOfRoot();
			const tex = `\\sqrt{${arg}}`;
			return { tex, bare: tex };
		}
		if (v in BIG) return { tex: BIG[v]!, bare: BIG[v]! };
		if (v in NAMED) return { tex: NAMED[v]!, bare: NAMED[v]! };
		if (t.kind !== "word" && !(t.v in SYMBOLS)) throw new NotMath();
		if (v in FUNCTIONS) return { tex: FUNCTIONS[v]!, bare: FUNCTIONS[v]!, wants: !inScript };
		if (GREEK.has(v)) return { tex: `\\${v}`, bare: `\\${v}` };
		if (DIFFERENTIALS.has(v)) return { tex: `\\,${v}`, bare: v };
		if (UNITS.has(v)) return { tex: `\\,\\mathrm{${v}}`, bare: `\\mathrm{${v}}` };
		if (v.length > 2) throw new NotMath();
		return { tex: v, bare: v };
	}
	private factorOfRoot(): string {
		const n = this.peek();
		if (!n || !(n.kind === "num" || n.kind === "word" || n.v === "(")) throw new NotMath();
		return this.atom().bare;
	}
	/** (…), a list in parentheses or brackets, and rows of a matrix: [[1, 2], [3, 4]] or [1, 2; 3, 4]. */
	private group(open: Token): { tex: string; bare: string } {
		const rows: string[][] = [[]];
		let nested = open.v === "[" && this.peek()?.v === "[";
		for (;;) {
			if (nested) {
				if (this.t[this.i++]?.v !== "[") throw new NotMath();
				for (;;) {
					rows.at(-1)!.push(this.relation());
					const n = this.t[this.i++];
					if (n?.v === "]") break;
					if (n?.v !== ",") throw new NotMath();
				}
			} else rows.at(-1)!.push(this.relation());
			const n = this.t[this.i++];
			if (!n) throw new NotMath();
			if (n.kind === "close") {
				// (0, 1] and [0, 1) are intervals; one entry must close as it opened
				const matches = (open.v === "(") === (n.v === ")");
				if (!matches && (rows.length > 1 || rows[0]!.length !== 2)) throw new NotMath();
				if (nested || (rows.length > 1 && open.v === "[")) {
					if (rows.some((r) => r.length !== rows[0]!.length)) throw new NotMath();
					const tex = `\\begin{bmatrix}${rows.map((r) => r.join(" & ")).join(" \\\\ ")}\\end{bmatrix}`;
					return { tex, bare: tex };
				}
				if (rows.length > 1) throw new NotMath();
				const inside = rows[0]!.join(",\\, ");
				// plain parentheses sit right after a function's name; tall ones only around something tall
				const tall = /\\frac|\\begin|\\int|\\sum/.test(inside);
				const tex = tall ? `\\left${open.v}${inside}\\right${n.v}` : `${open.v}${inside}${n.v}`;
				return { tex, bare: open.v === "(" && matches && rows[0]!.length === 1 ? inside : tex };
			}
			if (nested) {
				if (n.v !== ",") throw new NotMath();
				rows.push([]);
				nested = true;
			} else if (n.v === ";") rows.push([]);
			else if (n.v !== ",") throw new NotMath();
		}
	}
}

/** A comma between digits is a decimal comma, except in a list: (1,2) and [1,2] are two numbers. */
function splitListCommas(tokens: readonly Token[]): Token[] {
	const out: Token[] = [];
	let depth = 0;
	for (const [i, t] of tokens.entries()) {
		if (t.kind === "open") {
			// `f(` and a lone `(3,5)` are lists; so is every bracket
			depth++;
		} else if (t.kind === "close") depth--;
		if (depth > 0 && t.kind === "num" && t.v.includes(",") && (tokens[i - 1]?.kind === "open" || tokens[i - 1]?.kind === "comma") && (tokens[i + 1]?.kind === "close" || tokens[i + 1]?.kind === "comma")) {
			const at = t.v.indexOf(",");
			out.push({ ...t, v: t.v.slice(0, at), to: t.from + at }, { kind: "comma", v: ",", from: t.from + at, to: t.from + at + 1, gap: false }, { kind: "num", v: t.v.slice(at + 1), from: t.from + at + 1, to: t.to, gap: false });
		} else out.push(t);
	}
	return out;
}

/** Something in it makes it a formula and not a number, a letter or a range of pages. */
function worthShowing(run: readonly Token[]): boolean {
	const signs = run.filter((t, i) => i > 0 && (t.kind === "rel" || (t.kind === "op" && /^[-+*/^_·×±−]$/.test(t.v))));
	const special = run.some((t) => t.v in SYMBOLS || t.v in SUPERSCRIPTS || t.v === "sqrt" || t.v in BIG || (t.kind === "word" && t.v in FUNCTIONS));
	if (special) return run.length > 1 || run[0]!.v in SYMBOLS;
	if (signs.length === 0) return run[0]?.kind === "rel" && run.length > 1;
	const plain = run.every((t) => t.kind === "num" || t.v === "-" || t.v === "/");
	// 14-16: a range
	if (plain && !run.slice(1).some((t) => t.gap) && (signs[0]!.v === "-")) return false;
	return true;
}

/** Code and paths are never maths. */
const CODE = /[{}\\`"#@]|==|\+=|-=|\*\*|:=|\/\/|\w\.\w+\(|https?:/;

/** The pieces of a plain text: what reads as maths (with its LaTeX) and what stays text, in order. */
export function plainMathPieces(text: string): { text: string; tex?: string }[] {
	if (CODE.test(text)) return [{ text }];
	const tokens = splitListCommas(lex(text));
	const usable = tokens.map((t, i) => (t.kind === "word" ? mathWord(tokens, i) : t.kind !== "text"));
	const out: { text: string; tex?: string }[] = [];
	let at = 0;
	const emit = (run: readonly Token[], tex: string) => {
		const from = run[0]!.from;
		const to = run.at(-1)!.to;
		if (from > at) out.push({ text: text.slice(at, from) });
		out.push({ text: text.slice(from, to), tex });
		at = to;
	};
	for (let i = 0; i < tokens.length; ) {
		if (!usable[i]) {
			i++;
			continue;
		}
		let end = i;
		while (end < tokens.length && usable[end]) end++;
		// the longest readable formula in the run: a comma, an opening letter or a trailing sign may belong to the sentence
		let found = false;
		search: for (let from = i; from < end && from < i + 4; from++) {
			for (let to = end; to > from && to > end - 6; to--) {
				const run = tokens.slice(from, to);
				if (!worthShowing(run)) continue;
				// "a) x = 3" starts after its label, and "a = 3" does not lose its a
				try {
					emit(run, new Reader(run).all());
					i = to;
					found = true;
					break search;
				} catch (e) {
					if (!(e instanceof NotMath)) throw e;
				}
			}
		}
		if (!found) i = end;
	}
	if (at < text.length) out.push({ text: text.slice(at) });
	return out;
}

const DOLLARS = /(\$\$[^$]+\$\$|\$[^$]+\$|\\\(.+?\\\))/;

/** Does showing this line as maths change anything? */
export function hasPlainMath(line: string): boolean {
	return line.split(DOLLARS).some((piece, i) => (i % 2 === 1 ? true : plainMathPieces(piece).some((p) => p.tex !== undefined)));
}

/** A learner's line for the Markdown renderer, with the maths in it shown as maths, in dollars or typed plainly. */
export function typedMathSource(line: string): string {
	return line
		.trim()
		.split(DOLLARS)
		.map((piece, i) => {
			if (i % 2 === 1) return piece;
			return plainMathPieces(piece)
				.map((p) => {
					if (p.tex !== undefined) return `$${p.tex}$`;
					// typedLineSource trims, and the spaces around a formula count
					const [, lead = "", body = "", tail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(p.text) ?? [];
					return `${lead}${body === "" ? "" : typedLineSource(body)}${tail}`;
				})
				.join("");
		})
		.join("");
}
