/**
 * macOS folder permission at attach time (fork, 2026-12-03). An attached file in Downloads, Desktop or Documents is
 * unreadable to the app until macOS allows it, and the tutor only said it could not read the file. The desktop shell
 * touches the attached paths so macOS shows its permission prompt (electron/file-access.cjs); a folder that stays
 * denied gets a notice that says where to allow it. Off macOS, and in the browser, this does nothing.
 */

/** The notice for folders macOS still denies, or null when everything is readable. */
export function fileAccessNotice(denied: readonly string[]): string | null {
	if (denied.length === 0) return null;
	const names = denied.length === 1 ? `your ${denied[0]} folder` : `your ${denied.slice(0, -1).join(", ")} and ${denied.at(-1)} folders`;
	return `macOS is blocking LearnHarness from ${names}, so your tutor can't open the file. Allow it in System Settings → Privacy & Security → Files and Folders, or move the file somewhere else.`;
}

/** Ask the desktop shell to check (and, on first use, request) access to attached paths. */
export async function checkAttachedFileAccess(paths: readonly string[]): Promise<string | null> {
	const check = typeof window === "undefined" ? undefined : window.lh?.checkFileAccess;
	if (!check || paths.length === 0) return null;
	try {
		return fileAccessNotice(await check([...paths]));
	} catch {
		return null;
	}
}

export function openFileAccessSettings(): void {
	void window.lh?.openFileAccessSettings?.();
}
