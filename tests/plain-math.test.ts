/** plain-math: keyboard maths shown as maths, and everything that must stay plain text. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import katex from "katex";
import { hasPlainMath, plainMathPieces, typedMathSource } from "../src/core/plain-math.ts";

const cases: [string, string][] = [
	["x^2/3", "$\\frac{x^{2}}{3}$"],
	["2x/3 + 1", "$\\frac{2 x}{3} + 1$"],
	["(x+1)/(x-1)", "$\\frac{x + 1}{x - 1}$"],
	["a*b/c", "$a \\cdot \\frac{b}{c}$"],
	["x = -b +- sqrt(b^2 - 4ac)/(2a)", "$x = -b \\pm \\frac{\\sqrt{b^{2} - 4 ac}}{2 a}$"],
	["f'(x) = 3x^2", "$f' (x) = 3 x^{2}$"],
	["e^(-2t)", "$e^{-2 t}$"],
	["x_1 + x_max", "$x_{1} + x_{\\text{max}}$"],
	["sin(x)^2 <= 1", "$\\sin (x)^{2} \\le 1$"],
	["int_0^1 x^2 dx = 1/3", "$\\int_{0}^{1} x^{2} \\,dx = \\frac{1}{3}$"],
	["dy/dx = 2x", "$\\frac{dy}{dx} = 2 x$"],
	["x -> inf", "$x \\to \\infty$"],
	["A = [[1,2],[3,4]]", "$A = \\begin{bmatrix}1 & 2 \\\\ 3 & 4\\end{bmatrix}$"],
	["A = [1, 2; 3, 4]", "$A = \\begin{bmatrix}1 & 2 \\\\ 3 & 4\\end{bmatrix}$"],
	["x = 3,5", "$x = 3{,}5$"],
	["= 3x + 2", "$= 3 x + 2$"],
	["x² + 1", "$x^{2} + 1$"],
];

describe("maths typed on a keyboard", () => {
	for (const [typed, shown] of cases) it(`reads ${typed}`, () => assert.equal(typedMathSource(typed), shown));

	it("writes LaTeX that KaTeX accepts", () => {
		const more = ["x ∈ (0, 1]", "|x - 2| < 3", "lim_(x->0) sin(x)/x = 1", "sum_(k=1)^n k = n(n+1)/2", "5! = 120", "v = 3 m/s", "alpha = 30°", "ln 2 + cos x", "2/-3 + 1", "f(x, y) = x*y", "x ∈ [0, 1]", "√2 + π"];
		for (const line of [...cases.map((c) => c[0]), ...more]) {
			const pieces = plainMathPieces(line).filter((p) => p.tex !== undefined);
			assert.ok(pieces.length > 0, line);
			for (const p of pieces) assert.doesNotThrow(() => katex.renderToString(p.tex!, { throwOnError: true }), `${line} → ${p.tex}`);
		}
	});

	it("finds the formula inside a sentence and leaves the words", () => {
		assert.equal(typedMathSource("so x = 3 because x^2 = 9"), "so $x = 3$ because $x^{2} = 9$");
		assert.equal(typedMathSource("Vi får y = 2x, altså en linje"), "Vi får $y = 2 x$, altså en linje");
		assert.equal(typedMathSource("a) x = 3"), "a) $x = 3$");
	});

	it("leaves words, dates, ranges, code and paths alone", () => {
		for (const line of ["and/or", "see 2026-05-20", "12/3/2026", "pages 14-16", "x", "42", "a line of text", "for i in range(3): x += 1", "if (a == b) return", "http://x.no/a_b", "e-mail", "I think so", "x-axis", "(see above)", "3 apples"])
			assert.equal(hasPlainMath(line), false, line);
	});

	it("leaves what it cannot read whole as it was typed", () => {
		assert.equal(typedMathSource("x^^2"), "x^^2");
		assert.equal(hasPlainMath("x ="), false);
		assert.equal(hasPlainMath("(x + "), false);
	});

	it("keeps maths in dollars", () => {
		assert.equal(typedMathSource("$a_1$ and b^2"), "$a_1$ and $b^{2}$");
		assert.equal(hasPlainMath("$a_1$"), true);
	});
});
