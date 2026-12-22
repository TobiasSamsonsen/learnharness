import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PACES } from "../src/core/index.ts";
import { PaceSection } from "../components/settings/pace-section.tsx";

describe("Settings → Learning → Pace: the default lesson pace", () => {
	const html = (general?: Parameters<typeof PaceSection>[0]["general"]) => renderToStaticMarkup(<PaceSection general={general} onChange={() => {}} />);

	it("offers the three levels, Thorough first, and defaults to Thorough", () => {
		const out = html();
		assert.match(out, /data-testid="group-pace"/);
		assert.match(out, /data-testid="select-default-pace"/);
		// The dropdown is an app menu (upstream #1408): closed, it shows only the current level.
		assert.deepEqual(PACES.map((p) => p.label), ["Thorough", "Efficient", "Crash course"]);
		assert.match(out, />Thorough</);
		assert.match(out, /Mastery before moving on/, "the hint names the current level");
	});

	it("shows the stored default", () => {
		const out = html({ pace: "crash" } as never);
		assert.match(out, /Key idea and procedure per concept/);
	});
});
