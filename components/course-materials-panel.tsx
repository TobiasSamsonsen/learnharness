"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CameraIcon, ChevronDownIcon, ChevronUpIcon, FileTextIcon, ImageIcon, LinkIcon, Loader2Icon, RotateCcwIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { MATERIAL_ACCEPT, isMaterialUrl, type LessonMaterial, type ViewableSource } from "@/src/core";
import { useCamera } from "@/components/use-camera";
import { addLink, fetchMaterials, materialsPath, retryMaterials, uploadFiles } from "@/components/materials-client";
import { materialStatusLine } from "@/components/materials-control";
import { SourceSheet, SourceView } from "@/components/source-viewer";
import { cn } from "@/lib/utils";

/**
 * Inline curriculum sources manager reused by both Onboarding Step 2 and the
 * active course's Materials & Notes tab. Supports drag-and-drop uploads, file
 * picker, camera capture, web links, live reading status polling, retry, and delete.
 */

const UNREACHABLE = "Could not reach the server — try again.";

function KindIcon({ kind }: { kind: LessonMaterial["kind"] }) {
	const cls = "size-4 shrink-0 text-muted-foreground";
	if (kind === "web") return <LinkIcon className={cls} />;
	if (kind === "image") return <ImageIcon className={cls} />;
	return <FileTextIcon className={cls} />;
}

export function CourseMaterialsPanel({
	courseId,
	onMaterialsChange,
	compact = false,
	compactWhenPopulated = false,
	hint,
	onMaterialAdded,
	collapseAfter,
}: {
	courseId: string;
	onMaterialsChange?: (materials: LessonMaterial[]) => void;
	compact?: boolean;
	/** When true and at least one source exists, render a compact inline add bar instead of the full dropzone. */
	compactWhenPopulated?: boolean;
	hint?: string;
	onMaterialAdded?: () => void;
	/** When set and the course has more sources than this count, show only the first N with a toggle button. */
	collapseAfter?: number;
}) {
	const [materials, setMaterials] = useState<LessonMaterial[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [url, setUrl] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [dragging, setDragging] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const fileRef = useRef<HTMLInputElement>(null);
	const [reading, setReading] = useState<{ id: string; page: number } | null>(null);
	const readable: ViewableSource[] = materials.map((m) => ({ owner: courseId, id: m.id, name: m.name, kind: m.kind, pages: m.pages, url: m.url, elsewhere: m.originalElsewhere }));
	const shownSource = reading && readable.find((s) => s.id === reading.id);

	const onChangeRef = useRef(onMaterialsChange);
	onChangeRef.current = onMaterialsChange;

	const refresh = useCallback(async () => {
		const list = await fetchMaterials(courseId);
		setMaterials(list);
		setLoaded(true);
		onChangeRef.current?.(list);
	}, [courseId]);

	useEffect(() => {
		// no connection: the list as it was stands, and the next refresh tries again
		void refresh().catch(() => {});
	}, [refresh]);

	const readingCount = materials.filter((m) => m.status === "reading").length;
	const failedCount = materials.filter((m) => m.status === "error").length;

	useEffect(() => {
		if (readingCount === 0) return;
		const id = setInterval(() => {
			void refresh().catch(() => {});
		}, 2000);
		return () => clearInterval(id);
	}, [readingCount, refresh]);

	const handleFiles = async (files: readonly File[]) => {
		if (files.length === 0) return;
		setBusy(true);
		setError(null);
		try {
			const err = await uploadFiles(courseId, files);
			if (err) setError(err);
			await refresh();
			if (!err) {
				setExpanded(true);
				onMaterialAdded?.();
			}
		} catch {
			setError(UNREACHABLE);
		} finally {
			setBusy(false);
		}
	};

	const handleAddLink = async () => {
		const trimmed = url.trim();
		if (!trimmed) return;
		if (!isMaterialUrl(trimmed)) {
			setError("Enter a valid http:// or https:// URL.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const err = await addLink(courseId, trimmed);
			if (err) {
				setError(err);
			} else {
				setUrl("");
				setExpanded(true);
				await refresh();
				onMaterialAdded?.();
			}
		} catch {
			setError(UNREACHABLE);
		} finally {
			setBusy(false);
		}
	};

	const handleRetry = async (materialId?: string) => {
		setBusy(true);
		setError(null);
		try {
			const result = await retryMaterials(courseId, materialId);
			if (result.error) setError(result.error);
			if (result.materials) {
				setMaterials(result.materials);
				onChangeRef.current?.(result.materials);
			} else {
				await refresh();
			}
		} catch {
			setError(UNREACHABLE);
		} finally {
			setBusy(false);
		}
	};

	const handleRemove = async (materialId: string) => {
		setBusy(true);
		setError(null);
		try {
			const res = await fetch(`${materialsPath(courseId)}/${materialId}`, { method: "DELETE" });
			if (!res.ok) setError(`Could not remove source (${res.status}).`);
			await refresh();
		} catch {
			setError(UNREACHABLE);
		} finally {
			setBusy(false);
		}
	};

	const camera = useCamera((files) => {
		void handleFiles(files);
	});

	const canCollapse = collapseAfter !== undefined && materials.length > collapseAfter;
	const shownMaterials = canCollapse && !expanded ? materials.slice(0, collapseAfter) : materials;
	const hiddenCount = canCollapse ? materials.length - collapseAfter : 0;
	const useCompactBar = compactWhenPopulated && loaded && materials.length > 0;

	return (
		<div className="space-y-4" data-testid="course-materials-panel">
			<div
				onDragOver={(e) => {
					e.preventDefault();
					setDragging(true);
				}}
				onDragLeave={() => setDragging(false)}
				onDrop={(e) => {
					e.preventDefault();
					setDragging(false);
					const files = Array.from(e.dataTransfer.files);
					void handleFiles(files);
				}}
				className={cn(
					"rounded-xl border border-dashed transition-colors",
					useCompactBar ? "bg-card/70 p-3.5" : compact ? "bg-card/60 p-3.5" : "bg-card/60 p-4 sm:p-5",
					dragging ? "border-primary bg-primary/5" : "border-border/60",
				)}
			>
				{useCompactBar ? (
					<div className="space-y-2">
						<div className="flex flex-wrap items-center gap-2">
							<button
								type="button"
								disabled={busy}
								data-testid="course-materials-add-files"
								onClick={() => fileRef.current?.click()}
								className="m3-button lh-press m3-target inline-flex shrink-0 items-center justify-center gap-1.5 bg-container-high px-3.5 text-sm font-semibold text-foreground hover:bg-container-highest disabled:opacity-50"
							>
								<UploadIcon className="size-4 shrink-0" />
								Add files
							</button>
							{camera.available && (
								<button
									type="button"
									disabled={busy}
									data-testid="course-materials-camera"
									onClick={() => camera.open()}
									className="m3-button lh-press m3-target inline-flex shrink-0 items-center justify-center gap-1.5 bg-container-high px-3.5 text-sm font-semibold text-foreground hover:bg-container-highest disabled:opacity-50"
								>
									<CameraIcon className="size-4 shrink-0" />
									Camera
								</button>
							)}
							<form
								className="flex min-w-[150px] flex-1 items-center gap-2"
								onSubmit={(e) => {
									e.preventDefault();
									void handleAddLink();
								}}
							>
								<input
									type="url"
									value={url}
									onChange={(e) => setUrl(e.target.value)}
									placeholder="https://… (add a course page or online PDF)"
									aria-label="Web link URL"
									data-testid="course-materials-url-input"
									className="lh-input h-9 min-w-0 flex-1 rounded-full border border-transparent bg-container px-3.5 font-prose text-xs text-foreground outline-none focus:border-primary"
								/>
								<button
									type="submit"
									disabled={busy || url.trim() === ""}
									data-testid="course-materials-add-link"
									className="m3-button lh-press m3-target inline-flex shrink-0 items-center justify-center gap-1.5 bg-container-high px-3.5 text-sm font-semibold text-foreground hover:bg-container-highest disabled:pointer-events-none disabled:opacity-50"
								>
									<LinkIcon className="size-4 shrink-0" />
									Add link
								</button>
							</form>
						</div>
						{hint && <p className="font-prose text-xs text-muted-foreground">{hint}</p>}
					</div>
				) : (
					<>
						<div className="flex flex-col items-center gap-2 text-center">
							<div className="flex size-10 items-center justify-center rounded-full bg-container text-muted-foreground">
								<UploadIcon className="size-4" />
							</div>
							<div>
								<p className="font-prose text-sm font-medium text-foreground">Drop syllabus, slides, notes, or past exams</p>
								<p className="mt-0.5 font-prose text-xs text-muted-foreground">
									{hint ?? "PDF, Markdown, text, or images (up to 100 MB each). Past exams help prioritize skills."}
								</p>
							</div>
							<div className="mt-2 flex flex-wrap items-center justify-center gap-2">
								<button
									type="button"
									disabled={busy}
									data-testid="course-materials-add-files"
									onClick={() => fileRef.current?.click()}
									className="m3-button lh-press m3-target inline-flex items-center justify-center gap-1.5 bg-container-high px-4 text-sm font-semibold text-foreground hover:bg-container-highest disabled:opacity-50"
								>
									<UploadIcon className="size-4 shrink-0" />
									Add files
								</button>
								{camera.available && (
									<button
										type="button"
										disabled={busy}
										data-testid="course-materials-camera"
										onClick={() => camera.open()}
										className="m3-button lh-press m3-target inline-flex items-center justify-center gap-1.5 bg-container-high px-4 text-sm font-semibold text-foreground hover:bg-container-highest disabled:opacity-50"
									>
										<CameraIcon className="size-4 shrink-0" />
										Camera
									</button>
								)}
							</div>
						</div>

						<form
							className="mt-4 flex flex-col gap-2 border-t border-border/40 pt-4 sm:flex-row"
							onSubmit={(e) => {
								e.preventDefault();
								void handleAddLink();
							}}
						>
							<input
								type="url"
								value={url}
								onChange={(e) => setUrl(e.target.value)}
								placeholder="https://… (add a course page or online PDF)"
								aria-label="Web link URL"
								data-testid="course-materials-url-input"
								className="lh-input min-w-0 flex-1 rounded-xl border border-transparent bg-container px-3 py-2 font-prose text-sm text-foreground outline-none focus:border-primary"
							/>
							<button
								type="submit"
								disabled={busy || url.trim() === ""}
								data-testid="course-materials-add-link"
								className="m3-button lh-press m3-target inline-flex shrink-0 items-center justify-center gap-1.5 bg-container-high px-4 text-sm font-semibold text-foreground hover:bg-container-highest disabled:pointer-events-none disabled:opacity-50"
							>
								<LinkIcon className="size-4 shrink-0" />
								Add link
							</button>
						</form>
					</>
				)}

				<input
					ref={fileRef}
					type="file"
					multiple
					accept={MATERIAL_ACCEPT}
					className="hidden"
					data-testid="course-materials-file-input"
					onChange={(e) => {
						const files = Array.from(e.target.files ?? []);
						e.target.value = "";
						void handleFiles(files);
					}}
				/>
			</div>

			{error && (
				<p role="alert" data-testid="course-materials-error" className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
					{error}
				</p>
			)}

			{loaded && materials.length > 0 && (
				<div className="space-y-2" data-testid="course-materials-list">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-xs font-medium text-muted-foreground">
							{materials.length === 1 ? "1 source" : `${materials.length} sources`}
							{readingCount > 0 ? ` · ${readingCount} reading…` : ""}
						</span>
						{failedCount > 1 && (
							<button
								type="button"
								disabled={busy}
								onClick={() => void handleRetry()}
								data-testid="course-materials-retry-all"
								className="lh-touch inline-flex items-center justify-center gap-1 rounded-full bg-container-high px-2 py-1 text-xs text-foreground transition-colors hover:bg-container-highest disabled:opacity-50"
							>
								<RotateCcwIcon className="size-3 shrink-0" />
								Retry failed ({failedCount})
							</button>
						)}
					</div>

					<div className="overflow-hidden rounded-xl bg-container-low">
						<ul className="divide-y divide-border/35">
							{shownMaterials.map((m) => (
								<li key={m.id} data-testid={`course-material-${m.id}`} className="flex items-center gap-3 px-3.5 py-2.5">
									<div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-container">
										{m.status === "reading" ? <Loader2Icon className="size-4 animate-spin text-primary" /> : <KindIcon kind={m.kind} />}
									</div>
									<div className="min-w-0 flex-1">
										<button type="button" data-testid={`course-material-open-${m.id}`} title={`Open ${m.name}`} onClick={() => setReading({ id: m.id, page: 1 })} className="lh-touch block max-w-full truncate text-left text-sm font-medium text-foreground underline-offset-2 hover:underline">{m.name}</button>
										<div
											className={cn(
												"truncate text-xs",
												m.status === "error" ? "text-error" : m.status === "reading" ? "text-primary" : "text-muted-foreground",
											)}
										>
											{materialStatusLine(m)}
										</div>
									</div>
									<div className="flex shrink-0 items-center gap-1">
										{m.status === "error" && (
											<button
												type="button"
												disabled={busy}
												aria-label={`Retry reading ${m.name}`}
												onClick={() => void handleRetry(m.id)}
												className="lh-touch inline-flex items-center justify-center gap-1 rounded-full bg-container-high px-2 py-1 text-xs text-foreground transition-colors hover:bg-container-highest disabled:opacity-50"
											>
												<RotateCcwIcon className="size-3 shrink-0" />
												Retry
											</button>
										)}
										<button
											type="button"
											disabled={busy}
											aria-label={`Remove ${m.name}`}
											onClick={() => void handleRemove(m.id)}
											className="lh-touch inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
										>
											<Trash2Icon className="size-3.5 shrink-0" />
										</button>
									</div>
								</li>
							))}
						</ul>
						{canCollapse && (
							<button
								type="button"
								data-testid="course-materials-toggle"
								aria-expanded={expanded}
								onClick={() => setExpanded((v) => !v)}
								className="lh-touch inline-flex w-full items-center justify-center gap-1.5 border-t border-border/50 px-3.5 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
							>
								{expanded ? (
									<>
										<ChevronUpIcon className="size-3.5 shrink-0" />
										Show fewer sources
									</>
								) : (
									<>
										<ChevronDownIcon className="size-3.5 shrink-0" />
										Show all {materials.length} sources ({hiddenCount} more)
									</>
								)}
							</button>
						)}
					</div>
				</div>
			)}

			{loaded && materials.length === 0 && (
				<p className="text-center text-xs text-muted-foreground" data-testid="course-materials-empty">
					No sources yet. Add slides, notes or old exams, and lessons can use them.
				</p>
			)}

			{camera.node}
			{shownSource && (
				<SourceSheet host={document.body} onClose={() => setReading(null)}>
					<SourceView source={shownSource} page={reading.page} sources={readable} onShow={(s, page) => setReading({ id: s.id, page })} />
				</SourceSheet>
			)}
		</div>
	);
}
