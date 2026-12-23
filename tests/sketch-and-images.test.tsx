import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { ATTACH_IMAGES_EVENT } from "../components/learner-image-clipboard.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { builtinClipboardSubmission, type CarriedSketch } from "../components/plugin-submission-adapters.ts";
import { PracticeDock, type ThinkingMark } from "../components/practice-dock.tsx";
import { QuestionDock } from "../components/question-dock.tsx";
import { hasNewInk, inkFromStrokes, readInk, writeInk } from "../components/sketch/ink-memory.ts";
import { parseChatInput, sketchRefOf, validatePluginBuiltinSubmissionAnswer, type QuestionAnswerData, type QuestionData, type SketchPayload, type SketchStroke } from "../src/core/index.ts";

// A SKETCH AND IMAGES IN ONE SUBMISSION (owner, 2026-12-22, round 2 step 1). The app always hands both docks its capture
// step (onPrepareSubmission); ink used to be left out on that route without a word.

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent, cancelAnimationFrame: clearTimeout, IS_REACT_ACT_ENVIRONMENT: true,
	ResizeObserver: class { observe() {} disconnect() {} } });
Object.assign(dom.window.HTMLTextAreaElement.prototype, { attachEvent() {}, detachEvent() {} });
URL.createObjectURL ??= () => "blob:x";
URL.revokeObjectURL ??= () => {};

const stroke = (n: number): SketchStroke => ({ size: 4, points: [n, n, 0.5, n + 10, n + 10, 0.5] });
const png = () => new File([new Uint8Array([1, 2, 3])], "drawing.png", { type: "image/png" });
const quiz = { question: "Which planet is closest to the sun?", options: [{ label: "Venus" }, { label: "Mercury" }], correctAnswer: "Mercury", explanation: "Mercury is the innermost planet." };

let host: HTMLElement;
let root: Root;
let plain: Array<{ answer?: QuestionAnswerData; text?: string; sketch?: SketchPayload }>;
let prepared: Array<{ files: readonly File[]; carried?: CarriedSketch; mark?: ThinkingMark }>;
let accept: boolean;

async function render(node: React.ReactNode) {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	plain = [];
	prepared = [];
	accept = true;
	await act(async () => root.render(<InteractionLayersProvider>{node}</InteractionLayersProvider>));
}
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const el = (testid: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const attach = () => act(async () => { window.dispatchEvent(new CustomEvent(ATTACH_IMAGES_EVENT, { detail: [png()] })); });

const question = (id: string) => render(<QuestionDock toolName="quiz" toolCallId={id} input={quiz} expanded sketchAvailable dictationClaim={false} onExpand={() => {}}
	onSubmit={(answer, sketch) => { plain.push({ answer, sketch }); }}
	onPrepareSubmission={async ({ captureImages, carried }) => { prepared.push({ files: captureImages?.().files ?? [], carried }); if (accept) carried?.onAccepted?.(); return accept; }} />);
const problem = async (id: string) => {
	await render(<PracticeDock problemCallId={id} chatId="c1" input={{ statement: "Find the order." }} expanded sketchAvailable onExpand={() => {}}
		onSubmit={async (text, sketch, _ref, _mark, accepted) => { plain.push({ text, sketch }); accepted?.(); return true; }}
		onPrepareSubmission={async (_capture, _clear, captureImages, mark, carried) => { prepared.push({ files: captureImages?.().files ?? [], carried, mark }); if (accept) carried?.onAccepted?.(); return accept; }} />);
	await act(async () => el("sketch-close")!.click());
};
const checkFromDock = async () => {
	await act(async () => el("practice-send")!.click());
	await act(async () => el("practice-confidence-70")!.click());
	await settle();
};

test("a question sent from the dock takes the page's ink along, with the app's capture step in place", async () => {
	writeInk("both-q1", inkFromStrokes([stroke(1), stroke(2)]));
	await question("both-q1");
	assert.ok(el("question-ink-chip"), "the dock says the sketch is attached");
	await act(async () => el("dont-know-button")!.click());
	await settle();
	assert.equal(plain.length + prepared.length, 1, "sent once");
	assert.equal(plain[0]?.sketch?.strokes.length, 2, "the ink is in it");
});

test("a question with ink and an image sends both at once", async () => {
	writeInk("both-q2", inkFromStrokes([stroke(1)]));
	await question("both-q2");
	await attach();
	await act(async () => el("dont-know-button")!.click());
	await settle();
	assert.equal(plain.length, 0);
	assert.equal(prepared.length, 1);
	assert.equal(prepared[0]!.files.length, 1);
	assert.equal(prepared[0]!.carried?.sketch?.strokes.length, 1);
	assert.equal(hasNewInk(readInk("both-q2")), false, "accepted: the ink counts as sent");
});

test("ink that the server refused stays unsent", async () => {
	writeInk("both-q3", inkFromStrokes([stroke(1)]));
	await question("both-q3");
	accept = false;
	await attach();
	await act(async () => el("dont-know-button")!.click());
	await settle();
	assert.equal(prepared.length, 1);
	assert.equal(hasNewInk(readInk("both-q3")), true);
});

test("a problem with ink and an image sends both at once, from the dock", async () => {
	writeInk("both-p1", inkFromStrokes([stroke(1)]));
	await problem("both-p1");
	await attach();
	await checkFromDock();
	assert.equal(el("practice-send")?.disabled, false);
	assert.equal(prepared.length, 1);
	assert.equal(prepared[0]!.files.length, 1);
	assert.equal(prepared[0]!.carried?.sketch?.strokes.length, 1);
	assert.equal(prepared[0]!.mark?.confidence, 70);
	assert.equal(hasNewInk(readInk("both-p1")), false);
});

test("a camera photo beside new ink goes as an image: neither is dropped, neither is marked sent alone", async () => {
	writeInk("both-p2", inkFromStrokes([stroke(1)]));
	await problem("both-p2");
	// the picture itself is not decoded here: only what the dock does with a prepared photo (the sketch page is closed)
	const g = globalThis as Record<string, unknown>;
	const kept = { createImageBitmap: g.createImageBitmap, FileReader: g.FileReader };
	g.createImageBitmap = async () => ({ width: 800, height: 600, close() {} });
	g.FileReader = class { result = ""; onload?: () => void; readAsDataURL() { this.result = "data:image/jpeg;base64,AQID"; this.onload?.(); } };
	const make = document.createElement.bind(document);
	document.createElement = ((tag: string) => tag === "canvas"
		? { getContext: () => ({ drawImage() {} }), toBlob: (cb: (b: Blob) => void) => cb(new Blob(["x"])) }
		: make(tag)) as typeof document.createElement;
	try {
		const input = host.querySelector<HTMLInputElement>('input[capture]');
		assert.ok(input, "the camera input is mounted");
		Object.defineProperty(input, "files", { value: [png()], configurable: true });
		await act(async () => { input.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
		await settle();
		assert.ok(el("practice-photo-chip"));
		assert.ok(el("practice-sketch-chip"), "both are shown as going along");
		await checkFromDock();
		assert.equal(plain.length, 0);
		assert.equal(prepared[0]!.carried?.sketch?.strokes.length, 1, "the ink is the sketch");
		assert.deepEqual(prepared[0]!.files.map((f) => f.type), ["image/jpeg"], "the photo is an image");
	} finally {
		document.createElement = make;
		Object.assign(g, kept);
	}
});

test("a typed answer sent from the question's page is taken: the dock has the foreground again when it is captured", async () => {
	let current: boolean | undefined;
	const show = () => render(<QuestionDock toolName="explain" toolCallId="page-q1" input={{ question: "Why?", correctAnswer: "Because.", type: "check" } as never} expanded sketchAvailable dictationClaim={false} onExpand={() => {}}
		initialDraft={{ selection: { selected: new Set(), otherSelected: false, dontKnow: false }, thinking: "", other: "", text: "Because of the sun.", confidenceIndex: null }}
		onSubmit={() => {}} onPrepareSubmission={({ isCurrent }) => { current = isCurrent(); }} />);
	await show();
	await act(async () => host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
	assert.equal(current, true, "from the dock itself");
	current = undefined;
	await act(async () => root.unmount());
	host.remove();
	await show();
	await act(async () => el("answer-more")!.click());
	await act(async () => el("question-open-sketch")!.click());
	assert.ok(el("sketch-view"));
	await act(async () => el("sketch-submit")!.click());
	await settle();
	assert.equal(current, true);
});

test("I don't know on a question in your own words passes the capture step", async () => {
	const asked = { id: "q", kind: "explain", mode: "text", question: "Why?", options: [] } as unknown as QuestionData;
	const sent = await builtinClipboardSubmission(asked, { dontKnow: true, text: "" }, "", [], new AbortController().signal);
	assert.ok(sent.type === "answer");
	assert.equal(validatePluginBuiltinSubmissionAnswer(asked, sent.answer).dontKnow, true);
	// a placement's recall asks how sure the learner is
	const recall = await builtinClipboardSubmission(asked, { text: "Because.", confidence: 70 }, "", [], new AbortController().signal);
	assert.ok(recall.type === "answer");
	assert.equal(validatePluginBuiltinSubmissionAnswer(asked, recall.answer).confidence, 70);
});

test("the server reads a sketch and images in one answer or check", () => {
	const image = { type: "image", mimeType: "image/png", data: "AQID" };
	const sketch: SketchPayload = { id: "sk_0123456789ab", producer: "web-canvas", strokes: [stroke(1)] };
	const occurrence = { messageId: "m1", contentIndex: 0, toolCallId: "t1", toolName: "problem" };
	const thinking = parseChatInput({ type: "thinking", problemCallId: "t1", occurrence, text: "", sketch, images: [image] });
	assert.ok(thinking.type === "thinking" && thinking.sketch && thinking.images?.length === 1);
	const again = parseChatInput({ type: "thinking", problemCallId: "t1", occurrence, text: "more", sketchRef: sketch.id, images: [image] });
	assert.ok(again.type === "thinking" && again.sketchRef === sketch.id && again.images?.length === 1);
	const answer = parseChatInput({ type: "answer", toolCallId: "t1", occurrence, answer: { tool: "quiz", images: { thinking: [image] } }, sketch });
	assert.ok(answer.type === "answer");
	assert.deepEqual(answer.answer.sketch, sketchRefOf(sketch));
	assert.equal(answer.answer.images?.thinking?.length, 1);
	assert.throws(() => parseChatInput({ type: "thinking", problemCallId: "t1", text: "x", sketch, sketchRef: sketch.id }), /cannot ride/);
});
