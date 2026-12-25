/** source-citation: page citations found in the tutor's text, and the one source each means. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { citationPieces, resolveSource } from "../src/core/source-citation.ts";

const cites = (text: string) => citationPieces(text).flatMap((p) => (p.cite ? [`${p.cite.name}|${p.cite.page}|${p.text}`] : []));

describe("page citations in the tutor's text", () => {
	it("finds them in the languages and forms the tutor writes", () => {
		assert.deepEqual(cites("Define it (notes.pdf, p. 4)."), ["notes.pdf|4|notes.pdf, p. 4"]);
		assert.deepEqual(cites("(uke 47 f2, s. 10) og (KybintroKompendium, s. 46–47)"), ["uke 47 f2|10|uke 47 f2, s. 10", "KybintroKompendium|46|KybintroKompendium, s. 46–47"]);
		assert.deepEqual(cites("(se hjelpeheftet, side 85)"), ["hjelpeheftet|85|hjelpeheftet, side 85"]);
		assert.deepEqual(cites("(a.pdf, pp. 79–81; b.pdf, p. 2)"), ["a.pdf|79|a.pdf, pp. 79–81", "b.pdf|2|b.pdf, p. 2"]);
		assert.deepEqual(cites("(Lecture 3 (2024).pdf, slide 7)"), ["Lecture 3 (2024).pdf|7|Lecture 3 (2024).pdf, slide 7"]);
	});
	it("keeps every character of the text", () => {
		for (const text of ["(notes.pdf, p. 4) and f(x, 3)", "no citation (here), p. 3", "((a, p. 1))", "(see a.pdf, p. 0)", ""]) assert.equal(citationPieces(text).map((p) => p.text).join(""), text);
	});
	it("does not take arguments of a function for a citation", () => assert.deepEqual(cites("f(x, 3) and (a, b)"), []));
});

describe("the source a citation means", () => {
	const sources = ["hjelpehefte_v24.pdf", "tma4400_2026k.pdf", "tma4400_2025h.pdf", "uke 47 f2.pdf", "uke 47 f1.pdf"].map((name) => ({ name }));
	const name = (cited: string) => resolveSource(cited, sources)?.name ?? null;
	it("reads the name with or without its ending, or shortened", () => {
		assert.equal(name("tma4400_2026k"), "tma4400_2026k.pdf");
		assert.equal(name("Uke 47 F2"), "uke 47 f2.pdf");
		assert.equal(name("hjelpeheftet"), "hjelpehefte_v24.pdf");
	});
	it("is no link when two sources fit, or none", () => {
		assert.equal(name("uke 47"), null);
		assert.equal(name("tma4400"), null);
		assert.equal(name("læreboka"), null);
	});
});
