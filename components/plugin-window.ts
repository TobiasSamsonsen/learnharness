"use client";

// The plugin runtime: the manager, its schema validation and the host's widgets (about 1 MB). plugins.tsx, on every page,
// loads it beside the page and not in it: nothing a plugin adds is in the server's HTML, so no page has to wait for it.
import { rightPanelLayouts } from "./right-panel-layout";
import { openRegisteredSidePanel } from "./right-panel-restoration";
import { openRegisteredPageWindow } from "./registered-page-windows";
import { PluginFrontendManager, type PluginHost } from "@/components/plugin-manager";
import { createPluginUiStore, PluginUiHost } from "@/components/plugin-ui-host";

/** A deferred last-release makes React StrictMode's setup/cleanup/setup one
 * activation lifetime, while a genuine provider teardown still disposes. */
export function createPluginWindowOwner(host: PluginHost) {
	const uiStore = createPluginUiStore();
	const manager = new PluginFrontendManager({ ...host, createUi: host.createUi ?? uiStore.createUi,
		openRegisteredSidePanel: host.openRegisteredSidePanel ?? openRegisteredSidePanel,
		openRegisteredPageWindow: host.openRegisteredPageWindow ?? ((source, target) => openRegisteredPageWindow(uiStore, source, target)),
		prunePageWindowIntents: host.prunePageWindowIntents ?? (keep => {
			if (typeof document !== "undefined") rightPanelLayouts(document).prunePageWindows(keep);
		}),
		pruneSidePanelIntents: host.pruneSidePanelIntents ?? (keep => {
			if (typeof document !== "undefined") rightPanelLayouts(document).prunePlugins(keep);
		}),
	});
	let leases = 0;
	let generation = 0;
	let disposed = false;
	return {
		manager, uiStore, Host: PluginUiHost,
		get disposed() { return disposed; },
		acquire() {
			leases++; generation++; manager.start();
			let released = false;
			return () => {
				if (released) return;
				released = true; leases--;
				const last = ++generation;
				queueMicrotask(() => {
					if (leases === 0 && generation === last) { disposed = true; manager.dispose(); }
				});
			};
		},
	};
}
