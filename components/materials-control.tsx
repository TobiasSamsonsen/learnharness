"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { CameraIcon, FileTextIcon, ImageIcon, LinkIcon, Loader2Icon, PaperclipIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { usePopoverDismiss } from "./popover-dismiss.ts";
import { MATERIAL_ACCEPT, isMaterialUrl, type LessonMaterial } from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { SourceViewerContext } from "@/components/source-citation-link";
import { useCamera } from "@/components/use-camera";
import { Hint } from "@/components/ui/hint";
import { CONTROL_CLASS, ROW_LABEL_CLASS, type ControlVariant } from "@/components/control-variant";
import {
	addLink,
	draftKey,
	draftMaterials,
	fetchMaterials,
	materialsPath,
	retryMaterials,
	uploadFiles,
	useDraftMaterials,
	type DraftMaterial,
} from "@/components/materials-client";

/**
 * The Sources pill (fork addition, 2026-10-24) — the stats bar's source
 * material control, beside the language and model pills:
 *
 *   chat mode (chatId)  the lesson's materials (GET /api/chats/:id/materials),
 *                       each with its reading status; add files or a link,
 *                       remove — the next turn uses the change.
 *   draft mode          what the new-lesson screen will attach: held in the
 *                       draft store and uploaded right after the lesson is
 *                       created (materials-client.ts).
 *   course mode         a course's curriculum (courseId — fork addition,
 *                       docs/courses.md): the chat mode against the course's
 *                       endpoint; `onChange` tells the course page.
 */

/** One row's status line. Pure — exported for pins. */
export function materialStatusLine(m: LessonMaterial): string {
	if (m.status === "reading") return m.queued ? "queued" : "reading…";
	if (m.status === "error") return `not read${m.error ? ` — ${m.error}` : ""}`;
	const base = m.kind === "pdf" && m.pages ? `${m.pages} pages` : m.kind === "web" ? "web page" : m.kind === "image" ? "image" : "text";
	return m.originalElsewhere ? `${base} · original on another device` : base;
}

/** The pill's label. Pure. */
export function sourcesLabel(count: number, reading: number, failed = 0): string {
	if (reading > 0) return failed > 0 ? `Reading ${reading}… · ${failed} failed` : `Reading ${reading}…`;
	if (count === 0) return "Sources";
	return failed > 0 ? `Sources · ${count} · ${failed} failed` : `Sources · ${count}`;
}

function KindIcon({ kind }: { kind: LessonMaterial["kind"] | "file" | "link" }) {
	const cls = "size-3.5 shrink-0 text-muted-foreground";
	if (kind === "web" || kind === "link") return <LinkIcon className={cls} />;
	if (kind === "image") return <ImageIcon className={cls} />;
	return <FileTextIcon className={cls} />;
}

export function MaterialsControl({
	chatId: lessonId,
	courseId,
	onChange,
	variant = "pill",
}: {
	chatId?: string;
	courseId?: string;
	/** Course mode: the materials as read, after every refresh. */
	onChange?: (materials: LessonMaterial[]) => void;
	/** pill: the floating chrome (the course page) · edge: the quiet
	 *  button on the composer shell's bottom edge (owner, 2026-10-25). */
	variant?: ControlVariant;
}) {
	// One owner id for the requests: the course's, else the lesson's.
	const chatId = courseId ?? lessonId;
	const draft = useDraftMaterials();
	const [materials, setMaterials] = useState<LessonMaterial[]>([]);
	const [open, setOpen] = useState(false);
	const [url, setUrl] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	// in a session a source opens beside the chat; its course's sources are listed with it, to read and not to change
	const viewer = useContext(SourceViewerContext);
	const fromCourse = courseId ? [] : (viewer?.sources.filter((s) => s.owner !== lessonId) ?? []);
	const openSource = (id: string, opener: HTMLElement) => {
		const source = viewer?.sources.find((s) => s.id === id);
		if (!viewer || !source) return;
		setOpen(false);
		viewer.open(source, 1, containerRef.current?.querySelector("button") ?? opener);
	};

	const read = useCallback(() => {
		if (chatId)
			void fetchMaterials(chatId)
				.then((list) => {
					setMaterials(list);
					onChange?.(list);
				})
				.catch(() => {});
	}, [chatId, onChange]);
	useEffect(read, [read]);
	// poll while anything is still being read
	const reading = materials.filter((m) => m.status === "reading").length;
	useEffect(() => {
		if (!chatId || reading === 0) return;
		const id = setInterval(read, 2000);
		return () => clearInterval(id);
	}, [chatId, reading, read]);

	// Outside pointerdown, Esc and the Android back close it through the shared popup layer (interaction-layers.tsx).
	usePopoverDismiss(containerRef, open, () => setOpen(false));

	const addFiles = async (files: File[]) => {
		if (files.length === 0) return;
		setError(null);
		if (!chatId) {
			draftMaterials.add(files.map((file): DraftMaterial => ({ key: draftKey(), kind: "file", file })));
			return;
		}
		setBusy(true);
		const err = await uploadFiles(chatId, files).catch(() => "upload failed");
		setBusy(false);
		if (err) setError(err);
		read();
	};

	const camera = useCamera(addFiles);

	const submitLink = async () => {
		const value = url.trim();
		if (!isMaterialUrl(value)) {
			setError("Enter an http(s) link");
			return;
		}
		setError(null);
		if (!chatId) {
			draftMaterials.add([{ key: draftKey(), kind: "link", url: value }]);
			setUrl("");
			return;
		}
		setBusy(true);
		const err = await addLink(chatId, value).catch(() => "could not add the link");
		setBusy(false);
		if (err) setError(err);
		else setUrl("");
		read();
	};

	const remove = async (id: string) => {
		if (!chatId) {
			draftMaterials.remove(id);
			return;
		}
		await fetch(`${materialsPath(chatId)}/${id}`, { method: "DELETE" }).catch(() => {});
		read();
	};

	const retry = async (id?: string) => {
		if (!chatId) return;
		setError(null);
		setBusy(true);
		const res = await retryMaterials(chatId, id).catch(() => ({ error: "could not retry" }) as { materials?: LessonMaterial[]; error?: string });
		setBusy(false);
		if (res.error) setError(res.error);
		if (res.materials) {
			setMaterials(res.materials);
			onChange?.(res.materials);
		} else {
			read();
		}
	};

	const count = chatId ? materials.length : draft.length;
	const failed = chatId ? materials.filter((m) => m.status === "error").length : 0;
	const retryableFailed = chatId ? materials.filter((m) => m.status === "error" && !m.originalElsewhere) : [];
	return (
		<div ref={containerRef} className="relative flex items-center" data-testid="materials-control">
			<Hint label={courseId ? "This course's curriculum" : chatId ? "This lesson's source material" : "Source material for the new lesson"} side="bottom">
				<button
					type="button"
					data-testid="stats-materials"
					aria-expanded={open}
					onClick={() => {
						setOpen((o) => !o);
						setError(null);
					}}
					className={CONTROL_CLASS[variant]}
				>
					{reading > 0 ? <Loader2Icon className="size-3.5 animate-spin" /> : variant !== "row" && <PaperclipIcon className="size-3.5 text-muted-foreground" />}
					{variant === "row" && <span className={ROW_LABEL_CLASS}>Sources</span>}
					<span className="text-card-foreground">{variant === "row" && count === 0 && reading === 0 && failed === 0 ? "None" : sourcesLabel(count, chatId ? reading : 0, failed)}</span>
				</button>
			</Hint>
			{camera.node}
			<input
				ref={fileRef}
			type="file"
			multiple
				accept={MATERIAL_ACCEPT}
				className="hidden"
				data-testid="materials-file-input"
				onChange={(e) => {
					const files = Array.from(e.currentTarget.files ?? []);
					e.currentTarget.value = ""; // the same file can be picked again
					void addFiles(files);
				}}
			/>
			{open && (
				<MenuShell
					anchorRef={containerRef}
					testid="materials-menu"
					preferredSide={courseId ? "down" : "up"}
					menuClass="flex w-80 flex-col gap-1 rounded-xl border bg-card p-2 text-xs shadow-xl"
				>
					<div className="px-1 pb-1 text-xs text-muted-foreground">
						{courseId
							? "The curriculum: everything the course should teach. The course planner turns it into the skill map; every course session can read it."
							: "The material sets the lesson's target; teaching uses its definitions, notation and terms and cites it."}
					</div>
					{chatId && retryableFailed.length > 0 && (
						<div className="mb-1 flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/40 px-2 py-1" data-testid="materials-retry-banner">
							<span className="text-error">{retryableFailed.length} failed to read</span>
							<button
								type="button"
								disabled={busy}
								data-testid="materials-retry-all"
								onClick={() => void retry()}
								className="flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-0.5 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
							>
								<RotateCcwIcon className="size-3" />
								Retry failed ({retryableFailed.length})
							</button>
						</div>
					)}
					{chatId
						? materials.map((m) => (
								<div key={m.id} className="flex items-center gap-2 rounded-md px-1 py-1" data-testid={`material-${m.id}`}>
									<KindIcon kind={m.kind} />
									<span className="min-w-0 flex-1">
										{viewer?.sources.some((s) => s.id === m.id) ? (
											<button type="button" data-testid={`material-open-${m.id}`} title={`Open ${m.name}`} onClick={(e) => openSource(m.id, e.currentTarget)} className="lh-touch block max-w-full truncate text-left text-foreground underline-offset-2 hover:underline">{m.name}</button>
										) : (
											<span className="block truncate text-foreground" title={m.url ?? m.name}>
												{m.name}
											</span>
										)}
										<span className={`block truncate ${m.status === "error" ? "text-error" : "text-muted-foreground"}`} title={m.error}>
											{materialStatusLine(m)}
										</span>
									</span>
									{m.status === "error" && !m.originalElsewhere && (
										<button
											type="button"
											disabled={busy}
											aria-label={`Retry ${m.name}`}
											title="Retry reading"
											data-testid={`material-retry-${m.id}`}
											onClick={() => void retry(m.id)}
											className="text-muted-foreground hover:text-foreground disabled:opacity-50"
										>
											<RotateCcwIcon className="size-3.5" />
										</button>
									)}
									<button type="button" aria-label={`Remove ${m.name}`} onClick={() => void remove(m.id)} className="text-muted-foreground hover:text-foreground">
										<XIcon className="size-3.5" />
									</button>
								</div>
							))
						: draft.map((d) => (
								<div key={d.key} className="flex items-center gap-2 rounded-md px-1 py-1" data-testid={`draft-material-${d.key}`}>
									<KindIcon kind={d.kind === "link" ? "link" : "file"} />
									<span className="min-w-0 flex-1 truncate text-foreground">{d.kind === "file" ? d.file.name : d.url}</span>
									<button type="button" aria-label="Remove" onClick={() => void remove(d.key)} className="text-muted-foreground hover:text-foreground">
										<XIcon className="size-3.5" />
									</button>
								</div>
							))}
					{count === 0 && <div className="px-1 py-1 text-muted-foreground">No source material yet.</div>}
					{fromCourse.length > 0 && (
						<div data-testid="materials-from-course" className="mt-1 border-t pt-2">
							<div className="px-1 pb-1 text-xs text-muted-foreground">From the course</div>
							<div className="max-h-48 overflow-y-auto">
								{fromCourse.map((s) => (
									<button key={s.id} type="button" onClick={(e) => openSource(s.id, e.currentTarget)} className="lh-touch flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-muted">
										<KindIcon kind={s.kind} />
										<span className="min-w-0 flex-1 truncate text-foreground">{s.name}</span>
									</button>
								))}
							</div>
						</div>
					)}
					<div className="mt-1 flex items-center gap-1.5 border-t pt-2">
						<button
							type="button"
							disabled={busy}
							data-testid="materials-add-files"
							onClick={() => fileRef.current?.click()}
							className="shrink-0 rounded-md border border-border px-2 py-1 transition-colors hover:bg-muted disabled:opacity-50"
						>
							Add files…
							</button>
							{camera.available && (
								<button
									type="button"
									disabled={busy}
									data-testid="materials-camera"
									onClick={camera.open}
									className="flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 transition-colors hover:bg-muted disabled:opacity-50"
								>
									<CameraIcon className="size-3.5" />
									Camera
								</button>
							)}
							<input
							value={url}
							onChange={(e) => setUrl(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") void submitLink();
							}}
							placeholder="or paste a link"
							aria-label="Source link"
							data-testid="materials-link-input"
							disabled={busy}
							className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-1.5 text-xs outline-none placeholder:text-muted-foreground focus:border-muted-foreground/50"
						/>
					</div>
					<div className="px-1 text-xs text-muted-foreground">PDF, text, Markdown, images, a photo, or a web link</div>
					{error && <div className="px-1 text-error" data-testid="materials-error">{error}</div>}
				</MenuShell>
			)}
		</div>
	);
}
