"use client";
/**
 * Thin settings primitives (settings-app wave): the control kit the
 * settings dialog needs. Sections → groups → rows; everything SSRs clean
 * (render tests pin the sections' markup).
 *
 * The dependency graying (owner, 2026-09-20) follows the graph viewer's
 * render-panel convention: the WHOLE row dims (opacity-40, label and
 * control together) and the control itself locks — the row owns the dim.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { MenuShell } from "@/components/menu-shell";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { registerThinSelectTrigger } from "@/components/thin-select-keys";

/** A section block: the pane's one heading (sentence case in the title font, owner 2026-11-16) + content. */
export function SettingsSection({
	title,
	hint,
	children,
	testid,
}: {
	title: string;
	/** One quiet line under the header — only where it earns its place. */
	hint?: string;
	children: React.ReactNode;
	testid?: string;
}) {
	return (
		<section data-testid={testid} className="px-6 py-5">
			<h2 className="font-title text-xl leading-tight text-foreground max-lg:hidden">{title}</h2>
			{hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
			<div className="mt-4 flex flex-col gap-3">{children}</div>
		</section>
	);
}

/** A labeled sub-group inside a section (owner, 2026-09-20: clear
 *  separation — Models / Tools / Prompts read as three blocks). */
export function SettingsGroup({
	label,
	children,
	testid,
	hideLabelOnPhone,
}: {
	label: string;
	children: React.ReactNode;
	testid?: string;
	/** Below 1024px the category's page title already says it (the dialog header), so the group's own label would repeat it. */
	hideLabelOnPhone?: boolean;
}) {
	return (
		<div data-testid={testid} className="mt-5 border-t border-border/60 pt-4 first:mt-0 first:border-t-0 first:pt-0">
			<p className={cn("mb-2 text-sm font-medium text-muted-foreground", hideLabelOnPhone && "max-lg:hidden")}>{label}</p>
			<div className="flex flex-col gap-2">{children}</div>
		</div>
	);
}

/** One label + one control. Label left (with optional muted hint), control
 *  right — the settings row shape. */
export function SettingsRow({
	label,
	hint,
	children,
	testid,
	dimmed,
}: {
	label: ReactNode;
	hint?: ReactNode;
	children: React.ReactNode;
	testid?: string;
	/** Dependency graying, graph-view style: the whole row dims when the
	 *  control is inert (parent off, no file yet, …). */
	dimmed?: boolean;
}) {
	return (
		<div data-testid={testid} className={cn("flex items-center justify-between gap-4 py-1 max-sm:flex-wrap max-sm:gap-y-2", dimmed && "opacity-40")}>
			{/* on a phone a control that leaves the label under 6rem goes to its own line */}
			<span className="min-w-0 max-sm:shrink max-sm:grow max-sm:basis-24">
				<span className="block font-prose text-(length:--lh-prose-size)">{label}</span>
				{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
			</span>
			{children}
		</div>
	);
}

/** The existing Agent/Appearance collapsed-menu look, shared with dictation.
 * `unavailable` preserves callers that gate clicks without native disabling;
 * `disabled` retains native button semantics where the caller requires them. */
export function SettingsMenuTrigger({
	value, unavailable, disabled, className, ...props
}: Omit<ComponentPropsWithRef<"button">, "value" | "children"> & {
	value: string;
	unavailable?: boolean;
}) {
	return <button
		type="button"
		{...props}
		disabled={disabled}
		className={cn(
			"flex h-10 items-center gap-1.5 rounded-full bg-container-high pr-3 pl-4 text-left text-sm font-medium text-foreground transition-colors",
			disabled || unavailable ? "cursor-not-allowed" : "hover:bg-container-highest",
			className,
		)}
	>
		<span className="min-w-0 flex-1 truncate">{value}</span>
		<ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
	</button>;
}

export function SettingsSegmentedControl<T extends string>({ label, options, value, disabled, testidPrefix, onChange }: {
	label: string;
	options: readonly { value: T; label: string; disabled?: boolean }[];
	value: T;
	disabled?: boolean;
	testidPrefix?: string;
	onChange: (value: T) => void;
}) {
	return <div role="radiogroup" aria-label={label} className="inline-flex max-w-full rounded-full bg-container p-1">
		{options.map(option => <button key={option.value} type="button" role="radio" aria-checked={option.value === value}
			data-testid={testidPrefix ? `${testidPrefix}-${option.value}` : undefined} data-option-value={option.value}
			disabled={disabled || option.disabled} onClick={() => onChange(option.value)}
			className={cn("lh-press m3-target min-h-8 rounded-full px-4 text-sm font-semibold transition-colors disabled:opacity-45",
				option.value === value ? "bg-primary-container text-on-primary-container" : "text-muted-foreground hover:text-foreground")}>
			{option.label}
		</button>)}
	</div>;
}

/** The on/off switch — a plain button in the switch role. */
export function Toggle({
	checked,
	disabled,
	onChange,
	label,
	discIcon,
	title,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: (next: boolean) => void;
	/** Accessible name for the switch role. */
	label: string;
	/** Optional icon disc (owner round, 2026-10-07): the figure cards' invert
	 *  toggle renders the half-filled contrast circle AS the disc — the icon
	 *  carries the meaning; plain toggles keep the plain disc. */
	discIcon?: ReactNode;
	/** Optional native tooltip on the switch. */
	title?: string;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			{...(title ? { title } : {})}
			disabled={disabled}
			data-testid={`toggle-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
			onClick={() => onChange(!checked)}
			className={cn(
				// the hit area grows on touch screens (a 12px halo) without changing the switch's look
					"relative h-7 w-12 shrink-0 rounded-full transition-colors touch:before:absolute touch:before:-inset-2 touch:before:content-['']",
				// on is the theme's own accent, like every other chosen thing (Material 3 switch, 2026-12-23)
				checked ? "bg-primary" : "bg-container-highest",
				disabled && "cursor-not-allowed",
			)}
		>
			{discIcon ? (
				// The icon IS the disc: same size, same slide, same state colors —
				// only the knob's face changes (the invert affordance).
				<span
					className={cn(
						"absolute left-0 top-1 flex size-5 items-center justify-center rounded-full transition-transform",
						checked ? "translate-x-6 text-primary-foreground" : "translate-x-1 text-muted-foreground",
					)}
				>
					{discIcon}
				</span>
			) : (
				<span
					className={cn(
						"absolute left-0 top-1 size-5 rounded-full transition-transform",
						// 4px inset from each inner edge, both states
						checked ? "translate-x-6 bg-primary-foreground" : "translate-x-1 bg-muted-foreground",
					)}
				/>
			)}
		</button>
	);
}

/** Controlled dropdown in the app's settings-menu chrome, not an OS select. */
export function ThinSelect<T extends string>({ value, options, onChange, ariaLabel, id, testid, disabled, className }: {
	value: T;
	options: readonly { value: T; label: string; disabled?: boolean }[];
	onChange: (next: T) => void;
	ariaLabel: string;
	id?: string;
	testid?: string;
	disabled?: boolean;
	className?: string;
}) {
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const returnFocusOnClose = useRef(false);
	const menuId = useId();
	const controller = useOptionalInteractionLayers();
	const shown = open && !disabled;
	const current = options.find(option => option.value === value) ?? options.find(option => !option.disabled);
	useLayoutEffect(() => {
		const trigger = triggerRef.current;
		if (trigger) return registerThinSelectTrigger(trigger);
	}, []);
	useLayoutEffect(() => {
		if (shown || !returnFocusOnClose.current) return;
		returnFocusOnClose.current = false;
		// Wait until the popup no longer covers its trigger.
		const trigger = triggerRef.current;
		if (trigger && controller?.isElementEligible(trigger)) trigger.focus();
	}, [shown, controller]);
	useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
	useEffect(() => {
		if (!shown || !controller) return;
		const dismiss = (event: PointerEvent) => {
			const popup = controller.getTopLayer(), target = event.target;
			if (popup?.kind !== "popup" || popup.anchorRef?.current !== triggerRef.current || !controller.isElementEligible(popup.rootRef.current)) return;
			if (target instanceof Element && !triggerRef.current?.contains(target) && !popup.rootRef.current?.contains(target)) setOpen(false);
		};
		document.addEventListener("pointerdown", dismiss);
		return () => document.removeEventListener("pointerdown", dismiss);
	}, [shown, controller]);
	const closeForTab = () => { returnFocusOnClose.current = true; setOpen(false); };
	return <>
		<SettingsMenuTrigger ref={triggerRef} id={id} value={current?.label ?? ""} aria-label={ariaLabel}
			aria-haspopup="menu" aria-expanded={shown} aria-controls={shown ? menuId : undefined}
			data-thin-select="" data-testid={testid} disabled={disabled} className={cn("min-w-0", className)}
			onClick={() => {
				if (controller?.getTopLayer()?.anchorRef?.current === triggerRef.current && shown) setOpen(false);
				else if (controller?.isElementEligible(triggerRef.current)) setOpen(true);
			}}
			onKeyDown={event => {
				if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
				if (shown && event.key === "Tab" && controller?.getTopLayer()?.anchorRef?.current === triggerRef.current) {
					event.preventDefault(); event.stopPropagation(); closeForTab();
					return;
				}
				if (shown || event.defaultPrevented || event.shiftKey) return;
				if ((event.key === "ArrowDown" || event.key === "ArrowUp") && controller?.isElementEligible(triggerRef.current)) {
					event.preventDefault(); setOpen(true);
				}
			}} />
		{shown && <MenuShell anchorRef={triggerRef} menuId={menuId} menuLabel={ariaLabel} testid={testid ? `${testid}-menu` : "thin-select-menu"} preferredSide="down" fitViewport
			menuClass="flex w-64 max-w-[calc(100vw-1rem)] flex-col gap-0.5 rounded-2xl bg-container-high p-2 text-sm shadow-xl"
			onTab={closeForTab}
			onClose={reason => { setOpen(false); if (reason === "escape") triggerRef.current?.focus(); return "closed"; }}>
			{options.map(option => <button type="button" key={option.value} value={option.value} role="menuitemradio" aria-checked={option === current} disabled={option.disabled}
				className={cn("flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 touch:py-2.5 text-left text-foreground disabled:cursor-not-allowed disabled:opacity-40", option === current && "bg-primary-container text-on-primary-container")}
				onClick={event => {
					if (option.disabled || !controller?.isElementEligible(event.currentTarget)) return;
					setOpen(false); triggerRef.current?.focus();
					if (option !== current) onChange(option.value);
				}}>
				<span>{option.label}</span>{option === current && <span aria-hidden>✓</span>}
			</button>)}
		</MenuShell>}
	</>;
}

/** Shared graph/settings range control; the label and value stay paired. */
export function SettingsSlider({ label, min, max, step, value, display, onChange, disabled, showLabel = true }: {
	label: string;
	min?: number;
	max?: number;
	step?: number;
	value: number;
	display?: string;
	/** SettingsRow supplies the visible label when false. */
	showLabel?: boolean;
	onChange: (value: number) => void;
	disabled?: boolean;
}) {
	return <label className={`flex flex-col gap-1${disabled ? " opacity-40" : ""}`}>
		<span className="flex items-center justify-between text-xs text-muted-foreground">
			{showLabel && label}<span className="tabular-nums">{display ?? value}</span>
		</span>
		<input type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled}
			onChange={(e) => onChange(Number(e.target.value))} className="h-1.5 w-full accent-primary" />
	</label>;
}

/** Internal acknowledgement: false retains a rejected/unsaved draft. */
export type SettingsCommitResult = boolean | Promise<boolean>;

/** A thin hex/text input committing on blur + Enter (settings pace, not
 *  typing pace — every commit is a section PUT). */
export function CommitInput({
	value,
	placeholder,
	onCommit,
	ariaLabel,
	testid,
	type = "text",
	disabled,
	min,
	max,
	step,
}: {
	/** "" = unset (the factory default). Mirrors the STORED record —
	 *  after a clamped/normalized commit this flows back and the field
	 *  snaps to the stored truth (owner repro: a negative size kept
	 *  displaying "-5" while 12 was stored). */
	value: string;
	placeholder?: string;
	onCommit: (next: string) => SettingsCommitResult;
	ariaLabel: string;
	testid?: string;
	type?: "text" | "number";
	disabled?: boolean;
	min?: number;
	max?: number;
	step?: number;
}) {
	// Keep the native editing buffer: number inputs can display an incomplete
	// token while exposing value="" and badInput=true. Writing a controlled
	// value back on blur/render would erase text we cannot reconstruct.
	const [initialValue] = useState(value);
	const [, renderAcknowledgement] = useState(0);
	const input = useRef<HTMLInputElement>(null);
	const dirty = useRef(false);
	const revision = useRef(0);
	const latestCommit = useRef(0);
	const pending = useRef(new Set<number>());
	useLayoutEffect(() => {
		if (!dirty.current && input.current && input.current.value !== value) {
			input.current.value = value;
		}
	});

	const commit = async (element: HTMLInputElement) => {
		if (disabled || !dirty.current || element.validity?.badInput) return;
		const version = revision.current;
		if (pending.current.has(version)) return;
		const next = element.value.trim();
		if (next === value && pending.current.size === 0) {
			dirty.current = false;
			renderAcknowledgement((n) => n + 1);
			return;
		}
		const ticket = ++latestCommit.current;
		pending.current.add(version);
		try {
			const accepted = await onCommit(next);
			if (accepted && input.current === element && revision.current === version && latestCommit.current === ticket) {
				dirty.current = false;
				// Reconcile even when normalization accepted the old canonical value.
				renderAcknowledgement((n) => n + 1);
			}
		} catch {
			// Domain adapters own error presentation; a rejected save keeps text.
		} finally {
			pending.current.delete(version);
		}
	};
	return (
		<input
			ref={input}
			type={type}
			defaultValue={initialValue}
			placeholder={placeholder}
			aria-label={ariaLabel}
			data-testid={testid}
			disabled={disabled}
			min={min}
			max={max}
			step={step}
			onInput={() => {
				dirty.current = true;
				revision.current++;
			}}
			onBlur={(e) => { void commit(e.currentTarget); }}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					e.currentTarget.blur();
				}
			}}
			className="h-10 w-40 rounded-xl border border-transparent bg-container-high px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
		/>
	);
}