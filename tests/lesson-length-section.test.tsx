import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LESSON_LENGTHS } from "../src/core/index.ts";
import { LessonLengthSection } from "../components/settings/lesson-length-section.tsx";

describe("Settings → Learning → Lesson length", () => {
	const html = (general?: Parameters<typeof LessonLengthSection>[0]["general"]) => renderToStaticMarkup(<LessonLengthSection general={general} onChange={() => {}} />);

	it("offers the lengths and defaults to 45 minutes", () => {
		const out = html();
		assert.match(out, /data-testid="group-lesson-length"/);
		assert.match(out, /data-testid="select-default-lesson-length"/);
		// The dropdown is an app menu (upstream #1408): closed, it shows only the current length.
		assert.deepEqual(LESSON_LENGTHS.map((l) => l.label), ["25 min", "45 min", "60 min", "No limit"]);
		assert.match(out, />45 min</);
		assert.match(out, /The steps the final problem needs/, "the hint names the current length");
	});

	it("shows the stored default, and what an old pace stands for", () => {
		assert.match(html({ lessonMinutes: 60 }), />60 min</);
		assert.match(html({ pace: "crash" }), />25 min</);
		assert.match(html({ lessonMinutes: 0, pace: "crash" }), />No limit</);
	});
});
