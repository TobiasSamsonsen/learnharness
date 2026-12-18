/**
 * The paperclip under an answer dock (owner, 2026-12-18): picked images reach the enabled dock's image draft through
 * ATTACH_IMAGES_EVENT, like pasted images; a disabled draft ignores them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AttachImagesButton } from "../components/attach-files-button.tsx";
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
