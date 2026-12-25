/**
 * Runs once when the server starts (Next's instrumentation hook; the Electron
 * app and the Android guest start the same standalone server, so it runs
 * there too).
 *
 * - The GitHub sync loop (fork addition, 2026-11-02): pull now, then every few
 *   minutes, and push shortly after the data stops changing. Nothing happens
 *   until a repo and a token are set in Settings. It starts FIRST: plugin
 *   initialization may take a while, and sync must not wait for it.
 * - The model catalog restores its saved snapshot (upstream, v0.7.0).
 * - Lecture notes written on this device and not read to text yet are read in the background (src/server/lecture-note-reading.ts).
 * - The compiled form of the server's files is written to disk for the next start, where the shell gave a folder for it
 *   (NODE_COMPILE_CACHE, electron/main.cjs): once the first pages have loaded, and again later for the rest.
 * - The vocabulary of each course's sessions is read ahead, so that opening a course does not wait for it
 *   (src/server/course-vocabulary.ts).
 * - Plugins use the documented per-server initialization hook. A plugin failure
 *   must not prevent access to existing learning data or teaching/practice.
 */
export async function register(): Promise<void> {
	if (process.env.NEXT_RUNTIME !== "nodejs") return;
	// Node's 250 ms per-address default abandons slow IPv4 connects on DNS64 networks with no IPv6 route (upstream).
	(await import("node:net")).setDefaultAutoSelectFamilyAttemptTimeout(2000);
	if (process.env.NODE_COMPILE_CACHE) {
		const { flushCompileCache } = await import("node:module");
		for (const seconds of [10, 60, 600]) setTimeout(() => flushCompileCache(), seconds * 1000).unref();
	}
	const { startSyncLoop } = await import("./src/server/sync-service.ts");
	startSyncLoop();
	const { initializeModelCatalog } = await import("./src/server/remote-model-catalog.ts");
	initializeModelCatalog();
	// Lecture notes the learner left unread (the app was killed mid-lecture, or no vision model was set): read them now, in the background.
	try {
		const { catchUpLectureNotes } = await import("./src/server/lecture-note-reading.ts");
		catchUpLectureNotes();
	} catch (error) {
		console.error("[lecture-notes] Catch-up failed:", error);
	}
	// after the first page, which it must not hold up
	setTimeout(() => {
		void import("./src/server/course-vocabulary.ts")
			.then(({ keepCourseVocabularyWarm }) => keepCourseVocabularyWarm())
			.catch((error: unknown) => console.error("[coverage] Reading ahead could not start:", error));
	}, 1_500).unref();
	const { initializePlugins } = await import("./src/server/plugins.ts");
	try { await initializePlugins(); }
	catch (error) { console.error("[plugins] Initialization failed; plugin management will report the error:", error); }
}
