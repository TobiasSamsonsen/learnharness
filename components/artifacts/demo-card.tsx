"use client";

import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, MaximizeIcon } from "lucide-react";
import { Toggle } from "@/components/settings/controls";
import { InvertDiscIcon } from "@/components/artifacts/invert-disc";
import { useSessionMermaid } from "@/components/session-mermaid";
import { ChatActionsContext } from "@/components/chat-actions";
import { downloadFile, slugFilename } from "@/components/artifacts/download";
import { DispatchCard, showsToolDispatch } from "@/components/artifacts/dispatch-card";
import { createDockablePageWidget, movesKeepState, PageWidgetPin, useWidgetDocked, type DockablePageWidget } from "@/components/dockable-page-widget";
import { findSurfaceBoundary } from "@/components/plugin-surface-targets";
import { cn } from "@/lib/utils";
import type { ArtifactPartProps, DemoResult, PluginSurfaceTarget } from "@/src/core";

/**
 * Demo artifact card (W6): while the part is input-available, a job activity
 * card (the chat view's jobs feed — the job-card idiom); when output-available, the demo
 * runs in a SANDBOXED iframe (sandbox="allow-scripts", no allow-same-origin →
 * no access to app storage/cookies/DOM).
 *
 * The bridge script (contracts.ts "Demo iframe bridge") is auto-injected into
 * every demo by buildDemoSrcDoc — never the model's job: ResizeObserver →
 * postMessage {type:"demo-resize",height} (parent sizes the iframe) and
 * window.onerror → {type:"demo-error",message} (error chip on the card, with
 * a "Send to teacher" button that feeds the error back into the lesson — the
 * fix loop).
 *
 * Bridge message handling is a pure function (reduceDemoBridgeState) so
 * tests cover it without a DOM.
 */

// ─── bridge injection + message handling (pure, testable) ───────────────────

export const DEMO_BRIDGE_SCRIPT = `<script>(function(){
var send=function(m){try{parent.postMessage(m,"*")}catch(e){}};
var post=function(){
var b=document.body;
if(!b){send({type:"demo-resize",height:document.documentElement.scrollHeight});return}
var h=Math.max(b.scrollHeight,b.getBoundingClientRect().height);
var cs=getComputedStyle(b);
h+=(parseFloat(cs.marginTop)||0)+(parseFloat(cs.marginBottom)||0);
send({type:"demo-resize",height:Math.ceil(h)})
};
if(typeof ResizeObserver!=="undefined"){new ResizeObserver(post).observe(document.documentElement)}
window.addEventListener("resize",post);
window.addEventListener("load",post);
window.addEventListener("error",function(e){send({type:"demo-error",message:e.message||String(e)})});
setTimeout(post,50);
setTimeout(post,400);
})();</script>`;

/** Inject the bridge before </body> (or at the end of a body-less document). */
export function buildDemoSrcDoc(html: string): string {
	if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${DEMO_BRIDGE_SCRIPT}</body>`);
	return `${html}${DEMO_BRIDGE_SCRIPT}`;
}

export interface DemoBridgeState {
	height: number | null;
	error: string | null;
}

export const INITIAL_DEMO_BRIDGE_STATE: DemoBridgeState = { height: null, error: null };

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 2400;

/** Pure reducer over incoming postMessage data (contracts.ts DemoBridgeMessage). */
export function reduceDemoBridgeState(state: DemoBridgeState, data: unknown): DemoBridgeState {
	if (typeof data !== "object" || data === null) return state;
	const message = data as { type?: unknown; height?: unknown; message?: unknown };
	if (message.type === "demo-resize") {
		if (typeof message.height !== "number" || !Number.isFinite(message.height) || message.height <= 0) return state;
		const height = Math.min(Math.max(Math.round(message.height), MIN_HEIGHT), MAX_HEIGHT);
		return height === state.height ? state : { ...state, height };
	}
	if (message.type === "demo-error") {
		const text = typeof message.message === "string" && message.message.trim() ? message.message : "unknown error";
		return text === state.error ? state : { ...state, error: text };
	}
	return state;
}

// ─── the demo card ──────────────────────────────────────────────────────────

/** The demo tool-call box: the part's output is the dispatch ack — the box
 * is the DispatchCard (live status via the chat view's jobs feed). The demo
 * itself renders from the steer message via DemoOutputCard. */
export function DemoCard({ part }: ArtifactPartProps) {
	if (!showsToolDispatch(part)) return null;
	return <DispatchCard toolCallId={part.toolCallId} kind="demo" />;
}

/** The demo artifact — exported: the steer card renders the delivered
 *  result. `messageId` + `initialInverted` carry the PERSISTED invert
 *  switch (details.ui.inverted via the artifact-ui route, owner 2026-10-07). */
export function DemoOutputCard({
	output,
	messageId,
	initialInverted = false,
}: {
	output: unknown;
	messageId?: string;
	initialInverted?: boolean;
}) {
	const result = output as DemoResult | undefined;
	if (!result || typeof result.html !== "string" || typeof result.title !== "string") {
		return (
			<div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
				Demo completed, but the result could not be displayed.
			</div>
		);
	}
	const failed = result.html.length === 0;
	if (failed) {
		return (
			<div className="rounded-xl border bg-card p-4 text-card-foreground" data-testid="demo-card-failed">
				<div className="flex items-center gap-2 text-xs font-medium lh-label text-muted-foreground">
					Interactive demo
					<span className="rounded bg-error/15 px-1.5 py-0.5 text-error">failed</span>
				</div>
				<p className="mt-2 text-sm text-muted-foreground">{result.notes ?? "The demo could not be built."}</p>
			</div>
		);
	}
	return (
		<DemoFrame title={result.title} html={result.html} messageId={messageId} initialInverted={initialInverted} />
	);
}

/** Below this the right panel covers the chat, so a demo stays inline (owner, 2026-12-27). */
const PHONE_QUERY = "(max-width: 767px)";

/**
 * Pin to side (from upstream #1609; owner, 2026-12-27): the inline demo is the
 * default, and its live node moves into a right-panel tab and back. `target` is
 * always rendered inside `original`, so React never removes it on its own; the
 * server still draws the demo in place. The tab is remembered per session and
 * reopens with a fresh demo.
 */
function useDemoDock(pageTarget: PluginSurfaceTarget | undefined, messageId: string | undefined, title: string) {
	const original = useRef<HTMLDivElement>(null);
	const target = useRef<HTMLDivElement>(null);
	const [dock, setDock] = useState<DockablePageWidget>();
	const boundary = findSurfaceBoundary(pageTarget);
	const panel = boundary?.rightPanel;
	const alreadyPinned = () => panel?.getSnapshot().entries.find(({ identity }) => identity?.[0] === "native-demo" && identity[1] === messageId);
	useLayoutEffect(() => {
		const home = original.current, node = target.current;
		const boundary = findSurfaceBoundary(pageTarget);
		const panel = boundary?.rightPanel;
		if (!home || !node || !boundary || !panel) return;
		const intent = messageId && boundary.panelView?.[0] === "session" ? { id: ["native-demo", messageId] as const } : undefined;
		const created = createDockablePageWidget({ boundary, target: node, original: home, signal: boundary.signal, opener: null, title: () => title,
			close: () => created?.unpin(), unpinLabel: "Show inline", report: console.error, memory: intent && { pinned: () => intent, unpinned: () => undefined } });
		if (!created) return;
		let off: (() => void) | undefined;
		// The saved layout may arrive after the page. Only the first one counts.
		const restore = () => {
			if (!panel.isLayoutReady()) return false;
			const saved = intent && panel.getLayout().entries.some(({ id }) => id[0] === "native-demo" && id[1] === messageId);
			const open = panel.getSnapshot().entries.some(({ identity }) => identity?.[0] === "native-demo" && identity[1] === messageId);
			if (!saved || open || created.getSnapshot() || window.matchMedia?.(PHONE_QUERY).matches) return true;
			node.remove();
			if (!created.attachRestored(intent)) home.append(node);
			return true;
		};
		if (!restore()) off = panel.subscribe(() => { if (restore()) { off?.(); off = undefined; } });
		setDock(created);
		return () => {
			off?.();
			created.dispose();
			if (node.parentNode !== home) home.append(node);
			setDock(undefined);
		};
	}, [pageTarget, messageId, title]);
	return { original, target, dock, pin: () => {
		// Two cards can show one demo; it has one tab.
		const open = alreadyPinned();
		if (open) panel!.revealEntry(open.id); else dock?.pin();
	} };
}

function DemoFrame({
	title,
	html,
	messageId,
	initialInverted = false,
}: {
	title: string;
	html: string;
	messageId?: string;
	initialInverted?: boolean;
}) {
	const actions = useContext(ChatActionsContext);
	const overlay = useSessionMermaid();
	const iframeRef = useRef<HTMLIFrameElement | null>(null);
	const [state, setState] = useState<DemoBridgeState>(INITIAL_DEMO_BRIDGE_STATE);
	// Brightness inversion (owner, 2026-10-07): the switch state PERSISTS on
	// the steer record (details.ui.inverted) — seeded here, written through
	// the silent artifact-ui route on toggle. Without a chat page (tests,
	// previews) the toggle stays local-only. The filter rides the iframe
	// element, which carries the card's white backing, so one filter flips
	// page + content together while hue-rotate(180deg) undoes invert's hue
	// flip.
	const [inverted, setInverted] = useState(initialInverted);
	const toggleInverted = (next: boolean) => {
		setInverted(next);
		if (!actions?.chatId || !messageId) return;
		void fetch(`/api/chats/${actions.chatId}/artifact-ui`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ input: { messageId, inverted: next } }),
		}).catch(() => {});
	};
	const srcDoc = useMemo(() => buildDemoSrcDoc(html), [html]);
	const { original, target, dock, pin } = useDemoDock(actions?.surfaceTarget, messageId, title);
	const docked = useWidgetDocked(dock);
	const cardRef = useRef<HTMLDivElement | null>(null);
	const bridgeWindow = useRef<Window | null>(null);
	const inPanel = useRef(docked);
	useLayoutEffect(() => {
		inPanel.current = docked;
		// Without moveBefore the demo started over: the old run's error is not its own.
		const source = iframeRef.current?.contentWindow ?? null;
		if (bridgeWindow.current && bridgeWindow.current !== source) setState((previous) => ({ ...previous, error: null }));
		bridgeWindow.current = source;
		dock?.restoreFocus(() => {
			if (!docked) cardRef.current?.scrollIntoView?.({ block: "nearest" });
			cardRef.current?.focus({ preventScroll: true });
		});
	}, [dock, docked]);

	useEffect(() => {
		const onMessage = (event: MessageEvent) => {
			// Only messages from THIS demo's iframe (the sandbox gives it an
			// opaque origin; the window reference still matches).
			if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
			// In the panel the demo is as tall as the panel; the inline height stays the one it had.
			if (inPanel.current && (event.data as { type?: unknown } | null)?.type === "demo-resize") return;
			setState((prev) => reduceDemoBridgeState(prev, event.data));
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, []);

	const moveNote = movesKeepState() ? "" : " (restarts the demo)";
	return (
		<>
		{docked && (
			<div className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-2 sm:mx-auto sm:max-w-[44rem]" data-testid="demo-pinned">
				<div className="flex min-w-0 items-baseline gap-2">
					<span className="shrink-0 text-xs font-medium lh-label text-muted-foreground">interactive demo</span>
					<span className="truncate text-xs font-medium tracking-wide text-foreground">{title}</span>
				</div>
				<button
					type="button"
					onClick={() => dock?.unpin()}
					title={`Show inline${moveNote}`}
					data-testid="demo-show-inline"
					className="m3-target shrink-0 rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-accent"
				>
					Show inline
				</button>
			</div>
		)}
		<div ref={original} style={{ display: "contents" }}>
		<div ref={target} style={{ display: "contents" }}>
		<div
			ref={cardRef}
			tabIndex={-1}
			className={cn("text-card-foreground outline-none", docked ? "flex min-h-0 min-w-0 flex-1 flex-col bg-background px-3 pt-2 pb-3" : "rounded-xl border bg-card p-4 sm:mx-auto sm:max-w-[44rem]")}
			data-testid="demo-card"
		>
			{/* Caption header (owner, 2026-10-07): kind label + title in the
			   label's size/tracking (title normal-case, foreground) — the
			   figure card's grammar plus a name. Switch + download far right. */}
			<div className="flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-baseline gap-2">
					<span className="shrink-0 text-xs font-medium lh-label text-muted-foreground">
						interactive demo
					</span>
					<span className="truncate text-xs font-medium tracking-wide text-foreground">{title}</span>
				</div>
				<div className="flex shrink-0 items-center gap-1.5">
					<Toggle
						checked={inverted}
						onChange={toggleInverted}
						label="Invert demo brightness"
						title="Invert colors"
						discIcon={<InvertDiscIcon className="size-3" />}
					/>
					<button
						type="button"
						aria-label="Download demo as HTML"
						title="Download as HTML"
						onClick={() => downloadFile(`${slugFilename(title)}.html`, html, "text/html")}
						data-testid="demo-download"
						className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<DownloadIcon className="size-3.5" />
					</button>
					{overlay?.openDemo && (
						<button
							type="button"
							aria-label="Open demo fullscreen"
							title="Open fullscreen (restarts the demo)"
							onClick={() => overlay.openDemo?.({ html, title }, inverted)}
							data-testid="demo-open"
							className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						>
							<MaximizeIcon className="size-3.5" />
						</button>
					)}
					{dock && !docked && (
						<PageWidgetPin dock={dock} title={title} note={moveNote} onPin={pin} className="text-muted-foreground max-md:hidden" />
					)}
				</div>
			</div>
			{state.error && (
				<DemoErrorChip
					title={title}
					message={state.error}
					onSend={actions ? () => actions.sendText(`The demo "${title}" threw an error: ${state.error}`) : undefined}
				/>
			)}
			{/* Smaller figures (owner, 2026-11-23): from `sm` up the demo keeps its
			   layout width but is drawn at 0.75 (the sm:[--k:0.75] class below), so a two-column demo stays
			   two columns instead of reflowing taller in a narrower card. The
			   wrapper owns the scaled box (--k) and the phone/sm chrome; the iframe
			   is laid out at 1/k of it and shrunk with a transform. Phones: k = 1. */}
			<div
				className={cn("relative mt-2 overflow-hidden", docked
					? "min-h-0 w-full flex-1 rounded-lg border [--k:1]"
					: "-mx-4 w-[calc(100%+2rem)] max-w-none rounded-none border-0 [--k:1] sm:mx-0 sm:w-full sm:max-w-full sm:rounded-lg sm:border sm:[--k:0.75]")}
				style={{ height: docked ? undefined : `calc(${state.height ?? 360}px * var(--k))` }}
				data-testid="demo-frame"
			>
				<iframe
					ref={iframeRef}
					title={title}
					// allow-scripts ONLY — no allow-same-origin: the demo can run code
					// but never touch the app's storage, cookies, or DOM.
					sandbox="allow-scripts"
					srcDoc={srcDoc}
					// scrolling OFF (owner, 2026-10-07): the bridge auto-sizes the
					// iframe to its content, so an internal scrollbar can only appear
					// before the first resize lands — and a scrollable iframe TRAPS
					// the wheel (session scrolling stalls over the demo). With
					// scrolling disabled the wheel chains straight to the session.
					// In the panel the demo scrolls inside its own viewport.
					scrolling={docked ? "auto" : "no"}
					// Phones (owner, 2026-10-27): one card, not a card in a card — the
					// wrapper cancels the card's side padding and drops its border and
					// corners; from `sm` up it is the bordered inset again. The iframe
					// itself is borderless, so the bridge's CONTENT height is exact
					// (a border would eat into it and clip the bottom of the demo).
					className="absolute left-0 top-0 block max-w-none origin-top-left border-0 bg-white"
					style={{
						width: "calc(100% / var(--k))",
						height: docked ? "100%" : state.height ?? 360,
						transform: "scale(var(--k))",
						filter: inverted ? "invert(1) hue-rotate(180deg)" : undefined,
					}}
					data-testid="demo-iframe"
				/>
			</div>
		</div>
		</div>
		</div>
		</>
	);
}

export function DemoErrorChip({
	title,
	message,
	onSend,
}: {
	title: string;
	message: string;
	onSend?: () => void;
}) {
	return (
		<div
			className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-error/10 px-3 py-2 text-sm text-error"
			data-testid="demo-error-chip"
		>
			<span className="font-medium">This demo threw an error</span>
			<span className="min-w-0 flex-1 truncate font-mono text-xs" title={message}>
				{message}
			</span>
			{onSend && (
				<button
					type="button"
					onClick={onSend}
					className="rounded-md border border-error/40 px-2 py-1 text-xs font-medium hover:bg-error/15"
					data-testid="demo-error-send"
				>
					Send to teacher
				</button>
			)}
		</div>
	);
}
