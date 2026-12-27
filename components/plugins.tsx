"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { SERVER_EVENT_TYPES, type PluginFrontendModule, type ServerEvent } from "@/src/core";
import { useNotifyHub } from "@/components/server-events";
import type { PluginMount, PluginSnapshot } from "@/components/plugin-manager";
import type { createPluginWindowOwner } from "@/components/plugin-window";
import { BUILTIN_MERMAID_LANGUAGE, reservedToolRendererNames } from "@/components/artifacts/names";

const EMPTY: PluginSnapshot = { plugins: [], codeBlocks: [], toolRenderers: [], directory: "", conflicts: [], loading: true, refreshing: false };
const emptySubscribe = () => () => {};
const emptySnapshot = () => EMPTY;
type PluginWindow = ReturnType<typeof createPluginWindowOwner>;
type PluginRuntime = { manager: PluginWindow["manager"] | null; uiStore: PluginWindow["uiStore"] | null; Host: PluginWindow["Host"] | null };
const NO_RUNTIME: PluginRuntime = { manager: null, uiStore: null, Host: null };
const PluginsContext = createContext<PluginRuntime & { snapshot: PluginSnapshot }>({ ...NO_RUNTIME, snapshot: EMPTY });
// asked for as soon as this file runs, so it downloads while the page hydrates
const pluginWindow = () => import("@/components/plugin-window");
if (typeof window !== "undefined") pluginWindow().catch(() => { /* the provider asks again */ });

declare global {
	interface Window {
		__lhImportPlugin?: (url: string) => Promise<PluginFrontendModule>;
		__lhPluginLoader?: Promise<void>;
		__lhPluginWindow?: PluginWindow;
	}
}

/** The external module must be imported by the BROWSER, not rewritten into a
 * Next/Webpack chunk. This public module installs the native import wrapper;
 * await its load event before ever asking it to import a package asset. */
export async function importPluginModule(url: string): Promise<PluginFrontendModule> {
	if (!window.__lhImportPlugin) {
		window.__lhPluginLoader ??= new Promise<void>((resolve, reject) => {
			const script = document.createElement("script");
			script.type = "module";
			script.src = "/plugin-loader.js";
			script.onload = () => {
				if (window.__lhImportPlugin) resolve();
				else reject(new Error("Plugin module loader did not initialize"));
			};
			script.onerror = () => { script.remove(); reject(new Error("Plugin module loader could not be loaded")); };
			document.head.appendChild(script);
		}).catch(error => { window.__lhPluginLoader = undefined; throw error; });
		await window.__lhPluginLoader;
	}
	return window.__lhImportPlugin!(url);
}

export function PluginsProvider({ children }: { children: ReactNode }) {
	const hub = useNotifyHub();
	if (!hub) throw new Error("useNotifyHub requires <ServerEventsProvider>");
	const router = useRouter();
	const routerRef = useRef(router);
	routerRef.current = router;
	const [runtime, setRuntime] = useState(NO_RUNTIME);
	const { manager } = runtime;
	useEffect(() => {
		let release: (() => void) | undefined;
		let left = false;
		const take = (owner: PluginWindow) => {
			setRuntime({ manager: owner.manager, uiStore: owner.uiStore, Host: owner.Host });
			release = owner.acquire();
		};
		if (window.__lhPluginWindow && !window.__lhPluginWindow.disposed) take(window.__lhPluginWindow);
		else void pluginWindow().then(({ createPluginWindowOwner }) => {
			if (left) return;
			if (!window.__lhPluginWindow || window.__lhPluginWindow.disposed) {
				window.__lhPluginWindow = createPluginWindowOwner({
					reservedCodeBlockLanguages: [BUILTIN_MERMAID_LANGUAGE], reservedToolNames: reservedToolRendererNames(),
					fetch: (...args) => fetch(...args), importModule: importPluginModule,
					pathname: () => window.location.pathname, navigate: path => routerRef.current.push(path),
					openSettings: pluginId => window.dispatchEvent(new CustomEvent("lh:open-plugin-settings", { detail: pluginId })),
					style: (url, onError) => {
						const link = document.createElement("link");
						link.rel = "stylesheet"; link.href = url; link.onerror = onError;
						document.head.appendChild(link);
						return () => { link.onerror = null; link.remove(); };
					},
				});
			}
			take(window.__lhPluginWindow);
		}).catch(error => console.error("The plugin runtime could not be loaded", error));
		return () => { left = true; release?.(); };
	}, []);
	useEffect(() => {
		if (!manager) return;
		const offs = SERVER_EVENT_TYPES.map(type => hub.subscribe(type, payload => {
			if (type === "plugin-message") manager.notify(payload as Parameters<typeof manager.notify>[0]);
			else manager.appEvent({ type, ...payload } as ServerEvent);
		}));
		offs.push(hub.onResync(() => manager.resync()));
		return () => { for (const off of offs) off(); };
	}, [hub, manager]);
	const snapshot = useSyncExternalStore(manager?.subscribe ?? emptySubscribe, manager?.getSnapshot ?? emptySnapshot, emptySnapshot);
	return <PluginsContext.Provider value={{ ...runtime, snapshot }}>{children}</PluginsContext.Provider>;
}

/** Missing-provider fallback is intentional: existing sidebar render tests and
 * independent shells don't need plugin infrastructure to render. */
export function usePlugins() { return useContext(PluginsContext); }

/** Render inside SettingsDialogProvider: host widgets keep the real app contexts. */
export function PluginWidgets() {
	const { uiStore, Host } = usePlugins();
	return uiStore && Host ? <Host store={uiStore} /> : null;
}

/** Plugins own this DOM subtree (including their own bundled React root if
 * desired). React owns only the outer frame and its inline error surface. */
export function PluginMountPoint({ pluginId, mount, label }: { pluginId: string; mount: PluginMount; label: string }) {
	const { manager } = usePlugins();
	const container = useRef<HTMLDivElement>(null);
	const [error, setError] = useState<string>();
	useEffect(() => {
		setError(undefined);
		if (!manager || !container.current) return;
		return manager.mount(pluginId, mount, container.current, setError);
	}, [manager, pluginId, mount]);
	return <>
		{error && <p role="alert" className="px-3 py-2 text-xs text-destructive">{label}: {error}</p>}
		<div ref={container} data-plugin-mount="" aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col" />
	</>;
}
