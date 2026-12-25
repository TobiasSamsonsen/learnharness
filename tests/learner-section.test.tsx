/**
 * Settings → Learning render test (fork addition, 2026-11-11). Fetches do not
 * run under renderToStaticMarkup (effects never fire), so the SSR state is the
 * loading state, asserted as such; the stored note and applied claims render
 * from props. Same tsx classic-JSX shim as render-settings.test.tsx.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LearnerSection } from "../components/settings/learner-section.tsx";
import { QuestionsSection } from "../components/settings/questions-section.tsx";
import { SettingsDialogBody } from "../components/settings/settings-dialog.tsx";
import { settingsSection } from "../components/settings/settings-host.tsx";
import type { AgentSettings, AppearanceSettings } from "../src/core/index.ts";

describe("LearnerSection (SSR)", () => {
	it("an empty profile: the note field, the loading stats, Adapt, nothing applied", () => {
		const html = renderToStaticMarkup(<LearnerSection learner={undefined} onChange={() => {}} />);
		assert.ok(html.includes('data-testid="learner-note"'));
		assert.ok(html.includes("0/1000"));
		assert.ok(html.includes("Reading your sessions…"));
		assert.ok(html.includes('data-testid="learner-adapt"'));
		assert.ok(html.includes('data-testid="learner-no-applied"'));
		assert.ok(!html.includes('data-testid="learner-draft"'), "a draft exists only after Adapt runs");
	});

	it("shows the stored note and the applied claims with their evidence", () => {
		const html = renderToStaticMarkup(
			<LearnerSection
				learner={{
					note: "Worked examples help me",
					applied: [
						{ kind: "mistake", text: "Drops a sign", events: 4, chats: ["a", "b"], tentative: false },
						{ kind: "pacing", text: "Slow to start", events: 1, chats: ["a"], tentative: true },
					],
				}}
				onChange={() => {}}
			/>,
		);
		assert.ok(html.includes("Worked examples help me"));
		assert.ok(html.includes("23/1000") || html.includes("/1000"));
		assert.ok(html.includes("Mistake · 4 events in 2 chats"));
		assert.ok(html.includes("Pacing · 1 event in 1 chat · tentative"));
		assert.ok(html.includes("Drops a sign"));
		assert.ok(html.includes('aria-label="Remove applied claim 2"'));
		assert.ok(!html.includes('data-testid="learner-no-applied"'));
	});
});

describe("the settings nav", () => {
	it("starts with Learning, which holds how you learn best", () => {
		const html = renderToStaticMarkup(<SettingsDialogBody onClose={() => {}} />);
		assert.equal(/data-testid="settings-nav-([^"]+)"/.exec(html)?.[1], "learning");
		assert.match(html, /data-testid="settings-nav-learning" aria-current="true"/, "and opens on it");
	});
	it("links to the old section names still arrive", () => {
		assert.equal(settingsSection("general"), "updates", "the desktop app's update check");
		assert.equal(settingsSection("learner"), "learning");
		assert.equal(settingsSection("dictation"), "dictation");
		assert.equal(settingsSection("plugin:flashcards"), "plugin:flashcards");
	});
});

describe("how the tutor asks", () => {
	const show = (props: { agent?: AgentSettings; appearance?: AppearanceSettings }) => {
		return renderToStaticMarkup(<QuestionsSection agent={props.agent} appearance={props.appearance} onAgentChange={() => {}} onAppearanceChange={() => {}} />);
	};
	it("shows the stored choices, whichever section they are stored in", () => {
		const checked = (html: string) => /aria-checked="true" data-testid="quiz-mechanics-(\w+)"/.exec(html)?.[1];
		assert.equal(checked(show({})), "mixed");
		assert.equal(checked(show({ agent: { tools: { explain: true } } as AgentSettings })), "free");
		assert.match(show({ appearance: { confidenceControl: "slider" } as AppearanceSettings }), /Slider/);
	});
});
