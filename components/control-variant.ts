/**
 * The session controls' two looks (owner, 2026-10-25 — the bottom-bar
 * declutter): `pill` is the floating chrome (bordered, shadowed — the
 * course page, the model control); `edge` is the quiet ghost button on the
 * composer shell's bottom edge, where Sources and the language live now.
 */

export type ControlVariant = "pill" | "edge" | "row";

export const CONTROL_CLASS: Record<ControlVariant, string> = {
	pill: "lh-touch flex items-center gap-1.5 rounded-full border bg-card/85 px-2.5 py-1 shadow-lg backdrop-blur transition-colors hover:border-border hover:bg-muted",
	edge: "lh-touch flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
	/** A Material 3 list row inside the composer's Session settings popover
	 *  (owner, 2026-12-18): full width, 48dp, label left and value right. */
	row: "m3-label flex h-12 w-full min-w-0 items-center gap-2 rounded-lg px-3 text-left text-foreground transition-colors hover:bg-muted",
};

/** The leading name a control shows in its `row` look. */
export const ROW_LABEL_CLASS = "min-w-0 flex-1 truncate";
