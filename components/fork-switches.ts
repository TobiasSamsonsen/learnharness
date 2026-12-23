/**
 * Upstream UI the fork keeps in the code but does not show (owner, 2026-11-12).
 *
 * `upstreamSelectionTools`: upstream v0.6.0's selection toolbar on tutor text (Cite and the side question), the "?" side
 * conversation button after each teaching segment, the side companion (panel and floating), its Mod+J shortcut and the
 * "Side questions" model row in Settings. Off: marking text shows the fork's own "Ask about this" pill everywhere, as
 * before that merge (components/ask-selection.tsx). Upstream's files are untouched, so its merges stay easy and its
 * tests keep running; side threads and citation chips already saved in a chat stay in the record.
 *
 * A holder, not a bare constant, so a test can turn it on for one case (the fork-extensions.ts pattern).
 */
export const upstreamSelectionTools = { current: false };

/**
 * `sessionFolders` (owner, 2026-11-25): upstream v0.7.0's session folders (the sidebar folder tree, drag into folders, Add
 * folder, folder delete) and the graph's folder filter. Off: the sidebar stays the fork's flat list (Courses, Today, the
 * Finished group, swipe rows) and the graph shows no folder filter. The sidebar itself is the fork's file; the folder code
 * (components/sidebar-folders.tsx, graph-folder-filter.tsx, core/session-folders.ts) stays in the tree.
 *
 * Also off: upstream's desktop startup announcements (electron/main.cjs `STARTUP_MESSAGES`; a fetch from learnharness.ai at launch).
 */
export const sessionFolders = { current: false };

/**
 * `imagesOnPage` (owner, 2026-12-23): the pictures of an answer laid out on the typing page itself, under the lines (the
 * fork's own, kept because it may be useful later: `PageAttachments`). Off: pictures are attachments in a tray outside the
 * page, whether typing or drawing (`AttachmentTray`), both in components/workspace/page-attachments.tsx.
 */
export const imagesOnPage = { current: false };

/** A keyboard action that is not offered while its feature is off: not claimed, not listed, not rebindable. */
export function isHiddenKeyAction(id: string): boolean {
	return id === "toggle-question-thread" && !upstreamSelectionTools.current;
}
