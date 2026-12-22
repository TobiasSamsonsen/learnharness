import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drawScene, turned } from "../components/figures/vectors3d-figure.tsx";
import { FIGURE_GUIDES } from "../src/agent/tools/figures.ts";
import { problemTool, type PracticeGate } from "../src/agent/tools/practice.ts";
import {
	cameraOf, clipLine, clipPlane, cross3, dot3, FigureError, figureFences, figureInputProblems, figureProblems, figureSliders, length3,
	parseVectors3d, piecesOf, project3, sceneOf, sliderAnswerProblems, splitFigures, sub3, tickOf, vectors3dFacts, type Vec3,
} from "../src/core/figures/index.ts";

// VECTORS IN SPACE (owner, 2026-12-22, round 2 step 5).

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const same = (a: Vec3, b: Vec3) => a.every((v, i) => near(v, b[i]!));
const span = "vector u = (1, 0, 2)\nvector v = (0, 2, 1)\nplane span u v\nvector w = (1, k, 2k)\nslider k = 1 from -3 to 3";
const refuses = (source: string, what: RegExp, line?: number) => assert.throws(() => sceneOf(parseVectors3d(source)), (e: unknown) => e instanceof FigureError && what.test(e.message) && (line === undefined || e.line === line));

describe("reading the description", () => {
	it("every statement, the way it is written by hand", () => {
		const scene = sceneOf(parseVectors3d(span), 2);
		assert.ok(same(scene.arrows[2]!.to, [1, 2, 4]), "2k is two times k");
		assert.equal(scene.planes.length, 1);
		const moved = sceneOf(parseVectors3d('point P = (1, 1, 1)\nvector u = (1, 0, 0); from P\nline P along u "$\\ell$"\nvector n = (0, 0, 1)\nplane normal n at P'));
		assert.ok(same(moved.arrows[0]!.from, [1, 1, 1]) && same(moved.arrows[0]!.to, [2, 1, 1]));
		assert.equal(moved.lines[0]!.label, "$\\ell$");
		assert.ok(moved.planes[0]!.corners.every((c) => near(c[2], 1)));
	});

	it("names what is wrong, on its line", () => {
		refuses("vektor u = (1, 0, 0)", /unknown statement/, 1);
		refuses("vector u = (1, 0)", /three coordinates/, 1);
		refuses("vector u = (1, 0, m)", /not a number or the slider/, 1);
		refuses("vector u = (1, 0, 0)\nvector u = (0, 1, 0)", /used twice/, 2);
		refuses("vector u = (1, 0, 0)\nplane span u v", /no vector v/, 2);
		refuses("vector u = (1, 0, 0)\nline Q along u", /no point Q/, 2);
		refuses("vector u = (1, 0, 0)\nvector v = (2, 0, 0)\nplane span u v", /parallel/, 3);
		refuses("vector u = (1, 0, 0)\nslider k = 5 from -3 to 3", /between/, 2);
		refuses("vector u = (1, 0, 0); at P", /does not belong/, 1);
		refuses("range -4..4", /at least one/);
		refuses("vector u = (1/k, 0, 0)\nslider k = 0 from -1 to 1", /finite/, 1);
	});

	it("vectors that become parallel at one slider value lose their plane there, not the figure", () => {
		const spec = parseVectors3d("vector u = (1, 0, 0)\nvector v = (1, k, 0)\nplane span u v\nslider k = 1 from -2 to 2");
		assert.equal(sceneOf(spec, 1).planes.length, 1);
		assert.equal(sceneOf(spec, 0).planes.length, 0);
	});
});

describe("the geometry", () => {
	it("a plane is cut to the cube: corners on the plane, inside, in order", () => {
		for (const normal of [[1, 1, 1], [0, 0, 1], [1, -2, 0.5], [3, 0, 1]] as Vec3[]) {
			const corners = clipPlane([0, 0, 0], normal, [-2, 2]);
			assert.ok(corners.length >= 3 && corners.length <= 6, `${normal}: ${corners.length}`);
			assert.ok(corners.every((c) => near(dot3(c, normal) / length3(normal), 0) && c.every((v) => Math.abs(v) <= 2 + 1e-9)));
			// every turn around the edge goes the same way
			const turns = corners.map((c, i) => dot3(normal, cross3(sub3(corners[(i + 1) % corners.length]!, c), sub3(corners[(i + 2) % corners.length]!, corners[(i + 1) % corners.length]!))));
			assert.ok(turns.every((t) => t > 0) || turns.every((t) => t < 0), `${normal}: convex`);
		}
		assert.deepEqual(clipPlane([0, 0, 9], [0, 0, 1], [-2, 2]), []);
	});

	it("a line is cut to the cube, or misses it", () => {
		const cut = clipLine([0, 0, 1], [1, 0, 0], [-2, 2])!;
		assert.ok(same(cut[0], [-2, 0, 1]) && same(cut[1], [2, 0, 1]));
		assert.equal(clipLine([0, 0, 5], [1, 0, 0], [-2, 2]), null);
	});

	it("the axes cover the slider's whole reach and stand still while it moves", () => {
		const spec = parseVectors3d(span);
		assert.deepEqual(sceneOf(spec, 0).range, sceneOf(spec, 3).range);
		assert.ok(sceneOf(spec).range[1] >= 6);
		assert.ok(sceneOf(spec, 1, true).range[1] <= 3, "without the slider they fit what is shown");
		assert.deepEqual([3, 6, 12, 0.7].map(tickOf), [1, 2, 5, 0.5]);
	});

	it("z points up, x towards the reader and to the left, y to the right", () => {
		const camera = cameraOf({ around: 35, up: 20 });
		const [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((p) => project3(p, camera));
		assert.ok(z!.y < 0 && near(z!.x, 0));
		assert.ok(x!.x < 0 && x!.y > 0);
		assert.ok(y!.x > 0);
		assert.ok(near(dot3(cross3(camera.right, camera.up), camera.toward), 1), "not mirrored");
	});

	it("a vector through a plane is split, and the far half is behind it", () => {
		const camera = cameraOf({ around: 0, up: 30 });
		const planes = sceneOf(parseVectors3d("vector u = (1, 0, 0)\nvector v = (0, 1, 0)\nplane span u v")).planes;
		const pieces = piecesOf([0, 0, -1], [0, 0, 1], planes, camera);
		assert.deepEqual(pieces.map((p) => p.behind), [true, false], "seen from above, what is under the ground is hidden");
		assert.deepEqual(piecesOf([0, 0, 1], [0, 1, 1], planes, camera).map((p) => p.behind), [false]);
	});
});

describe("the drawing", () => {
	const measured = (text: string) => ({ html: text, w: text.length * 6, h: 16 });
	it("draws at every angle and slider value without a broken number", () => {
		const spec = parseVectors3d(span);
		for (const around of [0, 35, 90, 180, 271]) for (const up of [-89, 0, 20, 89]) for (const k of [-3, 0, 3]) {
			const svg = drawScene(sceneOf(spec, k), cameraOf({ around, up }), measured);
			assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
		}
	});
	it("a drag turns it; it never flips over", () => {
		assert.deepEqual(turned({ around: 0, up: 0 }, 20, 10), { around: -10, up: 5 });
		assert.equal(turned({ around: 0, up: 80 }, 0, 100).up, 89);
	});
});

describe("in problems and questions", () => {
	const figure = (body: string) => `\`\`\`vectors3d id=f\n${body}\n\`\`\``;
	it("the guide's examples hold, and a broken figure is named", () => {
		assert.equal(figureFences(FIGURE_GUIDES.vectors3d).length, 2);
		assert.deepEqual(figureProblems([FIGURE_GUIDES.vectors3d]), []);
		assert.match(figureProblems([figure("vector u = (1, 0)")])[0]!, /vectors3d id=f.*line 1/);
	});

	it("a question has no slider, its explanation may", () => {
		const input = (where: string) => ({ question: "Which?", explanation: "e", options: [{ label: "a" }, { label: "b" }], [where]: where === "options" ? [{ label: figure(span) }] : figure(span) });
		for (const where of ["question", "details", "options"]) assert.equal(figureInputProblems(input(where)).length, 1, where);
		assert.deepEqual(figureInputProblems(input("explanation")), []);
		assert.deepEqual(figureInputProblems({ question: figure("vector u = (1, 0, 0)") }), []);
	});

	it("a problem's slider says which values answer it, and does not start on one", async () => {
		assert.equal(figureSliders(figure(span)).length, 1);
		assert.equal(sliderAnswerProblems(figure(span), undefined).length, 1);
		assert.equal(sliderAnswerProblems(figure(span), [1]).length, 1);
		assert.deepEqual(sliderAnswerProblems(figure(span), [2.5]), []);
		assert.deepEqual(sliderAnswerProblems(figure(span), []), []);
		assert.deepEqual(sliderAnswerProblems("no figure", undefined), []);
		const pose = async (sliderAnswer?: number[]) => {
			const gate: PracticeGate = { problemActive: false };
			await problemTool(gate).execute("t", { statement: `Find k.\n\n${figure(span)}`, mode: "recall", modelSolution: "s", ...(sliderAnswer ? { sliderAnswer } : {}) } as never);
			return gate.problemActive;
		};
		assert.equal(await pose(), false);
		assert.equal(await pose([1]), false);
		assert.equal(await pose([2.5]), true);
	});

	it("a model that cannot see it is told what is there", () => {
		const facts = vectors3dFacts(span).join("; ");
		assert.match(facts, /shown at k = 1/);
		assert.match(facts, /vector w = \(1, 1, 2\)/);
		assert.match(facts, /plane through \(0, 0, 0\) with normal \(-4, -1, 2\)/);
	});

	it("the figure is taken out to stand first; the text keeps its order", () => {
		const text = `Before.\n\n${figure(span)}\n\nBetween.\n\n${figure("vector u = (1, 0, 0)")}\n\nAfter.`;
		const first = splitFigures(text, "first");
		assert.equal(first.figures.length, 1);
		assert.match(first.rest, /^Before\.\n\nBetween\.\n\n```vectors3d/);
		const all = splitFigures(text, "all");
		assert.equal(all.figures.length, 2);
		assert.equal(all.rest, "Before.\n\nBetween.\n\nAfter.");
		assert.deepEqual(splitFigures("Just  text.\n\n\n\nMore.", "all"), { figures: [], rest: "Just  text.\n\n\n\nMore." });
	});
});
