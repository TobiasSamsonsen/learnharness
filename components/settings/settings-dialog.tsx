"use client";
/**
 * THE SETTINGS DIALOG (settings-app wave, 2026-09-20): the thin settings
 * page graduated into the designed surface — a centered modal over
 * everything, left section nav + one scrolling content column.
 *
 * Owner decisions this wave:
 * - Dialog, not a page: opens over whatever screen you're on (the payoff:
 *   appearance edits restyle the chat LIVE behind the dialog). Escape,
 *   backdrop, and ✕ all close. Modal-only — /settings redirects, so
 *   nothing links into a dead surface.
 * - Left section nav in the app's mono chrome, with small decorative
 *   Lucide icons for the built-in sections; active = bg-accent. Icons
 *   inherit the row's color, without a separate palette.
 * - The dialog is surface-agnostic by construction: the sections talk to
 *   /api/settings* and localStorage only, so this shell can be re-mounted
 *   as a true OS window in the Electron round with near-zero churn.
 *
 * The record + the single `write` seam moved here from the thin page:
 * one record instance for the whole dialog, sections write through it,
 * switching sections never refetches.
 */

import { LanguageSection } from "@/components/settings/language-section";
import { PracticeSection } from "@/components/settings/practice-section";
import { PaceSection } from "@/components/settings/pace-section";
import { LessonSection } from "@/components/settings/lesson-section";
import { LearnerSection } from "@/components/settings/learner-section";
import { QuestionsSection } from "@/components/settings/questions-section";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useId,
	useRef,
	useState,
	type ReactElement,
	type ReactNode,
	type RefObject,
} from "react";
import { BotIcon, DownloadIcon, GraduationCapIcon, KeyIcon, KeyboardIcon, MicIcon, PaletteIcon, PlugIcon, PuzzleIcon, RefreshCwIcon, WaypointsIcon, type LucideIcon } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";
import { PluginIdentityIcon } from "@/components/plugin-icon";
import { useInteractionLayers, type CloseOutcome, type CloseReason } from "@/components/interaction-layers";
import {
	CURRENT_SETTINGS_VERSION,
	resolveExpandByDefault,
	type AppearanceSettings,
	type CompactionSettings,
	type DisclosureKind,
	type GraphSettings,
	type PluginInfo,
	type UserSettings,
} from "@/src/core";
import { Leave } from "@/components/motion/leave";
import { comeIn, useOnChange } from "@/components/motion/slide";
import { useAppearance } from "./appearance.tsx";
import { SettingsSection } from "./controls.tsx";
import { UpdateSettings } from "./update-settings.tsx";
import { AgentSection, composePromptSwitch } from "./agent-section.tsx";
import type { ModelsSettings } from "@/src/core";
import { MENU_CLOSE_EVENT, MENU_OPEN_EVENT } from "@/components/menu-shell";
import { notifySettingsSaved, useSettingsSaved } from "@/components/settings-signal";
import { KeysSection } from "./keys-section.tsx";
import { SyncSection } from "./sync-section.tsx";
import { Hint } from "@/components/ui/hint";
import { AppearanceSection, GraphSection, StartExpandedSwitches } from "./appearance-section.tsx";
import { KeyboardSection } from "./keyboard-section.tsx";
import { PluginsSection } from "./plugins-section.tsx";
import { PluginSettingsPage } from "./plugin-settings-page.tsx";
import { usePlugins } from "@/components/plugins";
import { ChatGPTUIProvider } from "./chatgpt-connection.tsx";
import { NativeSubscriptionUIProvider } from "./subscription-connections.tsx";

/** Owner (2026-09-20): hints earn their place — mechanics-explaining
 *  prose is out; only the keyboard note stays (storage location is a
 *  real question users ask). */
const SECTIONS = [
	// everyday choices first, the rest under its own heading (owner, 2026-12-22, E3)
	{ id: "learning", label: "Learning", icon: GraduationCapIcon, group: "Everyday", summary: "Language, pace, difficulty, questions, how you learn best" },
	{ id: "appearance", label: "Appearance", icon: PaletteIcon, group: "Everyday", summary: "Theme, reading font, colours" },
	{ id: "dictation", label: "Dictation", icon: MicIcon, group: "Everyday", summary: "Engine, language, speech models" },
	{ id: "keys", label: "Accounts", icon: KeyIcon, group: "Everyday", summary: "Subscriptions, API keys, Claude CLI, search keys" },
	{ id: "sync", label: "Sync", icon: RefreshCwIcon, group: "Everyday", summary: "Keep devices in step, connect a tablet" },
	{ id: "updates", label: "Updates", icon: DownloadIcon, group: "Everyday", summary: "Version and release notes" },
	{ id: "agent", label: "Models and agent", icon: BotIcon, group: "Advanced", summary: "Models, roles, tools, prompts" },
	{ id: "graph", label: "Graph", icon: WaypointsIcon, group: "Advanced", summary: "Extraction and rendering" },
	{ id: "keyboard", label: "Keyboard", icon: KeyboardIcon, group: "Advanced", summary: "Shortcuts, stored on this device" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"] | "plugins" | "core-plugins" | `plugin:${string}`;
const FIRST_SECTION: SectionId = "learning";
/** Names from before the regrouping that links may still use: the desktop app's update check opens "general". */
const OLD_SECTIONS: Record<string, SectionId> = { general: "updates", learner: "learning" };
export const settingsSection = (name: string): SectionId => OLD_SECTIONS[name] ?? (name as SectionId);

/** `open(section?, row?)` — the optional ROW deep-links into the Keys
 *  section with that row unfolded (zero-keys wave: the dictation error's
 *  click lands on the Deepgram row). `row` is the KEY ID (the env-var
 *  name, e.g. DEEPGRAM_API_KEY — KeysSection's openRow state), not the
 *  row's testid. */
const DialogContext = createContext<{ open: (section?: string, row?: string) => void }>({ open: () => {} });
// Authority belongs to the persistent Settings host, not a particular field or
// open/close lifetime: a delayed response must not roll back a newer ACK.
interface SettingsWriteOrder {
	issued: number;
	acknowledged: number;
	disclosureSave?: Promise<void>;
	record?: UserSettings;
	fileAccessError?: string | null;
	pendingWrites: number;
	promptDeletion?: Promise<void>;
	listeners: Set<(record: UserSettings, fileAccessError: string | null) => void>;
}
const newWriteOrder = (): SettingsWriteOrder => ({ issued: 0, acknowledged: 0, pendingWrites: 0, listeners: new Set() });
// Settings runs on supported browsers that predate Promise.withResolvers.
function settingsCompletion() {
	let resolve!: () => void;
	const promise = new Promise<void>(done => { resolve = done; });
	return { promise, resolve };
}
const WriteOrderContext = createContext<RefObject<SettingsWriteOrder> | null>(null);

/** AppShell-level mount: the sidebar row and the mod+, chord call this.
 *  `open(section)` lands the dialog on a specific section (the first-run
 *  setup flow deep-links to Keys when no provider key exists yet). */
export function SettingsDialogProvider({
	children,
}: {
	children: React.ReactNode;
}) {
	const interactions = useInteractionLayers();
	const layerId = useId();
	const writeOrder = useRef(newWriteOrder());
	const [show, setShow] = useState(false);
	const [landOn, setLandOn] = useState<SectionId>(FIRST_SECTION);
	/** Below 1024px the dialog opens on the category list; a deep link (a section was named) lands on its page. */
	const [landOnPage, setLandOnPage] = useState(false);
	const [landOnRow, setLandOnRow] = useState<string | null>(null);
	const [navigationRequest, setNavigationRequest] = useState(0);
	const open = useCallback((section?: string, row?: string) => {
		// Returning to this singleton is a bounded request, not a forced pop.
		// Controlled layers may accept closure before React commits it.
		if (interactions.getLayer(layerId) && interactions.popTo(layerId) !== "closed") return;
		interactions.invalidateOpening();
		setNavigationRequest(request => request + 1);
		setLandOn(section ? settingsSection(section) : FIRST_SECTION);
		setLandOnRow(row ?? null);
		setLandOnPage(section !== undefined);
		setShow(true);
	}, [interactions, layerId]);
	const close = useCallback((): CloseOutcome => { setShow(false); return "closed"; }, []);
	useEffect(() => window.lh?.onOpenSettings?.((section) => open(section)), [open]);
	useEffect(() => {
		const onPluginSettings = (event: Event) => {
			const pluginId: unknown = (event as CustomEvent<unknown>).detail;
			if (typeof pluginId === "string") open(`plugin:${pluginId}`);
		};
		window.addEventListener("lh:open-plugin-settings", onPluginSettings);
		return () => window.removeEventListener("lh:open-plugin-settings", onPluginSettings);
	}, [open]);
	return (
		<ChatGPTUIProvider><NativeSubscriptionUIProvider><WriteOrderContext.Provider value={writeOrder}><DialogContext.Provider value={{ open }}>
			{children}
			{show && (
				<SettingsDialog onClose={close} initialSection={landOn} initialRow={landOnRow} initialPage={landOnPage} navigationRequest={navigationRequest} layerId={layerId} />
			)}
		</DialogContext.Provider></WriteOrderContext.Provider></NativeSubscriptionUIProvider></ChatGPTUIProvider>
	);
}

export function useSettingsDialog() {
	return useContext(DialogContext);
}

function SettingsDialog({
	onClose,
	initialSection,
	initialRow,
	initialPage = false,
	navigationRequest,
	layerId,
}: {
	onClose: () => CloseOutcome;
	initialSection: SectionId;
	navigationRequest: number;
	layerId: string;
	/** The keys-section row to unfold (see DialogContext above). */
	initialRow: string | null;
	/** Phone layout: open on the section's page (a deep link) instead of the category list. */
	initialPage?: boolean;
}) {
	// Keep the original visual frame and plain dim backdrop. The shared
	// untransformed boundary also contains this modal's portaled menus.
	return <SettingsDialogBody onClose={onClose} initialSection={initialSection}
		initialRow={initialRow} initialPage={initialPage} navigationRequest={navigationRequest}
		renderFrame={(frame, layerClose) => <HostDialog open layerId={layerId} ownerId={null}
			onClose={layerClose} frame={frame} aria-label="Settings"
			backdropProps={{
				className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80",
				"data-testid": "settings-backdrop",
			}}>{frame.props.children}</HostDialog>} />;
}

/** The dialog without the portal/backdrop — the SSR-testable frame
 *  (portals render nothing under renderToStaticMarkup). */
export function SettingsDialogBody({
	onClose,
	initialSection = FIRST_SECTION,
	initialRow = null,
	initialPage = false,
	navigationRequest = 0,
	renderFrame,
}: {
	onClose: () => CloseOutcome | void;
	/** The runtime supplies the shared modal shell; standalone SSR retains the frame. */
	/** `close` is the layer's own close: on a phone the Android back steps a category's page back to the list first. */
	renderFrame?: (frame: ReactElement<{ children: ReactNode }>, close: (reason: CloseReason) => CloseOutcome) => ReactNode;
	initialSection?: SectionId;
	/** Repeated opens must retarget even when the requested section is unchanged. */
	navigationRequest?: number;
	/** The keys row to unfold on arrival (null = none). While-open
	 *  retargets follow it exactly like initialSection below. */
	initialRow?: string | null;
	/** Phone layout: open on the section's page (a deep link) instead of the category list. */
	initialPage?: boolean;
}) {
	const { onAppearanceChange } = useAppearance();
	const inheritedWriteOrder = useContext(WriteOrderContext);
	const standaloneWriteOrder = useRef(newWriteOrder());
	const writeOrder = inheritedWriteOrder ?? standaloneWriteOrder;
	const { snapshot } = usePlugins();
	const [record, setRecord] = useState<UserSettings | null | undefined>(
		undefined,
	);
	const [error, setError] = useState<string | null>(null);
	const [fileAccessError, setFileAccessError] = useState<string | null>(null);
	// MenuShell open-count — drives the content column's scroll lock.
	const [openMenus, setOpenMenus] = useState(0);
	const contentRef = useRef<HTMLDivElement | null>(null);
	// Scroll-lock (fix wave, owner ruling: the scrollbar MAY stay,
	// scrolling must NOT happen, nothing may move): the content column
	// keeps overflow-y-auto — the scrollbar and every width stay exactly
	// as they are — and while any MenuShell is open, non-passive wheel +
	// touchmove listeners on the column preventDefault. React attaches
	// synthetic wheel/touch passively at the root, so this needs the
	// native-listener ref seam.
	useEffect(() => {
		const el = contentRef.current;
		if (!el || openMenus === 0) return;
		const block = (e: Event) => e.preventDefault();
		el.addEventListener("wheel", block, { passive: false });
		el.addEventListener("touchmove", block, { passive: false });
		return () => {
			el.removeEventListener("wheel", block);
			el.removeEventListener("touchmove", block);
		};
	}, [openMenus]);

	useEffect(() => {
		const onOpen = () => setOpenMenus((n) => n + 1);
		const onClose = () => setOpenMenus((n) => Math.max(0, n - 1));
		window.addEventListener(MENU_OPEN_EVENT, onOpen);
		window.addEventListener(MENU_CLOSE_EVENT, onClose);
		return () => {
			window.removeEventListener(MENU_OPEN_EVENT, onOpen);
			window.removeEventListener(MENU_CLOSE_EVENT, onClose);
		};
	}, []);
	const [active, setActive] = useState<SectionId>(initialSection);
	/** Below 1024px: the category list, or one category's page (the left nav and the tab strip are gone there). */
	const [view, setView] = useState<"list" | "page">(initialPage ? "page" : "list");
	const titleRef = useRef<HTMLHeadingElement>(null);
	useOnChange(view, () => comeIn(titleRef.current));
	// A deep-link fired while the dialog is ALREADY open (first exercised by
	// the wave-6 embedding picker's "Add a provider key first…" link — the
	// picker itself died with wave 7, the mechanism is general) changes
	// initialSection under our feet — follow it, or the link silently does
	// nothing.
	useEffect(() => {
		setActive(initialSection);
		if (initialPage) setView("page");
	}, [initialSection, initialPage, navigationRequest]);

	const enabledPlugins = snapshot.plugins.filter(plugin => plugin.info.enabled && (plugin.info.origin === "core" || snapshot.communityEnabled));
	const activePluginId = active.startsWith("plugin:") ? active.slice("plugin:".length) : null;
	const installedPlugin = snapshot.plugins.find(plugin => plugin.info.id === activePluginId);
	const restrictedPlugin = installedPlugin?.info.origin === "community" && !snapshot.communityEnabled;
	const activePlugin = restrictedPlugin ? undefined : installedPlugin;
	// Keep a deep link pending while discovery loads. Restricted and uninstalled
	// destinations return to management without retaining the previous page.
	const missingPlugin = activePluginId !== null && (restrictedPlugin || (!activePlugin && !snapshot.loading));
	const management = installedPlugin?.info.origin === "core" ? "core-plugins" : "plugins";
	useEffect(() => {
		if (missingPlugin) setActive(management);
	}, [missingPlugin, management]);
	const selected = missingPlugin ? management : active;
	const navSections: ({ id: SectionId; label: string; group: string; summary?: string } & ({ icon: LucideIcon } | { plugin: PluginInfo }))[] = [
		...SECTIONS,
		{ id: "core-plugins", label: "Core plugins", icon: PlugIcon, group: "Plugins", summary: "Flashcards, drawing pad and the rest that comes along" },
		{ id: "plugins", label: "Community plugins", icon: PuzzleIcon, group: "Plugins", summary: "Plugins from others" },
		...enabledPlugins.map(({ info }) => ({ id: `plugin:${info.id}` as const, label: info.manifest?.name ?? info.id, group: "Plugins", plugin: info })),
	];
	const navGroups = [...new Set(navSections.map((s) => s.group))].map((name) => ({ name, sections: navSections.filter((s) => s.group === name) }));

	// A save may finish after its original dialog closes. Publish its
	// acknowledged snapshot to whichever Settings instance is mounted now.
	useEffect(() => {
		const authority = writeOrder.current;
		const apply = (record: UserSettings, fileAccessError: string | null) => {
			setRecord(record);
			setFileAccessError(fileAccessError);
		};
		authority.listeners.add(apply);
		return () => { authority.listeners.delete(apply); };
	}, [writeOrder]);

	// Fetch once per dialog mount, and refresh when keys or sync update settings out-of-band.
	// A GET started before a newer acknowledged save cannot roll it back.
	const reloadSettings = useCallback((isAlive: () => boolean = () => true) => {
		const authority = writeOrder.current;
		const acknowledgedAtRead = authority.acknowledged;
		const applyLoaded = (loaded: UserSettings | null, fileError: string | null = null) => {
			if (!isAlive()) return;
			const unchanged = authority.acknowledged === acknowledgedAtRead;
			if (unchanged && loaded) {
				authority.record = loaded;
				authority.fileAccessError = fileError;
			}
			setRecord(unchanged ? loaded : authority.record ?? loaded);
			setFileAccessError(unchanged ? fileError : authority.fileAccessError ?? null);
		};
		return fetch("/api/settings")
			.then((r) =>
				r.ok ? r.json() : Promise.reject(new Error(`status ${r.status}`)),
			)
			.then((body: { settings: UserSettings | null; fileAccessError?: string }) =>
				applyLoaded(body.settings ?? { version: CURRENT_SETTINGS_VERSION }, body.fileAccessError ?? null),
			)
			.catch(() => applyLoaded(null));
	}, [writeOrder]);

	useEffect(() => {
		let alive = true;
		void reloadSettings(() => alive);
		return () => { alive = false; };
	}, [reloadSettings]);

	useSettingsSaved((section) => {
		if (section === "keys" || section === "sync") void reloadSettings();
	});

	/** ONE writer for the whole dialog: PUT the whole section, keep the
	 *  record mirror in sync, surface route errors inline (a 400 is a
	 *  schema mistake caught by the validation surface). */
	const write = useCallback(
		async (
			section: "general" | "agent" | "models" | "appearance" | "graph" | "compaction" | "learner",
			body: object,
			confirms?: (stored: UserSettings) => boolean,
		): Promise<boolean> => {
			const authority = writeOrder.current;
			while (authority.promptDeletion) await authority.promptDeletion;
			const ticket = ++authority.issued;
			authority.pendingWrites++;
			setError(null);
			try {
				const res = await fetch(`/api/settings/${section}`, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body),
				});
				if (!res.ok) {
					const detail = (await res.json().catch(() => ({}))) as {
						error?: string;
					};
					if (ticket === writeOrder.current.issued) setError(`${section}: ${detail.error ?? res.status}`);
					return false;
				}
				// Only the acknowledged record is canonical: never substitute the
				// request body, including when normalization leaves the old value.
				const reply = (await res.json().catch(() => null)) as { settings?: UserSettings; fileAccessError?: string } | null;
				const stored = reply?.settings;
				if (!stored || typeof stored !== "object" || Array.isArray(stored) || stored.version !== 1 ||
					!stored[section] || typeof stored[section] !== "object" || Array.isArray(stored[section])) {
					if (ticket === writeOrder.current.issued) setError(`${section}: Could not confirm saved settings. Your input has been kept.`);
					return false;
				}
				if (ticket >= writeOrder.current.acknowledged) {
					writeOrder.current.acknowledged = ticket;
					writeOrder.current.record = stored;
					writeOrder.current.fileAccessError = reply?.fileAccessError ?? null;
					for (const apply of writeOrder.current.listeners) apply(stored, writeOrder.current.fileAccessError);
					// Every accepted response is a full canonical record, including
					// appearance saved by an earlier, still-pending section request.
					onAppearanceChange(stored.appearance);
				}
				notifySettingsSaved(section);
				return confirms?.(stored) ?? true;
			} catch (error) {
				if (ticket === writeOrder.current.issued) setError(`${section}: ${error instanceof Error ? error.message : String(error)}`);
				return false;
			} finally {
				authority.pendingWrites--;
			}
		},
		[onAppearanceChange, writeOrder],
	);

	/** A model-profile action (fork addition): one server write over the models, agent and profiles sections. Like `write`, it takes a
	 *  write-order ticket, so a slower earlier save cannot roll it back and it cannot clobber a newer ACK. */
	const profileAction = useCallback(async (action: { action: string; name: string; newName?: string }): Promise<string | null> => {
		const authority = writeOrder.current;
		// Same guard as `write` (upstream v0.7.0 prompt-delete race): wait for a running prompt delete, and count as a pending write
		// so a prompt delete cannot patch the mirror while this action is in flight.
		while (authority.promptDeletion) await authority.promptDeletion;
		const ticket = ++authority.issued;
		authority.pendingWrites++;
		try {
			const res = await fetch("/api/settings/profiles", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(action),
			}).catch(() => null);
			if (!res?.ok) return ((await res?.json().catch(() => ({}))) as { error?: string } | undefined)?.error ?? "Could not change the profile";
			const reply = (await res.json().catch(() => null)) as { settings?: UserSettings; fileAccessError?: string } | null;
			const stored = reply?.settings;
			if (stored && ticket >= authority.acknowledged) {
				authority.acknowledged = ticket;
				authority.record = stored;
				authority.fileAccessError = reply?.fileAccessError ?? null;
				for (const apply of authority.listeners) apply(stored, authority.fileAccessError);
			}
			for (const section of ["models", "agent"] as const) notifySettingsSaved(section);
			return null;
		} finally {
			authority.pendingWrites--;
		}
	}, [writeOrder]);

	// Esc and the backdrop close the dialog; the Android back from a category's page returns to the category list first
	// (below 1024px, where the list exists) and only from the list closes. The layer owner decides, not a per-dialog listener.
	const layerClose = (reason: CloseReason): CloseOutcome => {
		if (reason === "back" && view === "page" && window.matchMedia("(max-width: 1023.98px)").matches) {
			setView("list");
			return "handled-without-close";
		}
		return onClose() ?? "closed";
	};

	async function deletePromptOverride(path: string, remove: () => Promise<boolean>) {
		const authority = writeOrder.current;
		// DELETE only acknowledges a key removal. Don't patch a mirror that
		// hasn't seen preceding full-record ACKs, and never queue a delete.
		if (authority.promptDeletion || authority.pendingWrites) return "settings-busy" as const;
		const settled = settingsCompletion();
		authority.promptDeletion = settled.promise;
		try {
			if (!await remove()) return "delete-failed" as const;
			const stored = authority.record;
			if (stored?.agent?.prompts?.[path] !== undefined) {
				const patched = { ...stored, agent: composePromptSwitch(stored.agent, path, false) };
				authority.acknowledged = ++authority.issued;
				authority.record = patched;
				for (const apply of authority.listeners) apply(patched, authority.fileAccessError ?? null);
			}
			return "deleted" as const;
		} finally {
			authority.promptDeletion = undefined;
			settled.resolve();
		}
	}

	// Each click flips the last acknowledged value. Keep the queue on the
	// Settings host so closing and reopening the dialog cannot reorder saves.
	function toggleDisclosure(kind: DisclosureKind) {
		const authority = writeOrder.current;
		const save = async () => {
			const appearance = authority.record?.appearance;
			const open = resolveExpandByDefault(appearance?.expandByDefault)[kind];
			await write("appearance", { ...appearance, expandByDefault: { ...appearance?.expandByDefault, [kind]: !open } });
		};
		authority.disclosureSave = (authority.disclosureSave ?? Promise.resolve()).then(save);
	}

	const frame = (
		<div
			tabIndex={-1}
			role="dialog"
			aria-modal="true"
			aria-label="Settings"
			data-testid="settings-dialog"
			className={
					// Below 1024px (M5, the sidebar drawer's line) the dialog IS the
					// screen: edge to edge, padded by the safe-area insets.
					// It grows with the screen up to 1120x800, keeping a margin (owner, 2026-11-16: 920x620 left a tablet's room unused).
					"lh-fullscreen-phone flex h-[min(800px,calc(100vh-4rem))] w-[min(1120px,90vw)] flex-col overflow-hidden rounded-md border border-border bg-card shadow-xl " +
					"max-lg:h-full max-lg:max-h-none max-lg:w-full max-lg:max-w-none max-lg:rounded-none max-lg:border-0 max-lg:shadow-none " +
					"max-lg:pb-[var(--lh-safe-bottom)] max-lg:pl-[var(--lh-safe-left)] max-lg:pr-[var(--lh-safe-right)] max-lg:pt-[var(--lh-safe-top)]"
				}
			onClick={(e) => e.stopPropagation()}
		>
			{/* Header — the app's quiet CMU title language. */}
			<header className="flex h-15 shrink-0 items-center gap-3 border-b border-border px-5">
				{view === "page" && (
					<button
						type="button"
						aria-label="Back to settings"
						data-testid="settings-back"
						onClick={() => setView("list")}
						className="lh-touch -ml-3 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:hidden"
					>
						<svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
							<path d="M10 3L5 8l5 5" />
						</svg>
					</button>
				)}
				<h2 ref={titleRef} className="font-title text-2xl tracking-tight">
					{view === "page" ? (
						<>
							<span className="lg:hidden">{navSections.find((s) => s.id === selected)?.label}</span>
							<span className="max-lg:hidden">Settings</span>
						</>
					) : (
						"Settings"
					)}
				</h2>
				<Hint
						// Esc closes through the shared interaction owner.
						label="Close"
						binding="escape"
						side="left"
					>
						<button
					type="button"
					aria-label="Close settings"
					data-testid="settings-close"
					className="ml-auto size-7 rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:size-11"
					onClick={onClose}
				>
					<svg
						viewBox="0 0 16 16"
						className="mx-auto size-3.5"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.5"
					>
						<path d="M4 4l8 8M12 4l-8 8" />
					</svg>
				</button>
					</Hint>
			</header>

			<div className="flex min-h-0 flex-1 max-lg:relative max-lg:flex-col max-lg:overflow-hidden">
				{/* Left nav — mono labels and theme-inherited decorative icons,
					    active = bg-accent. */}
				<nav
					aria-label="Settings sections"
					data-testid="settings-nav"
					// Below 1024px the left nav gives way to the category list (settings-list) and one category's page.
					className="flex min-h-0 w-48 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border p-2 max-lg:hidden"
				>
					{navGroups.map((group) => (
						<div key={group.name} role="group" aria-label={group.name} className="flex shrink-0 flex-col gap-1 pb-2">
							<p aria-hidden className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground/80">{group.name}</p>
							{group.sections.map((s) => (
							<button
								key={s.id}
								type="button"
								data-testid={`settings-nav-${s.id}`}
								aria-current={selected === s.id}
								className={`flex w-full items-center gap-2 break-words rounded-sm px-3 py-1.5 text-left font-ui text-sm transition-colors [@media(pointer:coarse)]:py-2.5 ${
									selected === s.id
										? "bg-accent text-foreground"
										: "text-muted-foreground hover:bg-accent hover:text-foreground"
								}`}
								onClick={() => setActive(s.id)}
							>
								{"icon" in s ? <s.icon aria-hidden="true" focusable="false" className="size-3.5 shrink-0" />
									: <PluginIdentityIcon info={s.plugin} className="size-3.5 shrink-0" />}
								<span className="min-w-0">{s.label}</span>
							</button>
							))}
						</div>
					))}
				</nav>

				{/* The phone's category list (Material 3 Expressive, owner 2026-10-29): every category is one large row with a
				    one-line description; a tap opens that category's page, the back arrow returns. */}
				<Leave>{view === "list" && (
					<nav data-motion="under" aria-label="Settings categories" data-testid="settings-list" className="min-h-0 flex-1 overflow-y-auto p-3 lg:hidden">
						{navGroups.map((group) => (
						<section key={group.name} aria-label={group.name} className="mb-5">
						<h3 className="px-2 pb-2 text-sm font-semibold text-muted-foreground">{group.name}</h3>
						<ul className="flex flex-col gap-2">
							{group.sections.map((s) => (
								<li key={s.id}>
									<button
										type="button"
										data-testid={`settings-list-${s.id}`}
										onClick={() => {
											setActive(s.id);
											setView("page");
										}}
										className="lh-touch lh-press flex min-h-14 w-full items-center gap-3 rounded-lgi bg-accent/60 px-4 py-3 text-left transition-colors hover:bg-accent active:rounded-xl"
									>
										<span className="min-w-0 flex-1">
											<span className="block font-ui text-sm text-foreground">{s.label}</span>
											{s.summary && <span className="block text-xs text-muted-foreground">{s.summary}</span>}
										</span>
										<svg viewBox="0 0 16 16" aria-hidden className="size-4 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
											<path d="M6 3l5 5-5 5" />
										</svg>
									</button>
								</li>
							))}
						</ul>
						</section>
						))}
					</nav>
				)}</Leave>

				{/* Content column — one section at a time, this scrolls — and
				    LOCKS while any MenuShell is open (owner ruling: no
				    scrolling with a dropdown down; MenuShell announces
				    open/close, the count keeps overlap honest). The lock
				    intercepts wheel/touch instead of hiding the scrollbar —
				    nothing may shift when the lock engages. */}
				<div
					ref={contentRef}
					// on a phone it lies over the list, or waits beside the screen
					className={`lh-settings-page min-h-0 min-w-0 flex-1 overflow-y-auto max-lg:absolute max-lg:inset-0 max-lg:bg-card ${view === "list" ? "max-lg:invisible max-lg:translate-x-full" : ""}`}
					data-away={view === "list" ? "" : undefined}
					data-testid="settings-content"
				>
					{error && !activePluginId && selected !== "plugins" && selected !== "core-plugins" && (
						<p
							role="alert"
							className="m-4 rounded-sm border border-error/40 px-3 py-2 text-xs text-error"
							data-testid="settings-error"
						>
							{error}
						</p>
					)}
					{selected === "plugins" || selected === "core-plugins" ? <PluginsSection origin={selected === "core-plugins" ? "core" : "community"} onOpenSettings={pluginId => setActive(`plugin:${pluginId}`)} />
						: activePlugin ? <PluginSettingsPage key={`${activePlugin.info.id}/${activePlugin.info.revision}`} plugin={activePlugin} />
							: activePluginId !== null ? <p role="status" className="px-6 py-5 text-xs text-muted-foreground">Loading plugins…</p>
								: record === undefined ? (
						<p className="px-6 py-5 text-xs text-muted-foreground/70">
							Loading settings…
						</p>
					) : record === null ? (
						<p className="px-6 py-5 text-xs text-muted-foreground/70">
							Settings could not be loaded — refresh to retry.
						</p>
					) : (
						<div>
							{active === "updates" && (
								<SettingsSection title="Updates" testid="section-updates">
									<UpdateSettings
										autoUpdate={record.general?.autoUpdate ?? true}
										onAutoUpdateChange={(on) =>
											void write("general", { ...record.general, autoUpdate: on })
										}
									/>
								</SettingsSection>
							)}
							{active === "learning" && (
								<SettingsSection title="Learning" testid="section-learning">
									<LanguageSection
										general={record.general}
										onChange={(next) => void write("general", next)}
									/>
									<PaceSection
										general={record.general}
										onChange={(next) => void write("general", next)}
									/>
									<PracticeSection
										general={record.general}
										onChange={(next) => void write("general", next)}
									/>
									<QuestionsSection
										agent={record.agent}
										appearance={record.appearance}
										onAgentChange={(next) => void write("agent", next)}
										onAppearanceChange={(next) => void write("appearance", next)}
									/>
									<LearnerSection learner={record.learner} onChange={(next) => void write("learner", next)} />
								</SettingsSection>
							)}
							{active === "sync" && (
								<SettingsSection title="Sync" testid="section-sync">
									<SyncSection />
								</SettingsSection>
							)}
							{active === "keys" && (
								<SettingsSection title="Accounts" testid="section-keys">
									<KeysSection
										initialRow={initialRow ?? undefined}
										general={record.general}
										onGeneralChange={(next) => void write("general", next)}
									/>
								</SettingsSection>
							)}
							{active === "dictation" && (
								<SettingsSection title="Dictation" testid="section-dictation">
									<KeysSection
										scope="dictation"
										initialRow={initialRow ?? undefined}
										general={record.general}
										onGeneralChange={(next) => void write("general", next)}
									/>
								</SettingsSection>
							)}
							{active === "agent" && (
								<SettingsSection
									title="Models and agent"
									testid="section-agent"
								>
									<AgentSection
										agent={record.agent}
										fileAccessError={fileAccessError}
										models={record.models}
										profiles={record.profiles}
										graph={record.graph}
										compaction={record.compaction}
										onModelsChange={(next: ModelsSettings) =>
											void write("models", next)
										}
										onSectionChange={(next, confirms) =>
											write("agent", next, confirms && (stored => confirms(stored.agent ?? {})))
										}
										onDeletePromptOverride={deletePromptOverride}
										onCompactionChange={(next: CompactionSettings) =>
											write("compaction", next)
										}
										onProfileAction={profileAction}
									/>
									<LessonSection
										general={record.general}
										onChange={(next) => void write("general", next)}
									/>
								</SettingsSection>
							)}
							{active === "appearance" && (
								<SettingsSection
									title="Appearance"
									testid="section-appearance"
								>
									<AppearanceSection
										appearance={record.appearance}
										onSectionChange={(next: AppearanceSettings) =>
											write("appearance", next)
										}
									/>
									<StartExpandedSwitches onToggle={toggleDisclosure} />
								</SettingsSection>
							)}
							{active === "graph" && (
								<SettingsSection
									title="Graph"
									testid="section-graph"
								>
									<GraphSection
										graph={record.graph}
										onSectionChange={(next: GraphSettings) =>
											write("graph", next)
										}
									/>
								</SettingsSection>
							)}
							{active === "keyboard" && (
								<SettingsSection
									title="Keyboard"
									hint="Stored on this device"
									testid="section-keyboard"
								>
									<KeyboardSection />
								</SettingsSection>
							)}
						</div>
					)}
				</div>
			</div>
		</div>
	);
	return renderFrame ? renderFrame(frame, layerClose) : frame;
}
