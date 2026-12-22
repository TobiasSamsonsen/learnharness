/**
 * The few surfaces and controls every page shares (UI polish, 2026-12-22). A place that needs a small button, a card or a
 * field takes it from here, so there is one of each: filled tones, no outlines. The large buttons are ui/button.tsx.
 */
const PRESS = "lh-press m3-target inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full text-sm font-semibold whitespace-nowrap active:rounded-xl disabled:pointer-events-none disabled:opacity-45";
/** The ordinary small button, inside a card or a row. */
export const ACTION = `${PRESS} h-9 bg-container-high px-4 text-foreground hover:bg-container-highest`;
/** The one that matters most where several small buttons stand together. */
export const ACTION_PRIMARY = `${PRESS} h-9 bg-primary px-4 text-primary-foreground hover:bg-primary/90`;
/** The ordinary button in a page header or a form. */
export const ACTION_MD = `${PRESS} h-10 bg-container-high px-5 text-foreground hover:bg-container-highest`;
/** A choice that filters what is shown (Material 3 filter chip). */
export const filterChip = (on: boolean): string =>
	`m3-chip m3-target lh-press inline-flex shrink-0 items-center justify-center gap-1.5 px-3.5 text-sm font-semibold whitespace-nowrap ${on ? "bg-primary-container text-on-primary-container" : "bg-container text-muted-foreground hover:bg-container-high hover:text-foreground"}`;
