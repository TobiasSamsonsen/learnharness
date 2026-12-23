/**
 * The paperclip under an answer dock (owner, 2026-12-18): picked images reach the enabled dock's image draft through
 * ATTACH_IMAGES_EVENT, like pasted images; a disabled draft ignores them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AttachFilesButton, AttachImagesButton } from "../components/attach-files-button.tsx";
import { ClipboardImageDraft } from "../components/clipboard-images.ts";

test("the dock paperclip is an image picker, offered as an M3 icon button", () => {
	const html = renderToStaticMarkup(<AttachImagesButton />);
	assert.match(html, /data-testid="attach-images"/);
	assert.match(html, /aria-label="Attach images"/);
	assert.match(html, /m3-icon-button/);
	assert.match(html, /accept="image\/png,image\/jpeg,image\/webp,image\/gif"/);
	assert.match(html, /multiple/);
});

test("picked images join the draft under the same rules as pasted ones", () => {
	const draft = new ClipboardImageDraft();
	draft.add([new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }), new File(["x"], "notes.txt", { type: "text/plain" })]);
	assert.equal(draft.images.length, 1);
	assert.match(draft.notice, /PNG, JPEG, WebP, or GIF/);
});

test("several images can be added, in one go and one after the other", () => {
	const draft = new ClipboardImageDraft();
	const png = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
	draft.add([png("a.png"), png("b.png")]);
	draft.add([png("c.png")]);
	draft.add([png("c.png")]);
	assert.deepEqual(draft.images.map((image) => image.file.name), ["a.png", "b.png", "c.png", "c.png"]);
	assert.equal(draft.capture(() => {}).files.length, 4);
});

test("large photos count as their scaled-down size, so many fit in one message", () => {
	const globals = globalThis as { createImageBitmap?: unknown };
	const had = globals.createImageBitmap;
	globals.createImageBitmap = () => {};
	try {
		const draft = new ClipboardImageDraft();
		const photo = () => Object.defineProperty(new File(["x"], "photo.jpg", { type: "image/jpeg" }), "size", { value: 12 * 1024 * 1024 });
		draft.add(Array.from({ length: 10 }, photo));
		assert.equal(draft.images.length, 10);
		assert.equal(draft.notice, "");
	} finally { globals.createImageBitmap = had; }
});

test("without file paths (a browser) the message box's paperclip picks images", () => {
	const html = renderToStaticMarkup(<AttachFilesButton editorRef={{ current: null }} onImages={() => {}} />);
	assert.match(html, /data-testid="attach-images"/);
	assert.match(html, /multiple/);
});
