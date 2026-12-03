"use strict";
const fs = require("node:fs");
const os = require("node:os");
// macOS only, so POSIX paths on every host (tests run on Windows too)
const path = require("node:path").posix;
const { trustedSender } = require("./chatgpt-ipc.cjs");

/*
 * macOS folder permission for attached files (fork, 2026-12-03). A friend's iPad screenshot, AirDropped into
 * ~/Downloads and attached, could not be read: macOS guards Downloads, Desktop and Documents per app (TCC), and the
 * reads happen in the server child, which gets no prompt of its own. Reading from the main process, the GUI app,
 * makes macOS show its "LearnHarness would like to access files in your Downloads folder" prompt (the Info.plist
 * strings in electron-builder.yml word it); once allowed, the child's reads work too. The answer names only the
 * protected folders that stay denied, never file contents or whether a path exists.
 */

const PROTECTED_FOLDERS = ["Downloads", "Desktop", "Documents"];
const MAX_PATHS = 50;

function protectedFolderOf(absolute, home) {
	for (const name of PROTECTED_FOLDERS) {
		const root = path.join(home, name);
		if (absolute === root || absolute.startsWith(root + path.sep)) return name;
	}
	return null;
}

/** Touch each attached path under a protected folder so macOS asks; return the folders still denied. */
async function deniedProtectedFolders(paths, { platform = process.platform, home = os.homedir(), fsp = fs.promises } = {}) {
	if (platform !== "darwin" || !Array.isArray(paths)) return [];
	const denied = new Set();
	for (const raw of paths.slice(0, MAX_PATHS)) {
		if (typeof raw !== "string" || !path.isAbsolute(raw)) continue;
		const absolute = path.normalize(raw.replace(/[\\/]+$/, "") || raw);
		const folder = protectedFolderOf(absolute, home);
		if (!folder || denied.has(folder)) continue;
		try {
			const stat = await fsp.stat(absolute);
			if (stat.isDirectory()) await fsp.readdir(absolute);
			else await (await fsp.open(absolute, "r")).close();
		} catch (error) {
			if (error && (error.code === "EPERM" || error.code === "EACCES")) denied.add(folder);
		}
	}
	return [...denied];
}

const PRIVACY_FILES_AND_FOLDERS = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

function registerFileAccessIpc({ ipcMain, BrowserWindow, shell, trustedAppWindows, origin }) {
	const trusted = (event) => trustedAppWindows.has(BrowserWindow.fromWebContents(event.sender)) && trustedSender(event, origin(), BrowserWindow);
	ipcMain.handle("lh:file-access:check", async (event, paths) => {
		if (!trusted(event)) throw new Error("Untrusted desktop request.");
		return deniedProtectedFolders(paths);
	});
	ipcMain.handle("lh:file-access:open-settings", async (event) => {
		if (!trusted(event)) throw new Error("Untrusted desktop request.");
		if (process.platform === "darwin") await shell.openExternal(PRIVACY_FILES_AND_FOLDERS);
	});
}

module.exports = { deniedProtectedFolders, registerFileAccessIpc, PROTECTED_FOLDERS };
