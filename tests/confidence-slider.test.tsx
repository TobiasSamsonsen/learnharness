import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import type { Root } from "react-dom/client";
import type { QuestionAnswerData } from "../src/core/index.ts";

const dom = parseHTML("<html><body></body></html>");
Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement,
	HTMLInputElement: dom.window.HTMLInputElement,
	Event: dom.window.Event,
	CustomEvent: dom.window.CustomEvent,
	KeyboardEvent: dom.window.KeyboardEvent ?? dom.window.Event,
	IS_REACT_ACT_ENVIRONMENT: true,
	requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id),
	ResizeObserver: class {
		observe() {}
		disconnect() {}
	},
});
(dom.window.HTMLElement.prototype as unknown as { getContext: () => null }).getContext = () => null;

const { createRoot } = await import("react-dom/client");
const { CONFIDENCE_STOPS, resolveTheme } = await import("../src/core/index.ts");
const { DEFAULT_CONFIDENCE_CONTROL, isConfidenceControl, sanitizeUserSettings } = await import("../src/core/settings.ts");
const { parseAppearanceSettingsBody } = await import("../src/server/settings-body.ts");
const { AppearanceProvider, resolveAppearance } = await import("../components/settings/appearance.tsx");
const { CONFIDENCE_COLORS, confidenceColor } = await import("../components/confidence-rail.tsx");
const { clampConfidenceStep, CONFIDENCE_SLIDER_MIN, sliderFraction } = await import("../components/confidence-slider.tsx");
const { QuestionDock } = await import("../components/question-dock.tsx");

const QUIZ_INPUT = {
	question: "Which planet is closest to the sun?",
	options: [{ label: "Venus" }, { label: "Mercury" }],
	correctAnswer: "Mercury",
	explanation: "Mercury is the innermost planet.",
};

/** Moves a native range input the way a drag or a step does: value set, then input and change fire. */
function setRangeValue(input: HTMLInputElement, value: number) {
	Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, String(value));
	input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
	input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

describe("confidenceColor and the slider's clamp helpers", () => {
	it("confidenceColor is exact at every stop and interpolates between them", () => {
		for (let i = 0; i < CONFIDENCE_STOPS.length; i++) {
			assert.equal(confidenceColor(CONFIDENCE_STOPS[i]!), CONFIDENCE_COLORS[i]);
		}
		// Halfway between the 50 stop (#eab308) and the 70 stop (#84cc16).
		assert.equal(confidenceColor(60), "#b7c00f");
		assert.notEqual(confidenceColor(65), CONFIDENCE_COLORS[2]);
		assert.notEqual(confidenceColor(65), CONFIDENCE_COLORS[3]);
		assert.match(confidenceColor(65), /^#[0-9a-f]{6}$/);
	});

	it("clampConfidenceStep keeps the 5–100 scale in steps of 5 and never returns 0", () => {
		assert.equal(clampConfidenceStep(0), 5);
		assert.equal(clampConfidenceStep(2), 5);
		assert.equal(clampConfidenceStep(-20), 5);
		assert.equal(clampConfidenceStep(37), 35);
		assert.equal(clampConfidenceStep(38), 40);
		assert.equal(clampConfidenceStep(52), 50);
		assert.equal(clampConfidenceStep(100), 100);
		assert.equal(clampConfidenceStep(150), 100);
		assert.equal(clampConfidenceStep(Number.NaN), 50);
		assert.equal(clampConfidenceStep(Number.POSITIVE_INFINITY), 50);
		assert.equal(CONFIDENCE_SLIDER_MIN, 5);
	});

	it("sliderFraction places the 5 end at 0 and the 100 end at 1", () => {
		assert.equal(sliderFraction(5), 0);
		assert.equal(sliderFraction(100), 1);
		assert.equal(sliderFraction(52.5), 0.5);
	});
});

describe("confidence control setting", () => {
	it("defaults to buttons and keeps only valid stored values", () => {
		assert.equal(DEFAULT_CONFIDENCE_CONTROL, "buttons");
		assert.equal(resolveAppearance(undefined).confidenceControl, "buttons");
		assert.equal(isConfidenceControl("slider"), true);
		assert.equal(isConfidenceControl("buttons"), true);
		assert.equal(isConfidenceControl("dial"), false);
		assert.equal(resolveAppearance({ confidenceControl: "slider" }).confidenceControl, "slider");

		assert.equal(sanitizeUserSettings({ appearance: { confidenceControl: "slider" } })?.appearance?.confidenceControl, "slider");
		assert.equal(sanitizeUserSettings({ appearance: { confidenceControl: "dial" } })?.appearance?.confidenceControl, undefined);
	});

	it("the PUT body accepts buttons and slider and rejects anything else with a confidenceControl error", () => {
		const slider = parseAppearanceSettingsBody({ confidenceControl: "slider" });
		assert.equal(slider.ok, true);
		if (slider.ok) assert.equal(slider.settings.confidenceControl, "slider");

		const buttons = parseAppearanceSettingsBody({ confidenceControl: "buttons" });
		assert.equal(buttons.ok, true);
		if (buttons.ok) assert.equal(buttons.settings.confidenceControl, "buttons");

		const bad = parseAppearanceSettingsBody({ confidenceControl: "dial" });
		assert.equal(bad.ok, false);
		if (!bad.ok) assert.match(bad.error, /confidenceControl/);
	});
});

describe("QuestionDock confidence control", () => {
	let host: HTMLElement;
	let root: Root;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		host.remove();
	});

	const renderDock = async (answers: QuestionAnswerData[], confidenceControl?: "buttons" | "slider") => {
		await act(async () =>
			root.render(
				<AppearanceProvider
					initialAppearance={confidenceControl ? { confidenceControl } : undefined}
					initialTheme={resolveTheme(undefined)}
				>
					<QuestionDock
						toolName="quiz"
						toolCallId={`conf-${confidenceControl ?? "default"}`}
						input={QUIZ_INPUT}
						expanded
						dictationClaim={false}
						onExpand={() => {}}
						onSubmit={(a) => { answers.push(a); }}
					/>
				</AppearanceProvider>,
			),
		);
	};

	const button = (testid: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`);
	const slider = () => host.querySelector<HTMLInputElement>('[data-testid="confidence-slider"]');
	const pick = async (label: string) => {
		const choice = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.includes(label))!;
		await act(async () => choice.click());
	};
	const key = async (k: string) => act(async () => {
		slider()!.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: k }));
	});
	const release = async () => act(async () => {
		slider()!.dispatchEvent(new window.Event("pointerup", { bubbles: true, cancelable: true }));
	});

	it("default mode shows the confidence buttons and no slider", async () => {
		const answers: QuestionAnswerData[] = [];
		await renderDock(answers);
		assert.equal(slider(), null, "no slider in the default mode");
		assert.equal(button("confidence-btn-70"), null, "how sure comes after the pick");
		await pick("Mercury");
		assert.ok(button("confidence-btn-70"), "the level buttons render");
		assert.ok(button("dont-know-button"));
	});

	it("slider mode: the slider waits for a pick, then a release sends the exact value", async () => {
		const answers: QuestionAnswerData[] = [];
		await renderDock(answers, "slider");
		assert.equal(button("confidence-btn-70"), null, "no level buttons in the slider mode");
		assert.equal(slider(), null, "no slider before an answer is picked");
		assert.equal(button("dont-know-button")!.disabled, false, "I don't know stays enabled");

		await pick("Mercury");
		assert.equal(slider()!.disabled, false, "slider enabled once an answer is picked");
		assert.equal(answers.length, 0, "picking alone does not submit");

		await act(async () => setRangeValue(slider()!, 35));
		assert.equal(answers.length, 0, "moving the slider does not submit");
		await release();
		assert.equal(answers.length, 1);
		assert.equal(answers[0]!.confidence, 35);
		assert.equal(answers[0]!.correct, true);
		assert.equal(answers[0]!.answers[0]!.value, "Mercury");
	});

	it("slider mode: Enter after arrow keys submits the stepped value", async () => {
		const answers: QuestionAnswerData[] = [];
		await renderDock(answers, "slider");
		await pick("Mercury");
		await key("ArrowRight");
		assert.equal(answers.length, 0, "an arrow key only moves the value");
		await key("ArrowRight");
		assert.equal(host.querySelector('[data-testid="confidence-readout"]')?.textContent, "60%");
		await key("Enter");
		assert.equal(answers.length, 1);
		assert.equal(answers[0]!.confidence, 60);
	});

	it("slider mode: I don't know submits with no confidence", async () => {
		const answers: QuestionAnswerData[] = [];
		await renderDock(answers, "slider");
		await act(async () => button("dont-know-button")!.click());
		assert.equal(answers.length, 1);
		assert.equal(answers[0]!.dontKnow, true);
		assert.equal(answers[0]!.confidence, undefined);
		assert.equal(answers[0]!.answers.length, 0);
	});
});
