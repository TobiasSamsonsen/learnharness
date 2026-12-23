"use client";

import { useCallback, useContext, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ANTIGRAVITY_PROVIDER, CLAUDE_CODE_PROVIDER, sessionCacheHitRate, subscriptionLabels, subscriptionLabel, type cliContextWindowOf, type SessionPricing, type TurnUsage } from "@/src/core";
import { formatTokens, formatUsd, planCostLabel, prettyModel } from "@/components/usage-format";
import { cn } from "@/lib/utils";
import { ComposerModelSeed, ModelControl, catalogLimits, useModelCatalog } from "@/components/model-picker";
import { PlanUsage } from "@/components/plan-usage";
import { usePopoverDismiss } from "@/components/popover-dismiss";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { useInteractionLayers } from "@/components/interaction-layers";

export function formatContextMeasurement(tokens: number | null, limit: number | null): string {
	const numerator = tokens === null ? "?" : formatTokens(tokens);
	return limit === null ? numerator : `${numerator} / ${formatTokens(limit)}`;
}

/** CLI aliases have no global catalog limit: only this session's matching
 * response can supply a denominator. Other providers keep their catalog join. */
export function contextLimitForModel(model: string | undefined, limits: ReadonlyMap<string, number> | undefined,
	cliWindow: ReturnType<typeof cliContextWindowOf> = null): number | null {
	if (!model) return null;
	if (model.startsWith(`${CLAUDE_CODE_PROVIDER}:`) || model.startsWith(`${ANTIGRAVITY_PROVIDER}:`)) return cliWindow?.model === model ? cliWindow.tokens : null;
	return limits?.get(model) ?? null;
}

/**
 * The below-composer stats bar (wave 4 observability): the session's
 * money/context footprint as one quiet row beneath the composer —
 * LEFT-aligned: context window + session cost (+ the Claude plan's usage);
 * RIGHT-aligned: model + thinking level. Clicking the summary opens the
 * per-turn detail popover. The declutter (owner, 2026-10-25 — "split by
 * scope"): sources, language and the mic moved INTO the composer shell's
 * bottom edge (composer-edge.tsx); this row keeps the session's numbers
 * and the model.
 *
 *  Pre-chat views (home, /chat/new) render NO left side at all (owner,
 *  wave 7 sweep: the knowledge-context budget slider that used to live
 *  there died with the injection; a "— · —" summary over an empty
 *  popover is pure noise).
 *
 * Spending arrives already priced by the server through Pi's catalog and
 * calculator. Missing cost stays "—", never fake zero. Context is a separate
 * completed-conversation measurement, never a money-log/summarizer fold or
 * transcript estimate. Its denominator follows the selected model, from the
 * catalog or the session's CLI report. Only Antigravity's selected route
 * shows its native occupancy instead of the usual usage-bucket reading.
 * Successful compaction clears the numerator and any old CLI report.
 */
export function StatsBar({
	turns,
	contextTokens = null,
	cliContextWindow = null,
	pricing,
	chatId,
	leadingSlot,
	onModelChange,
	portalHostRef,
	hidden = false,
}: {
	turns: TurnUsage[];
	contextTokens?: number | null;
	cliContextWindow?: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	/** The bound session (per-session models, owner 2026-09-28): present
	 *  on the in-session bar — the model control binds THE SESSION'S own
	 *  record; absent on the draft surfaces, where it binds the strong
	 *  slot (the new-session default). */
	chatId?: string;
	/** In a session, the unclipped page body keeps the panel in the same
	 * paint and interaction stratum as the dock and newer session views. */
	portalHostRef?: RefObject<HTMLElement | null>;
	/** The row's LEFT edge (practice sessions, 2026-10-04): the home
	 *  composer's teach | practice switch rides here — before the session
	 *  data (which renders nothing pre-chat on that surface). */
	leadingSlot?: ReactNode;
	/** Out of sight but working: in a session the ⋮ menu shows it (D10). */
	hidden?: boolean;
	/** The session's effective model ("provider:id"), as the model control
	 *  resolves it — chat.tsx gates sketch answers on its image input. */
	onModelChange?: (model: string | undefined) => void;
}) {
	const [open, setOpen] = useState(false);
	const [selectedModel, setSelectedModel] = useState<string | undefined>();
	// Stable (ModelControl's report effect keys on it); the parent's
	// callback is read through a ref.
	// Upstream's server-read display seed: the picker paints the model before the record loads.
	const modelSeed = useContext(ComposerModelSeed);
	const onModelChangeRef = useRef(onModelChange);
	onModelChangeRef.current = onModelChange;
	const onSelectedModel = useCallback((model: string | undefined) => {
		setSelectedModel(model);
		onModelChangeRef.current?.(model);
	}, []);
	// Same dropdown discipline as the model control (owner, df4433f treatment,
	// stats round 1): close on any pointerdown outside the bar or on Escape.
	const barRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const controller = useInteractionLayers();
	const popupLayer = usePopoverDismiss(barRef, open && !!(chatId || turns.length), () => setOpen(false), { layerRootRef: panelRef, insideRef: panelRef });
	const anchorName = `--lh-stats-${popupLayer.id.replace(/[^a-zA-Z0-9-]/g, "")}`;
	const portal = open ? (portalHostRef ? portalHostRef.current : controller.getPortalContainer(barRef.current)) : null;
	// The picker reports its effective selection. CLI windows are session-
	// scoped; unknown metadata always means usage-only, never a guessed maximum.
	const { catalog } = useModelCatalog();
	const limits = useMemo(() => (catalog ? catalogLimits(catalog) : undefined), [catalog]);
	const limit = contextLimitForModel(selectedModel, limits, cliContextWindow);
	const contextLabel = formatContextMeasurement(contextTokens, limit);
	const cacheHitRate = useMemo(() => sessionCacheHitRate({ turns }), [turns]);
	const { cost = 0, unpriced = turns.length, subscription = 0 } = pricing ?? {};
	// Honest cost: show dollars only when at least one turn priced;
	// otherwise "—" (never a fake $0.0000).
	const pricedCount = turns.length - unpriced - subscription;
	const providers = pricing?.subscriptionProviders ?? subscriptionLabels(turns.map((turn) => turn.model));
	const cliBilled = turns.some((turn) => turn.model.startsWith(`${CLAUDE_CODE_PROVIDER}:`) || turn.model.startsWith(`${ANTIGRAVITY_PROVIDER}:`));
	const costLabel = planCostLabel(pricedCount > 0 ? cost : null, cliBilled ? [...providers, "CLI"] : providers);

	return (
		<div
			data-testid="stats-bar"
			// pointer-events-auto: the sticky composer wrapper is pointer-events-none
			// (so its transparent gradient area never blocks scrolling) — this row
			// must re-enable events or every control on it is dead (the model-
			// control wave caught this live: buttons rendered, clicks never landed).
			// One row, always (owner 2026-12-20): the model pill never wraps under the mode switch; its name truncates instead.
			className={cn("pointer-events-auto relative flex flex-nowrap items-center justify-between gap-x-3 px-3 pt-2 text-xs text-muted-foreground", hidden && "hidden")}
		>
			{/* The summary button + its popover: the popover anchors to this
			    wrapper, CENTERED over the button itself (owner, stats round 2)
			    — not over the whole bar row, which made it line up oddly. The
			    outside-close ref anchors HERE too (owner, round 3): on the whole
			    bar it wrapped the model control, so clicking model/thinking never
			    counted as outside — the asymmetry the owner observed. */}
			{/* The leading slot (2026-10-04): the leftmost control surface —
			    the home composer's mode switch. */}
			{leadingSlot && <div className="flex shrink-0 items-center">{leadingSlot}</div>}
			{/* The left side: the session-data summary — only once a session
			    exists (turns). Pre-chat renders nothing (see the header). */}
			{(chatId || turns.length > 0) && (
			<div ref={barRef} style={{ anchorName }} className="shrink-0">
				{/* No tooltip — the numbers describe themselves and the popover
			    speaks on click (owner, subtlety round 2026-09-25). */}
			<button
				type="button"
				onClick={() => setOpen((o) => !o)}
				aria-expanded={open}
				data-testid="stats-summary"
				className="m3-target flex items-center gap-1.5 tabular-nums transition-colors hover:text-foreground"
			>
				<span data-testid="stats-context">
					{contextLabel}
				</span>
				<span aria-hidden>·</span>
				<span data-testid="stats-cost">{costLabel}</span>
			</button>
				{portal && createPortal(
					<div
						ref={panelRef}
						data-testid="stats-detail"
						style={{ positionAnchor: anchorName, zIndex: INTERACTION_LAYER_Z_BASE + popupLayer.order }}
						className="lh-stats-detail mb-1.5 rounded-xl border bg-card p-3 text-xs text-muted-foreground shadow-xl"
					>
						<div className="mb-2 text-xs font-medium lh-label text-muted-foreground">
							Session stats
						</div>
						<div className="flex flex-col gap-1 text-muted-foreground">
							<div className="flex justify-between gap-2">
								<span>Context (last call)</span>
								<span className="tabular-nums text-card-foreground">
									{contextLabel}
								</span>
							</div>
							{(selectedModel?.startsWith(`${CLAUDE_CODE_PROVIDER}:`) || selectedModel?.startsWith(`${ANTIGRAVITY_PROVIDER}:`)) && (
								<p>Window reported by {selectedModel.startsWith(`${ANTIGRAVITY_PROVIDER}:`) ? "Antigravity" : "Claude Code"}{selectedModel.startsWith(`${CLAUDE_CODE_PROVIDER}:`) ? "; may be lower for auto-compaction." : "."}</p>
							)}
							<div className="flex justify-between gap-2">
								<span>{subscription ? "Usage" : "Total cost"}</span>
								<span className="tabular-nums text-card-foreground">{costLabel}</span>
							</div>
							{cacheHitRate !== null && (
								<div data-testid="stats-cache-hit-rate" className="flex justify-between gap-2">
									<span>Cache hit rate</span>
									<span className="tabular-nums text-card-foreground">{(cacheHitRate * 100).toFixed(1)}%</span>
								</div>
							)}
							{providers.includes("ChatGPT") && <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer" className="underline underline-offset-2">Manage ChatGPT usage</a>}
							{unpriced > 0 && (
								<div className="flex justify-between gap-2">
									<span>Unpriced turns</span>
									<span className="tabular-nums text-card-foreground">{unpriced}</span>
								</div>
							)}
						</div>
						{turns.length > 0 && (
							<>
								<div className="mb-1 mt-2.5 border-t pt-2 text-xs font-medium lh-label text-muted-foreground">
									Turns
								</div>
								<ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
									{turns.map((turn, i) => {
										const c = pricing?.turnCosts[turn.id] ?? null;
										return (
											<li key={`${turn.messageId}-${i}`} className="flex items-center justify-between gap-2">
												<span className="truncate text-muted-foreground">
													#{i + 1} · {prettyModel(turn.model, true)}
												</span>
												<span className="flex shrink-0 items-center gap-2 tabular-nums text-card-foreground">
													<span className="text-muted-foreground">{turn.steps.length} steps</span>
													<span>{(turn.model.startsWith(`${CLAUDE_CODE_PROVIDER}:`) || turn.model.startsWith(`${ANTIGRAVITY_PROVIDER}:`)) ? "CLI" : subscriptionLabel(turn.model) ?? (c === null ? "—" : formatUsd(c))}</span>
												</span>
											</li>
										);
									})}
								</ul>
							</>
						)}
					</div>,
					portal,
				)}
			</div>
			)}
			{/* The Claude plan's usage (fork addition) — one more quiet number
			    on the left, "· plan 34%" after the summary; hidden off Claude
			    Code. -ml-1.5 closes the row's gap-3 to the summary's own gap. */}
			<PlanUsage variant="text" separated={Boolean(chatId || turns.length > 0)} />
			{/* The model + thinking control — one controller for the conversation
			    agents (prober/teacher); the record's `turns` above still folds
			    the ACTUAL models billed, regardless of what the picker says. */}
			{/* ml-auto pushes it right without a spacer element, whose own two gaps cost the name 12px */}
			<div className="ml-auto flex min-w-0 shrink items-center gap-1.5">
				<ModelControl chatId={chatId} onModelChange={onSelectedModel} seed={modelSeed} />
			</div>
		</div>
	);
}
