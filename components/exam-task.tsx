"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { XIcon } from "lucide-react";
import { sendTaskInk, taskKey } from "@/components/exam-work";
import { PhotoError, preparePhoto, releasePhoto } from "@/components/photo-answer";
import { SketchView } from "@/components/sketch/sketch-view";
import { useKeptPage } from "@/components/sketch/kept-page";
import { useCamera } from "@/components/use-camera";
import type { PaperAttempt, PaperTask, SketchPayload, TaskAnswer } from "@/src/core";

/** Save one task's work on the server. The new answer, or why not. */
export type SaveTask = (taskId: string, change: { text?: string; sketch?: SketchPayload; removePhoto?: string }) => Promise<{ answer: TaskAnswer } | { error: string }>;

const NO_CHECKS = null;

/**
 * One exam task on the problem page (components/sketch/sketch-view.tsx): the pen, the typed lines and photos, as for any problem,
 * but nobody answers. The page is saved as it is worked on; Done only closes it, and one problem at a time it is handed in there.
 */
export function ExamTaskPage({ attempt, task, statement, figure, minutesLeft, answer, flushRef: outerFlush, onSave, onClose, onHandIn }: {
	attempt: PaperAttempt;
	task: PaperTask;
	statement: string;
	/** The page with the figure the task needs. */
	figure?: ReactNode;
	/** Null without a clock. */
	minutesLeft: number | null;
	answer: TaskAnswer | undefined;
	/** Set while the page is open: saves what is typed at once. */
	flushRef?: RefObject<(() => Promise<boolean>) | null>;
	onSave: SaveTask;
	onClose: () => void;
	/** One problem at a time: the page's main button hands this one in. Null when it went, else why not. */
	onHandIn?: () => Promise<string | null>;
}) {
	const key = taskKey(attempt.id, task.id);
	const [text, setText] = useState(answer?.text ?? "");
	const [error, setError] = useState<string | null>(null);
	const [uploading, setUploading] = useState(false);
	const { status } = useKeptPage(attempt.id, key, answer?.ink ?? null);

	// typing is saved a moment after it stops, and when the page goes away
	const waiting = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
	const save = useRef(onSave);
	save.current = onSave;
	const flush = async (): Promise<boolean> => {
		const next = waiting.current;
		if (!next) return true;
		clearTimeout(next.timer);
		waiting.current = null;
		const saved = await save.current(task.id, { text: next.text });
		if ("error" in saved) {
			// kept, so that the next save carries it
			waiting.current ??= { text: next.text, timer: setTimeout(() => void flush(), 5000) };
			setError(saved.error);
			return false;
		}
		setError(null);
		return true;
	};
	const flushRef = useRef(flush);
	flushRef.current = flush;
	const type = (value: string) => {
		setText(value);
		clearTimeout(waiting.current?.timer);
		waiting.current = { text: value, timer: setTimeout(() => void flushRef.current(), 800) };
	};
	useEffect(() => {
		const leave = () => void flushRef.current();
		window.addEventListener("pagehide", leave);
		if (outerFlush) outerFlush.current = () => flushRef.current();
		return () => { window.removeEventListener("pagehide", leave); if (outerFlush) outerFlush.current = null; leave(); };
	}, [outerFlush]);

	const leaving = useRef(false);
	/** Everything on the page is on the server, or the page stays open and says so. */
	const done = async () => {
		if (leaving.current) return;
		leaving.current = true;
		const typed = await flush();
		const drawn = await sendTaskInk(attempt.id, task.id, answer?.ink, onSave);
		leaving.current = false;
		if (drawn !== null) setError(drawn);
		if (typed && drawn === null) onClose();
	};

	const addPhotos = async (files: File[]) => {
		if (files.length === 0) return;
		setUploading(true);
		setError(null);
		try {
			for (const file of files) {
				const photo = await preparePhoto(file);
				const saved = await onSave(task.id, { sketch: photo.payload });
				releasePhoto(photo);
				if ("error" in saved) { setError(saved.error); break; }
			}
		} catch (err) {
			setError(err instanceof PhotoError ? err.message : "The photo could not be used.");
		} finally {
			setUploading(false);
		}
	};
	const camera = useCamera((files) => void addPhotos(files));
	const input = useRef<HTMLInputElement>(null);
	const photos = answer?.photos ?? [];
	const time = minutesLeft === null ? "" : minutesLeft >= 0 ? ` · ${minutesLeft} min left` : " · time is up";

	return (
		<>
			{camera.node}
			<input ref={input} type="file" accept="image/*" multiple hidden data-testid="exam-image-input" onChange={(e) => { const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ""; void addPhotos(files); }} />
			<SketchView
				key={key}
				label={`Task ${task.label}${time}`}
				statement={statement}
				inkKey={key}
				keptStatus={status}
				onClose={() => void done()}
				work={{
					text,
					onText: type,
					onSend: async (_mark, sketch, accepted) => {
						if (sketch) {
							const saved = await onSave(task.id, { sketch });
							if ("error" in saved) { setError(saved.error); return false; }
							accepted?.();
						}
						if (!(await flush())) return true;
						const refused = onHandIn ? await onHandIn() : null;
						if (refused !== null) setError(refused);
						else onClose();
						return true;
					},
					reply: NO_CHECKS,
					canDraw: true,
					askSure: false,
					figure,
					alone: true,
					sendLabel: onHandIn ? "Hand in" : "Done",
					onImage: () => input.current?.click(),
					onPhoto: camera.available ? camera.open : undefined,
					onPasteImages: (e) => {
						const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
						if (files.length === 0) return;
						e.preventDefault();
						void addPhotos(files);
					},
					onDropImages: (files) => void addPhotos(files.filter((f) => f.type.startsWith("image/"))),
					hasAttachments: photos.length > 0,
					note: error ?? (uploading ? "Adding the photo…" : null),
					tray: photos.length > 0 ? (
						<ul data-testid="exam-photos" data-ink-hole="" className="flex shrink-0 gap-2 overflow-x-auto px-3 py-2">
							{photos.map((p, i) => (
								<li key={p.id} className="relative shrink-0">
									{/* eslint-disable-next-line @next/next/no-img-element -- the learner's own photo, served by this app */}
									<img src={`/api/chats/${attempt.id}/sketches/${p.id}/0?format=png`} alt={`Photo ${i + 1}`} className="h-20 rounded-xl" />
									<button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => void onSave(task.id, { removePhoto: p.id })} className="lh-touch absolute top-1 right-1 grid size-7 place-items-center rounded-full bg-background/90"><XIcon className="size-4" /></button>
								</li>
							))}
						</ul>
					) : undefined,
				}}
			/>
		</>
	);
}

