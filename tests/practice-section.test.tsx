import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DIFFICULTIES } from "../src/core/index.ts";
import { PracticeSection } from "../components/settings/practice-section.tsx";

describe("Settings → Learning → Practice: the default problem difficulty", () => {
	const html = (general?: Parameters<typeof PracticeSection>[0]["general"]) => renderToStaticMarkup(<PracticeSection general={general} onChange={() => {}} />);

	it("offers the four levels, Short first, and defaults to Short", () => {
		const out = html();
		assert.match(out, /data-testid="group-practice"/);
		assert.match(out, /data-testid="select-default-difficulty"/);
		// The dropdown is an app menu (upstream #1408): closed, it shows only the current level.
		assert.deepEqual(DIFFICULTIES.map((d) => d.label), ["Short", "Medium", "Long", "Exam"]);
		assert.match(out, />Short</);
		assert.match(out, /One skill, about 3 minutes/, "the hint names the current level");
	});

	it("shows the stored default", () => {
		const out = html({ difficulty: "exam" } as never);
		assert.match(out, /Exam-level, four to six skills/);
	});
});
