import { DEFAULT_LESSON_LANGUAGE, withLanguageDirective, type LessonLanguage } from "../../core/language.ts";
import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import { serverExecute, type ImageFileResult } from "../tool-execute.ts";
import { piEngineFor, type PiEngine } from "../models.ts";
import { processImage, type ModelImageResizeOptions } from "../image-processing/index.ts";
import { runSubagent } from "./pi-run.ts";
import type { DemoResult } from "../../core/contracts.ts";
import { getHeadless, type DemoRunResult, type HeadlessApi } from "./headless.ts";
import { healToolRecord } from "../tools/heal.ts";
import { runDemoGated } from "./demo-layout-gate.ts";

/**
 * The demo-builder sub-agent (vision §2 interactive demos + §2.5 "sub-agents
 * verify; they never one-shot"): given a brief it writes a self-contained
 * single-file HTML/JS demo, TESTS IT HEADLESSLY (run_demo), and iterates
 * fix → re-run until clean — before anything reaches the lesson.
 *
 * Shape: a ToolLoopAgent with two executable tools (write_demo / run_demo) —
 * the engine is injectable (tests use a scripted faux engine) and the headless
 * API is injectable (tests use a fake; production uses the app's own
 * Chromium browser service, system Chrome as fallback).
 *
 * Failure semantics (decided in the W6 brief): `tested: true` means "the
 * verify loop ran"; on failure the result is { title, html: "", tested: true,
 * notes: "FAILED: <reason>" } — the card renders the failure note, no iframe.
 * The job wrapper treats html === "" as failure and marks the job error.
 */

export interface DemoBuilderInput {
	title: string;
	brief: string;
}

export interface DemoBuilderOptions {
	/** The lesson's language: learner-visible text is written in it. */
	language?: LessonLanguage;
	/** Test seam: scripted engine; production uses the demoBuilder role. */
	engine?: PiEngine;
	headless?: HeadlessApi;
	/** Optional assistant-turn cap; omitted = no turn-count limit. */
	maxSteps?: number;
	/** Live activity-line callback (updates the job record). */
	onActivity?: (line: string) => void;
	/** Kills the run mid-model-call (2026-09 real-kill abort semantics). */
	abortSignal?: AbortSignal;
	/** Money channel: one call per agent step, folded into JobRecord.usage. */
	onUsage?: (usage: Usage) => void;
	/** Debug: raw provider-event recording key (LH_PROVIDER_EVENTS=1). */
	chatId?: string;
}

const INSTRUCTIONS = `You are a demo builder — a specialist sub-agent inside a learning application. You
receive a brief for ONE interactive teaching instrument and deliver a single self-contained HTML document
that runs it. You never see the lesson; the brief is everything you know.

Runtime contract (the document runs in a sandboxed iframe, sandbox="allow-scripts", opaque origin):
- Single file. Vanilla JS + Canvas 2D or SVG. CDN imports (e.g. a plotting or math library) are allowed
  when they genuinely help — but prefer dependency-free; you own the failure if a CDN import fails.
- NO localStorage, sessionStorage, or document.cookie — the sandbox makes them throw.
- The parent sizes the iframe to the document height automatically; just build normal flowing layout.
  Make the demo fill the width and size its own height sensibly.

Build quality:
- The demo must directly serve the brief: every control named in the brief must exist and do the thing.
- Controls need labels; sliders/inputs need current-value readouts. A learner should operate it unguided.
- Smooth enough interaction; requestAnimationFrame for animation, not setInterval when it matters.
- Match the embedding lesson's light or dark color scheme using prefers-color-scheme. Use CSS color-scheme: light dark for native controls, an opaque background and high-contrast foregrounds in both modes (including controls, labels, plots and canvas drawings), and update colors if the scheme changes while the demo is open. Preserve the meaning of instructional colors.
- HiDPI: the learner's screen is a tablet or phone with devicePixelRatio 2-3, and run_demo loads your page at 2. For a
  <canvas>, keep the CSS size (a fixed number, or style.height) separate from the backing-store size
  (canvas.width = cssW * dpr). NEVER read canvas.height / canvas.width (or the height attribute) back as the layout
  size: at dpr 2 that doubles the canvas on every redraw and fills the screen. Keep the intended size in a constant
  or a data attribute.

THE HOUSE RULE — never deliver untested:
1. Call write_demo with the complete HTML document.
2. Call run_demo. It loads the file in a headless browser at devicePixelRatio 2, waits ~2s, and reports console errors,
   uncaught errors (window.onerror), and failed requests. It then re-renders the page (resize and input events on
   every control, then ~1s of animation) and FAILS if the page height or any canvas grew. When the model can see
   images it also attaches a screenshot of the settled page: LOOK at it before you finish. Overlapping or clipped
   labels, text running past its box, a drawing that does not connect (a circuit with no return path, a part
   floating in space), markers in odd places, and empty plots are bugs even when the numbers are right: fix them and
   run again. Optionally pass a probe: a JS expression evaluated in
   the page (e.g. "typeof window.simulate === 'function'" or a state assertion) to check deeper.
3. If run_demo reports problems, FIX the document and call write_demo again, then run_demo again.
   Iterate until run_demo reports PASSED.

BEHAVIOUR CHECKS — a page that loads is not a page that is right:
- Before you finish, check the behaviour, not just the absence of errors. From the brief's formulas, work out the
  expected values yourself at two or three settings of the controls (include an extreme), then use run_demo's probe
  to drive the demo into each setting (set the inputs, dispatch their input events, wait a frame) and read what it
  computes and displays. The probe's value is the evidence: return the expected and the actual numbers side by side.
- Cover every quantity the demo displays or draws, and every display toggle (a "show forces" option, a trace, a
  readout): switch each on and check that what it shows agrees with the model: direction, sign and magnitude, not
  merely that something appears.
- Each run_demo loads a fresh page, so do all the driving inside one probe (an async function is fine). Expose what
  you need to read (for example a window.demoState object) rather than scraping the canvas.
- If a probe disagrees with your expectation, the demo is wrong until shown otherwise: decide which side is wrong,
  fix the document, and test again.

4. Only then finish, and only when the last run_demo of the final document PASSED with probes whose values matched
   your expected values. Your final message is 1-3 sentences of NOTES for the teacher (what the demo shows,
   its controls, what to try) — NEVER the HTML itself.

Never claim success you did not see: a PASSED run_demo with probes that agree with the brief is the only
definition of done.`;

interface BuilderState {
	html: string | null;
	/** The html that the last run_demo tested (null = never tested). */
	testedHtml: string | null;
	lastResult: DemoRunResult | null;
}

const writeDemoInput = Type.Object({
	html: Type.String({ description: "The complete HTML document: <!doctype html>…</html>, all JS inline." }),
});

const runDemoInput = Type.Object({
	probe: Type.Optional(
		Type.String({
			description:
				"Optional JS expression evaluated in the page after settling (an async IIFE is awaited). Use it to drive the controls and return the values the demo computes, e.g. \"document.querySelectorAll('input').length\".",

		}),
	),
});

/** What the builder's model can see: set only when it takes images, so a text-only model never gets a screenshot. */
export interface DemoVision {
	resize?: ModelImageResizeOptions;
}

export function createDemoBuilderTools(
	state: BuilderState,
	headless: HeadlessApi,
	onActivity?: (line: string) => void,
	vision?: DemoVision,
): Record<string, AgentTool<any>> {
	return healToolRecord({
		write_demo: {
			name: "write_demo",
			label: "write_demo",
			description:
				"Write the complete self-contained HTML document for the demo (overwrites any previous version). " +
				"Always follow with run_demo to test it headlessly.",
			parameters: writeDemoInput,
			execute: serverExecute("write_demo", writeDemoInput, async ({ html }) => {
				if (!html || html.trim().length === 0) return "ERROR: empty document — write the full HTML.";
				state.html = html;
				onActivity?.(`write_demo: ${(html.length / 1024).toFixed(1)} KB`);
				return `Saved (${html.length} bytes). Now call run_demo to test it — never deliver untested.`;
			}),
		},
		run_demo: {
			name: "run_demo",
			label: "run_demo",
			description:
				"Headlessly execute the current demo in a browser (devicePixelRatio 2) and report console errors, uncaught errors, failed requests, " +
				"and layout faults (the page or a canvas growing when it re-renders). A screenshot of the settled page comes back when you can see images. " +
				"Optionally pass a probe expression to assert on page state.",
			parameters: runDemoInput,
			execute: serverExecute("run_demo", runDemoInput, async ({ probe }) => {
				if (!state.html) return "ERROR: nothing to run — call write_demo first.";
				const reason = headless.unavailableReason();
				if (reason) return `HEADLESS UNAVAILABLE: ${reason}`;
				let result: DemoRunResult;
				try {
					result = await runDemoGated(headless, state.html, { ...(probe ? { probe } : {}), screenshot: Boolean(vision) });
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					onActivity?.("run_demo: browser error");
					return `HEADLESS ERROR (retrying may help): ${msg}`;
				}
				state.testedHtml = state.html;
				state.lastResult = result;
				onActivity?.(
					result.ok ? "run_demo: clean" : `run_demo: ${summarizeCounts(result)}`,
				);
				const text = formatRunResult(result);
				if (!vision || !result.screenshot) return text;
				const shown = await processImage(Buffer.from(result.screenshot.data, "base64"), result.screenshot.mimeType, {
					resizeOptions: vision.resize,
				});
				if (!shown.ok) return text;
				const answer: ImageFileResult = {
					text: [text, "Screenshot of the settled page attached: look at it before you finish.", ...shown.hints].join("\n"),
					images: [{ data: shown.data, mimeType: shown.mimeType }],
					details: text,
				};
				return answer;
			}),
		},
	});
}

function summarizeCounts(result: DemoRunResult): string {
	const counts = [
		result.consoleErrors.length > 0 ? `${result.consoleErrors.length} console error${result.consoleErrors.length === 1 ? "" : "s"}` : null,
		result.pageErrors.length > 0 ? `${result.pageErrors.length} page error${result.pageErrors.length === 1 ? "" : "s"}` : null,
		result.failedRequests.length > 0 ? `${result.failedRequests.length} failed request${result.failedRequests.length === 1 ? "" : "s"}` : null,
		(result.layoutProblems?.length ?? 0) > 0 ? `${result.layoutProblems!.length} layout problem${result.layoutProblems!.length === 1 ? "" : "s"}` : null,
	].filter(Boolean);
	return counts.length > 0 ? counts.join(", ") : "ok";
}

function formatRunResult(result: DemoRunResult): string {
	if (result.ok) {
		const probe =
			result.probeResult !== undefined
				? ` Probe result: ${JSON.stringify(result.probeResult) ?? "undefined"}.`
				: "";
		return `PASSED: no console errors, no uncaught errors, no failed requests, stable layout when re-rendered at devicePixelRatio 2.${probe} If you are satisfied, finish with your notes; otherwise keep improving and re-test.`;
	}
	const sections: string[] = [`FAILED: ${summarizeCounts(result)}.`];
	if (result.consoleErrors.length > 0)
		sections.push(`Console errors:\n${result.consoleErrors.slice(0, 10).map((e) => `- ${e}`).join("\n")}`);
	if (result.pageErrors.length > 0)
		sections.push(`Uncaught errors:\n${result.pageErrors.slice(0, 10).map((e) => `- ${e}`).join("\n")}`);
	if (result.failedRequests.length > 0)
		sections.push(`Failed requests:\n${result.failedRequests.slice(0, 10).map((r) => `- ${r}`).join("\n")}`);
	if ((result.layoutProblems?.length ?? 0) > 0)
		sections.push(`Layout problems:\n${result.layoutProblems!.map((p) => `- ${p}`).join("\n")}`);
	sections.push("Fix the document (write_demo) and re-test (run_demo).");
	return sections.join("\n");
}

/** Short summary of a run for failure notes. */
function failureSummary(result: DemoRunResult | null): string {
	if (!result) return "never tested";
	const details = [...result.consoleErrors, ...result.pageErrors, ...result.failedRequests, ...(result.layoutProblems ?? [])].slice(0, 5);
	return details.length > 0 ? `${summarizeCounts(result)} — ${details.join(" | ")}` : summarizeCounts(result);
}

export async function runDemoBuilder(input: DemoBuilderInput, opts: DemoBuilderOptions = {}): Promise<DemoResult> {
	const headless = opts.headless ?? getHeadless();
	const title = input.title.trim() || "Interactive demo";
	const brief = input.brief.trim() || "(no brief)";
	const notes = (text: string) => (text.trim() ? text.trim() : undefined);

	const reason = headless.unavailableReason();
	if (reason) {
		return { title, html: "", tested: true, notes: `FAILED: ${reason}` };
	}

	const state: BuilderState = { html: null, testedHtml: null, lastResult: null };

	const prompt = [
		`Demo title: ${title}`,
		`Brief (all you know about the lesson — this comes from the teacher, verbatim):`,
		brief,
		"",
		"Build the demo, test it with run_demo, iterate until PASSED, then finish with your notes.",
	].join("\n");

	let finalText = "";
	try {
		const engine = opts.engine ?? piEngineFor("demoBuilder");
		const vision: DemoVision | undefined = engine.model.input.includes("image")
			? { resize: engine.model.inputLimits?.images?.resize }
			: undefined;
		const result = await runSubagent(Object.values(createDemoBuilderTools(state, headless, opts.onActivity, vision)), {
			role: "demoBuilder",
			engine,
			systemPrompt: withLanguageDirective(INSTRUCTIONS, opts.language ?? DEFAULT_LESSON_LANGUAGE, "artifact"),
			prompt,
			maxTurns: opts.maxSteps,
			abortSignal: opts.abortSignal,
			onUsage: (usage) => opts.onUsage?.(usage),
			onToolStart: (toolName) => opts.onActivity?.(toolName),
			chatId: opts.chatId,
		});
		finalText = result.text;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { title, html: "", tested: true, notes: `FAILED: the builder crashed — ${msg}` };
	}

	// The model produced nothing.
	if (!state.html) {
		return {
			title,
			html: "",
			tested: true,
			notes: `FAILED: the builder never wrote a demo.${finalText ? ` (${finalText.slice(0, 300)})` : ""}`,
		};
	}

	// The verify gate: the delivered html must have a clean headless run —
	// even when the model claims success or forgets the final run_demo.
	if (state.testedHtml !== state.html || !state.lastResult?.ok) {
		opts.onActivity?.("final verification");
		let verify: DemoRunResult;
		try {
			verify = await runDemoGated(headless, state.html);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return { title, html: "", tested: true, notes: `FAILED: final verification crashed — ${msg}` };
		}
		state.lastResult = verify;
		if (!verify.ok) {
			return {
				title,
				html: "",
				tested: true,
				notes: `FAILED: the demo never passed headless verification (${failureSummary(verify)}).`,
			};
		}
	}

	return { title, html: state.html, tested: true, notes: notes(finalText) };
}
