/** A made-up exam's length, topics and newness (core/exam-make.ts), and the writer being sent back (exam-writer.ts). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { examShape, fitPoints, nextExamTitle, repeats, shapeProblem, topicShares } from "../src/core/exam-make.ts";
import type { ExamPaper, PaperTask } from "../src/core/exam-paper.ts";

const text = (words: number) => Array.from({ length: words }, (_, i) => `w${i}`).join(" ");
const task = (label: string, points: number, words = 20, skillIds: string[] = []): PaperTask => ({ id: label, label, points, pages: [1], text: text(words), skillIds });
const old = (title: string, minutes: number | undefined, tasks: PaperTask[], more: Partial<ExamPaper> = {}) => ({ title, tasks, ...(minutes ? { minutes } : {}), ...more });

describe("the length of the old exams", () => {
	const five = ["1", "2", "3", "4", "5"];
	it("is the middle one of each measure", () => {
		const shape = examShape([old("a", 240, five.map((l) => task(l, 20))), old("b", 240, five.map((l) => task(l, 20))), old("c", 60, [task("1", 10)])]);
		assert.deepEqual([shape.minutes, shape.points, shape.tasks, shape.words.typical], [240, 100, { typical: 5, min: 4, max: 6 }, 100]);
		assert.equal(examShape([old("a", undefined, [task("1", 10)])]).minutes, undefined);
		const even = examShape([old("a", 60, five.map((l) => task(l, 10)), { evenPoints: true })]);
		assert.deepEqual([even.evenPoints, even.points, fitPoints([1, 2], even)], [true, 50, [10, 10]]);
	});
	it("is held against what was written", () => {
		const shape = examShape([old("a", 240, five.map((l) => task(l, 20)))]);
		assert.equal(shapeProblem(five.map((l) => task(l, 20)), shape), null);
		assert.match(shapeProblem([task("1", 100, 100)], shape)!, /It has 1 tasks/);
		assert.match(shapeProblem(five.map((l) => task(l, 20, 90)), shape)!, /words/);
		assert.match(shapeProblem(five.map((l) => task(l, 30)), shape)!, /add up to 150/);
		assert.match(shapeProblem(five.map(() => task("1", 20)), shape)!, /same label/);
	});
	it("gives exactly the old total, in halves", () => {
		for (const points of [[3, 3, 3], [7, 11, 24.3], [0, 0], [1]]) {
			const out = fitPoints(points, { points: 40 });
			assert.equal(out.reduce((a, b) => a + b, 0), 40, JSON.stringify([points, out]));
			assert.ok(out.every((p) => p > 0 && Number.isInteger(p * 2)));
		}
	});
	it("weighs the topics by their points", () => {
		assert.deepEqual(topicShares([old("a", 60, [task("1", 30, 5, ["x"]), task("2", 10, 5, ["y"])]), old("b", 60, [task("1", 10, 5, ["x", "y"])])]), [{ skill: "x", percent: 63 }, { skill: "y", percent: 38 }]);
	});
});

describe("new problems", () => {
	const story = "A block with mass 2 kg slides down a rough plane that makes an angle of 30 degrees with the ground. The coefficient of friction is 0.2 and the block starts from rest. Find its speed after it has moved 5 metres along the plane.";
	const known = [{ exam: "Exam 2024", label: "1a", text: story }, { exam: "Exam 2024", label: "2", text: "Find the eigenvalues of $A = \\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}$." }];
	it("refuses the same text, and a long one with only its numbers changed", () => {
		assert.equal(repeats(story, known)?.label, "1a");
		assert.equal(repeats(story.replace("2 kg", "7 kg").replace("30", "45").replace("0.2", "0.35").replace("5 metres", "9 metres"), known)?.label, "1a");
		assert.equal(repeats(known[1]!.text, known)?.label, "2");
	});
	it("lets the same kind of problem through", () => {
		assert.equal(repeats("Find the eigenvalues of $A = \\begin{pmatrix} 5 & -3 \\\\ 4 & 7 \\end{pmatrix}$.", known), null);
		assert.equal(repeats("A crate is pulled up a ramp by a rope with constant force. The ramp rises 3 metres over a length of 8 metres, and friction takes a tenth of the work done. How long does it take before the crate, starting from rest, reaches the top of the ramp?", known), null);
	});
	it("numbers the practice exams", () => {
		assert.equal(nextExamTitle([{ title: "Exam 2025" }]), "Practice exam 1");
		assert.equal(nextExamTitle([{ title: "Practice exam 2", made: { from: [] } }, { title: "Practice exam 9" }]), "Practice exam 3");
	});
});
