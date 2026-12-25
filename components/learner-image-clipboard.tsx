"use client";

import { useEffect, useLayoutEffect, useReducer, useState } from "react";
import { XIcon } from "lucide-react";
import { claimClipboardImages, ClipboardImageDraft, type ClipboardImage } from "./clipboard-images";
import type { CaptureClipboardSubmission } from "./plugin-submission-adapters";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { useSessionMermaid } from "@/components/session-mermaid";

/** Images picked with the paperclip under an answer dock (owner, 2026-12-18): a window event carrying `File[]`, taken
 *  by the enabled draft of a dock that opts in (`takesPickedImages`), exactly like pasted images; the composer does not. */
export const ATTACH_IMAGES_EVENT = "lh:attach-images";

/** Native field owners choose the draft lifetime; the hook only binds the
 * eligible editor, rendering and acknowledgment to that draft. */
export function useLearnerImageClipboard(enabled: boolean, owner?: ClipboardImageDraft, onRemove?: () => void, takesPickedImages = false) {
	const controller = useOptionalInteractionLayers();
	const [local] = useState(() => new ClipboardImageDraft());
	const draft = owner ?? local;
	const [, refresh] = useReducer(n => n + 1, 0);
	const [hidden, setHidden] = useState<{ draft: ClipboardImageDraft; ids: ReadonlySet<number> }>();
	useEffect(() => {
		if (!enabled || !takesPickedImages) return;
		const attach = (event: Event) => {
			const files = (event as CustomEvent<File[]>).detail;
			if (Array.isArray(files) && files.length) { draft.add(files); refresh(); }
		};
		window.addEventListener(ATTACH_IMAGES_EVENT, attach);
		return () => window.removeEventListener(ATTACH_IMAGES_EVENT, attach);
	}, [enabled, takesPickedImages, draft]);
	// ⌘V with no field in focus, as right after the problem page opens: the pictures still go with the open answer
	useEffect(() => {
		if (!enabled || !takesPickedImages) return;
		const paste = (event: ClipboardEvent) => {
			const target = event.target as HTMLElement | null;
			if (event.defaultPrevented || target?.closest?.('input, textarea, [contenteditable="true"]')) return;
			// a dialog in front (settings, the clear question) is not the answer
			if (document.querySelector('[aria-modal="true"]')) return;
			claimClipboardImages(event, files => { draft.add(files); refresh(); });
		};
		window.addEventListener("paste", paste);
		return () => window.removeEventListener("paste", paste);
	}, [enabled, takesPickedImages, draft]);
	const captureFrom = (source: ClipboardImageDraft): ReturnType<CaptureClipboardSubmission> => {
		const captured = source.capture(refresh);
		const preview = { draft: source, ids: captured.ids };
		const restore = () => setHidden(current => current === preview ? undefined : current);
		return {
			files: captured.files,
			// Retain the original order, full attachment budget and opening
			// handoff until the ACK. A refusal just shows the originals again.
			hide: () => { if (captured.files.length) setHidden(preview); },
			restore,
			accepted: () => { captured.accepted(); restore(); },
		};
	};
	return {
		images: hidden?.draft === draft ? draft.images.filter(image => !hidden.ids.has(image.id)) : draft.images,
		notice: draft.notice,
		capture: () => captureFrom(draft),
		captureFrom,
		add: (files: readonly File[]) => { draft.add(files); refresh(); },
		remove: (id: number) => { draft.remove(new Set([id])); onRemove?.(); refresh(); },
		onPasteImages(event: ClipboardEvent) {
			if (enabled && isInteractionScopeEligible(event.currentTarget as HTMLElement, controller)) {
				claimClipboardImages(event, files => { draft.add(files); refresh(); });
			}
		},
	};
}

function ClipboardThumbnail({ image, label, remove }: { image: ClipboardImage; label: string; remove(): void }) {
	const preview = useSessionMermaid()?.openImage;
	const [url, setUrl] = useState("");
	useLayoutEffect(() => {
		const next = URL.createObjectURL(image.file);
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [image.file]);
	// eslint-disable-next-line @next/next/no-img-element -- An unsent local object URL is only available in this browser.
	const thumbnail = url && <img src={url} alt={label} className="size-full object-contain" draggable={false} />;
	return <li className="relative h-20 w-24 shrink-0 overflow-hidden rounded-lg border bg-background">
		{preview ? <button type="button" className="block size-full cursor-zoom-in" aria-label={`Preview ${label}`} onClick={event => {
			const image = event.currentTarget.querySelector("img");
			if (image?.naturalWidth && image.naturalHeight) preview({ src: url, width: image.naturalWidth, height: image.naturalHeight });
		}}>{thumbnail}</button> : thumbnail}
		<button type="button" aria-label={`Remove ${label}`} onClick={remove}
			className="absolute top-0.5 right-0.5 grid size-7 place-items-center rounded-full bg-black/65 text-white hover:bg-black/80 touch:size-9">
			<XIcon className="size-3.5" aria-hidden="true" />
		</button>
	</li>;
}

export type LearnerImageClipboard = ReturnType<typeof useLearnerImageClipboard>;

export function LearnerImageStrip({ clipboard }: { clipboard: LearnerImageClipboard }) {
	return <>
		{clipboard.images.length > 0 && <ul aria-label="Images to send" data-testid="pending-images" className="flex min-w-0 gap-2 overflow-x-auto px-2 pt-2">
			{clipboard.images.map((image, index) => <ClipboardThumbnail key={image.id} image={image} label={image.file.name || `pasted image ${index + 1}`} remove={() => clipboard.remove(image.id)} />)}
		</ul>}
		{clipboard.notice && <p role="status" className="px-2 pt-1 text-xs text-muted-foreground">{clipboard.notice}</p>}
	</>;
}
