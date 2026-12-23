"use client";

import { XIcon } from "lucide-react";
import { LearnerImageStrip, type LearnerImageClipboard } from "@/components/learner-image-clipboard";
import type { PreparedPhoto } from "@/components/photo-answer";

/** The pictures waiting to go with the work, on the typing page of a problem or a question. */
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
