import { renderToStaticMarkup as renderBare } from "react-dom/server";
import { InteractionLayersProvider } from "../components/interaction-layers";
// the shared layers need their provider (AppShell mounts it; renders here have no shell)
const renderToStaticMarkup = (node: React.ReactElement) => renderBare(<InteractionLayersProvider>{node}</InteractionLayersProvider>);
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { StatsBar } from "../components/stats-bar.tsx";
import { LanguageControl } from "../components/language-control.tsx";
import { Composer } from "../components/composer.tsx";
import { DictationEngineRows, LanguageSection } from "../components/settings/language-section.tsx";

// The lesson-language surfaces (fork addition, 2026-10-24): the language
// control (on the composer shell's edge since 2026-10-25), and Settings → General's language group
// and the dictation engine rows under Providers → Dictation. Server render = the first paint, before any fetch.

describe("lesson language — render", () => {
	it("the declutter (2026-10-25): language and sources ride the composer's edge; the stats bar keeps the model", () => {
		const bar = renderToStaticMarkup(<StatsBar turns={[]} />);
		assert.match(bar, /data-testid="model-control"/);
		assert.doesNotMatch(bar, /data-testid="language-control"|data-testid="materials-control"|data-testid="dictation-toggle"/);
		const composer = renderToStaticMarkup(
			<Composer busy={false} value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} canSend={false} edge={{ mic: <span data-testid="mic" /> }} />,
		);
		assert.match(
			composer,
			/role="textbox"[\s\S]*data-testid="composer-edge"[\s\S]*data-testid="session-settings-button"[\s\S]*data-testid="mic"[\s\S]*aria-label="Send"/,
			"the editor (upstream's PathInput), then the edge: Session settings (sources, language… in its popover), the mic, send",
		);
		assert.doesNotMatch(composer, /data-testid="stats-materials"|data-testid="stats-language"/, "sources and language wait in the closed popover (owner, 2026-12-18)");
		const plain = renderToStaticMarkup(<Composer busy={false} value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} canSend={false} />);
		assert.doesNotMatch(plain, /composer-edge/, "no edge unless asked for");
	});

	it("the pill shows the factory language until the records load", () => {
		const html = renderToStaticMarkup(<LanguageControl chatId="chat_x" />);
		assert.match(html, /aria-label="Lesson language: English"/);
		assert.match(html, /data-testid="stats-language"[^>]*>\s*<span[^>]*>EN<\/span>/);
	});

	it("settings: default language + engine selects reflect the record", () => {
		const html = renderToStaticMarkup(
			<>
				<LanguageSection general={{ language: "nb", dictationEngine: "local" }} onChange={() => {}} />
				<DictationEngineRows general={{ language: "nb" }} engine="local" onChange={() => {}} />
			</>,
		);
		assert.match(html, /data-testid="select-default-language"/);
		assert.match(html, /data-testid="select-default-language"[^>]*>(?:(?!<\/button>).)*Norsk \(bokmål\)/);
		// the engine picker is upstream's (dictation-settings.tsx) since the 2026-12-13 merge
	});

	it("settings: the online-dictation opt-in shows only in the Android shell, off by default, and says what it sends", () => {
		const off = renderToStaticMarkup(<DictationEngineRows general={{}} engine="local" onChange={() => {}} onlineRow />);
		assert.match(off, /data-testid="row-dictation-online"/);
		assert.match(off, /audio is sent to Google/);
		assert.match(off, /English stays on the device/);
		assert.match(off, /aria-checked="false"/, "off until the learner turns it on");
		const on = renderToStaticMarkup(<DictationEngineRows general={{ dictationOnline: true }} engine="local" onChange={() => {}} onlineRow />);
		assert.match(on, /aria-checked="true"/);
		const web = renderToStaticMarkup(<DictationEngineRows general={{}} engine="local" onChange={() => {}} />);
		assert.doesNotMatch(web, /row-dictation-online/, "no shell, no row");
	});

	it("settings: another engine hides the Local rows, also the Android online opt-in", () => {
		const html = renderToStaticMarkup(
			<>
				<LanguageSection general={{}} onChange={() => {}} />
				<DictationEngineRows general={{ dictationOnline: true }} engine="deepgram" onChange={() => {}} onlineRow />
			</>,
		);
		assert.doesNotMatch(html, /row-dictation-online/);
		assert.match(html, /data-testid="select-default-language"[^>]*>(?:(?!<\/button>).)*English/, "absent language = English");
	});
});
