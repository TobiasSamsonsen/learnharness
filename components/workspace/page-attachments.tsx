"use client";

import { XIcon } from "lucide-react";
import { LearnerImageStrip, type LearnerImageClipboard } from "@/components/learner-image-clipboard";
import type { PreparedPhoto } from "@/components/photo-answer";

/** The pictures attached to the answer, below the page: sent to the tutor as they are, never part of the drawing. */
export function AttachmentTray({ clipboard, photo, onRemovePhoto }: { clipboard: LearnerImageClipboard; photo: PreparedPhoto | null; onRemovePhoto: () => void }) {
	const count = clipboard.images.length + (photo ? 1 : 0);
	if (count === 0 && !clipboard.notice) return null;
	return (
		<section data-ink-hole="" data-testid="attachment-tray" aria-label="Attached to your answer" className="relative z-20 shrink-0 border-t border-border/60 bg-container-low px-3 pt-2.5 pb-3">
			{count > 0 && <p className="px-2 text-sm font-medium text-muted-foreground">Attached to your answer · {count} {count === 1 ? "image" : "images"}</p>}
			<div className="flex min-w-0 items-end overflow-x-auto">
				{photo && (
					<span className="relative ml-2 h-20 w-24 shrink-0 overflow-hidden rounded-lg border bg-background">
						{/* eslint-disable-next-line @next/next/no-img-element -- a blob: URL of the photo just taken */}
						<img src={photo.previewUrl} alt="Your photo" className="size-full object-contain" />
						<button type="button" aria-label="Remove the photo" onClick={onRemovePhoto} className="absolute top-0.5 right-0.5 grid size-7 place-items-center rounded-full bg-black/65 text-white hover:bg-black/80 touch:size-9"><XIcon className="size-3.5" aria-hidden /></button>
					</span>
				)}
				<div className="min-w-0"><LearnerImageStrip clipboard={clipboard} /></div>
			</div>
		</section>
	);
}

/** The pictures waiting to go with the work, on the typing page of a problem or a question (fork-switches.ts `imagesOnPage`). */
export function PageAttachments({ clipboard, photo, onRemovePhoto }: { clipboard: LearnerImageClipboard; photo: PreparedPhoto | null; onRemovePhoto: () => void }) {
	if (clipboard.images.length === 0 && !photo) return null;
	return (
		<div data-testid="page-attachments" className="mt-4 flex flex-col items-start gap-2 pl-11 *:max-w-full">
			<LearnerImageStrip clipboard={clipboard} />
			{photo && (
				<span className="relative ml-2 inline-block">
					{/* eslint-disable-next-line @next/next/no-img-element -- a blob: URL of the photo just taken */}
					<img src={photo.previewUrl} alt="Your photo" className="max-h-56 rounded-2xl" />
					<button type="button" aria-label="Remove the photo" onClick={onRemovePhoto} className="m3-target absolute top-2 right-2 grid size-9 place-items-center rounded-full bg-black/65 text-white"><XIcon className="size-4" /></button>
				</span>
			)}
		</div>
	);
}
