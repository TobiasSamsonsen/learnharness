"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, FileTextIcon, ImageIcon, Loader2Icon, XIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { RichText } from "@/components/rich-text";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PluginSurfaceTarget, ViewableSource } from "@/src/core";
import { useInteractionLayer } from "./interaction-layers";
import { findSurfaceBoundary } from "./plugin-surface-targets";
import { SourceViewerContext, type SourceViewer } from "./source-citation-link";

/**
 * The learner's own sources beside the chat (docs/student-tools.md 5): a page citation in the tutor's text opens the page in
 * the right panel, half the window, and the chat stays on the left. Over a full-screen problem, and on pages without that
 * panel, the same view stands on the right edge by itself.
 */

const ZOOM = [1, 1.4, 2, 3] as const;
const base = (s: ViewableSource) => `/api/sources/${encodeURIComponent(s.owner)}/${encodeURIComponent(s.id)}`;
const pageUrl = (s: ViewableSource, page: number) => `${base(s)}/page/${page}`;

function Quiet({ children, alert = false }: { children: ReactNode; alert?: boolean }) {
	return <p role={alert ? "alert" : "status"} className="m-auto max-w-[36ch] p-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function PdfPages({ source, page, onPage }: { source: ViewableSource; page: number; onPage: (page: number) => void }) {
	const [pages, setPages] = useState(source.pages ?? 0);
	const [zoom, setZoom] = useState(0);
	const [drawn, setDrawn] = useState<string | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const [typed, setTyped] = useState<string | null>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const src = pageUrl(source, page);
	useEffect(() => {
		if (pages > 0) return;
		const gone = new AbortController();
		void fetch(base(source), { signal: gone.signal }).then(async (r) => (r.ok ? ((await r.json()) as { pages?: number }) : null)).then((c) => c?.pages && setPages(c.pages)).catch(() => {});
		return () => gone.abort();
	}, [source, pages]);
	// the page on screen stays until the next one is ready
	useEffect(() => {
		let live = true;
		setFailed(null);
		const img = new Image();
		img.onload = () => {
			if (!live) return;
			setDrawn(src);
			scroller.current?.scrollTo({ top: 0 });
			// reading goes forward
			if (pages === 0 || page < pages) new Image().src = pageUrl(source, page + 1);
		};
		img.onerror = () => {
			if (!live) return;
			void fetch(src).then((r) => r.json() as Promise<{ error?: string }>).then((b) => live && setFailed(b.error ?? "The page could not be shown."), () => live && setFailed("Could not reach the server — try again."));
		};
		img.src = src;
		return () => { live = false; };
	}, [src, source, page, pages]);
	const go = (to: number) => onPage(Math.max(1, pages > 0 ? Math.min(pages, to) : to));
	const step = "lh-touch size-9";
	return (
		<>
			<div
				ref={scroller}
				tabIndex={0}
				aria-label={`Page ${page}${pages ? ` of ${pages}` : ""}`}
				onKeyDown={(e) => {
					if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
					e.preventDefault();
					go(page + (e.key === "ArrowRight" ? 1 : -1));
				}}
				className="relative flex min-h-0 flex-1 overflow-auto bg-container-low p-2 outline-none"
			>
				{failed ? <Quiet alert>{failed}</Quiet> : drawn ? (
					// eslint-disable-next-line @next/next/no-img-element -- a page drawn by this app's own server
					<img data-testid="source-page" data-page={page} src={drawn} alt={`${source.name}, page ${page}`} style={{ width: `${ZOOM[zoom]! * 100}%` }} className={cn("m-auto h-auto max-w-none rounded-sm bg-white shadow-sm transition-opacity", drawn !== src && "opacity-50")} />
				) : <Quiet><Loader2Icon className="mx-auto mb-2 size-5 animate-spin" aria-hidden />Opening the page</Quiet>}
			</div>
			<div className="flex shrink-0 items-center justify-center gap-1 border-t px-2 py-1.5">
				<Button type="button" size="icon" variant="ghost" className={step} aria-label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)}><ChevronLeftIcon className="size-5" /></Button>
				<form
					className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums"
					onSubmit={(e) => {
						e.preventDefault();
						const n = Number(typed);
						if (Number.isInteger(n) && n > 0) go(n);
						setTyped(null);
					}}
				>
					<input
						inputMode="numeric"
						aria-label="Page"
						value={typed ?? String(page)}
						onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
						onFocus={(e) => e.target.select()}
						onBlur={() => setTyped(null)}
						className="h-9 w-12 rounded-lg bg-container text-center text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
					/>
					{pages > 0 && <span>of {pages}</span>}
				</form>
				<Button type="button" size="icon" variant="ghost" className={step} aria-label="Next page" disabled={pages > 0 && page >= pages} onClick={() => go(page + 1)}><ChevronRightIcon className="size-5" /></Button>
				<span className="mx-1 h-5 w-px bg-border" aria-hidden />
				<Button type="button" size="icon" variant="ghost" className={step} aria-label="Smaller" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><ZoomOutIcon className="size-[18px]" /></Button>
				<Button type="button" size="icon" variant="ghost" className={step} aria-label="Larger" disabled={zoom === ZOOM.length - 1} onClick={() => setZoom(zoom + 1)}><ZoomInIcon className="size-[18px]" /></Button>
			</div>
		</>
	);
}

function TextSource({ source }: { source: ViewableSource }) {
	const [content, setContent] = useState<{ text?: string; error?: string } | null>(null);
	useEffect(() => {
		const gone = new AbortController();
		setContent(null);
		void fetch(base(source), { signal: gone.signal }).then((r) => r.json() as Promise<{ text?: string; error?: string }>).then(setContent, () => !gone.signal.aborted && setContent({ error: "Could not reach the server — try again." }));
		return () => gone.abort();
	}, [source]);
	if (!content) return <Quiet>Opening the text</Quiet>;
	if (content.text === undefined) return <Quiet alert>{content.error ?? "The text could not be shown."}</Quiet>;
	return <div tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-5 py-4 outline-none"><RichText prose>{content.text}</RichText></div>;
}

/** One source, at a page, with the way to the others. */
export function SourceView({ source, page, sources, onShow }: {
	source: ViewableSource;
	page: number;
	sources: readonly ViewableSource[];
	onShow: (source: ViewableSource, page: number) => void;
}) {
	return (
		<div data-testid="source-view" className="flex min-h-0 min-w-0 flex-1 flex-col">
			<div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
				{source.kind === "image" ? <ImageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
				{sources.length > 1 ? (
					<select
						aria-label="Source"
						value={source.id}
						onChange={(e) => {
							const next = sources.find((s) => s.id === e.target.value);
							if (next) onShow(next, 1);
						}}
						className="h-9 min-w-0 flex-1 truncate rounded-lg bg-transparent text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover"
					>
						{sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
					</select>
				) : <span className="min-w-0 flex-1 truncate py-2 text-sm font-medium" title={source.name}>{source.name}</span>}
				{source.url && <a href={source.url} target="_blank" rel="noopener noreferrer" aria-label="Open the web page" className="lh-touch grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><ExternalLinkIcon className="size-4" /></a>}
			</div>
			{source.elsewhere ? <Quiet>This file is on the device it was added on. Add it here too to read it beside the chat.</Quiet>
				: source.kind === "pdf" ? <PdfPages key={source.id} source={source} page={page} onPage={(to) => onShow(source, to)} />
				: source.kind === "image" ? (
					<div className="flex min-h-0 flex-1 overflow-auto bg-container-low p-2">
						{/* eslint-disable-next-line @next/next/no-img-element -- the learner's own picture, served by this app */}
						<img src={base(source)} alt={source.name} className="m-auto h-auto max-w-full rounded-sm" />
					</div>
				) : <TextSource key={source.id} source={source} />}
		</div>
	);
}

/** The view on the right edge by itself: over a full-screen problem, or on a page without the right panel. */
export function SourceSheet({ host, onClose, children }: { host: HTMLElement; onClose: () => void; children: ReactNode }) {
	const root = useRef<HTMLDivElement>(null);
	useInteractionLayer({ kind: "view", enabled: true, rootRef: root, onClose: () => { onClose(); return "closed"; } });
	return createPortal(
		<div
			ref={root}
			role="complementary"
			aria-label="Source"
			data-testid="source-sheet"
			// the native ink layer draws under the page: this part of it is not paper
			data-ink-hole=""
			className="lh-no-drag fixed inset-y-0 right-0 z-[60] flex w-screen flex-col border-l bg-background pt-[var(--lh-safe-top)] pr-[var(--lh-safe-right)] pb-[var(--lh-safe-bottom)] shadow-2xl duration-200 animate-in slide-in-from-right motion-reduce:animate-none md:w-[46vw]"
		>
			<div className="flex shrink-0 items-center justify-between pt-1.5 pr-2 pl-4">
				<span className="text-base font-semibold">Source</span>
				<Button type="button" size="icon" variant="ghost" className="lh-touch size-10" aria-label="Close the source" data-testid="source-close" onClick={onClose}><XIcon className="size-5" /></Button>
			</div>
			{children}
		</div>,
		host,
	);
}

const PANEL = "source";

/** Gives everything below it page citations that open, for one session. */
export function SourceViewerProvider({ chatId, surfaceTarget, children }: { chatId: string; surfaceTarget: PluginSurfaceTarget | undefined; children: ReactNode }) {
	const [sources, setSources] = useState<readonly ViewableSource[]>([]);
	const [shown, setShown] = useState<{ source: ViewableSource; page: number } | null>(null);
	const [place, setPlace] = useState<{ panel: HTMLElement } | { sheet: HTMLElement } | null>(null);
	const load = useCallback(async () => {
		const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/sources`);
		if (!res.ok) return;
		const next = ((await res.json()) as { sources: ViewableSource[] }).sources;
		setSources((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
	}, [chatId]);
	useEffect(() => {
		void load().catch(() => {});
		// a source added in this window, or on another device while this one was away
		const again = () => void load().catch(() => {});
		window.addEventListener("focus", again);
		window.addEventListener("lh:sources-changed", again);
		return () => {
			window.removeEventListener("focus", again);
			window.removeEventListener("lh:sources-changed", again);
		};
	}, [load]);

	const panelRoot = useRef<HTMLElement | null>(null);
	const close = useCallback(() => {
		const root = panelRoot.current;
		panelRoot.current = null;
		if (root) {
			findSurfaceBoundary(surfaceTarget)?.rightPanel?.remove(PANEL);
			// after React has taken its content out of it
			setTimeout(() => root.remove());
		}
		setPlace(null);
		setShown(null);
	}, [surfaceTarget]);
	// the page it stood on is gone: so is its panel
	useEffect(() => () => {
		const root = panelRoot.current;
		if (!root) return;
		panelRoot.current = null;
		findSurfaceBoundary(surfaceTarget)?.rightPanel?.remove(PANEL, false);
		setPlace(null);
		setShown(null);
		setTimeout(() => root.remove());
	}, [surfaceTarget]);

	const open = useCallback<SourceViewer["open"]>((source, page, opener) => {
		setShown({ source, page });
		const cover = opener?.closest<HTMLElement>("[data-ink-scope]") ?? null;
		const panel = cover ? undefined : findSurfaceBoundary(surfaceTarget)?.rightPanel;
		const slot = panel?.region.querySelector<HTMLElement>("[data-right-panel-mounts]");
		if (!panel || !slot) {
			setPlace({ sheet: cover ?? document.body });
			return;
		}
		if (panelRoot.current) {
			panel.select(PANEL);
			setPlace({ panel: panelRoot.current });
			return;
		}
		const root = document.createElement("div");
		root.className = "flex min-h-0 min-w-0 flex-1 flex-col outline-none";
		root.tabIndex = -1;
		slot.append(root);
		panelRoot.current = root;
		panel.add({ id: PANEL, title: "Source", root, opener, close, wide: true });
		setPlace({ panel: root });
	}, [surfaceTarget, close]);

	const value = useMemo<SourceViewer>(() => ({ sources, shown: shown && { id: shown.source.id, page: shown.page }, open }), [sources, shown, open]);
	const view = shown && <SourceView source={shown.source} page={shown.page} sources={sources} onShow={(source, page) => setShown({ source, page })} />;
	return (
		<SourceViewerContext.Provider value={value}>
			{children}
			{view && place && ("panel" in place ? createPortal(view, place.panel) : <SourceSheet host={place.sheet} onClose={close}>{view}</SourceSheet>)}
		</SourceViewerContext.Provider>
	);
}
