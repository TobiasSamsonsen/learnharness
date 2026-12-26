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
	const [fs, path, { PATHS }] = await Promise.all([
		import("node:fs"),
		import("node:path"),
		import("./config.ts"),
	]);
	// Sync starts first (never waiting for plugins) without blocking the first HTTP response.
	if (process.env.NODE_ENV !== "test" && process.env.LH_SYNC !== "0") {
		setImmediate(() => {
			void import("./src/server/sync-service.ts")
				.then(({ startSyncLoop }) => startSyncLoop())
				.catch((error: unknown) => console.error("[sync] Background loop could not start:", error));
		}).unref();
	}
	// Restore saved pi.dev catalog overlay only when a snapshot file exists; avoids loading pi-ai's ~40 provider modules on cold boot.
	if (fs.existsSync(path.join(/* turbopackIgnore: true */ PATHS.data, "model-catalog.json"))) {
		const { initializeModelCatalog } = await import("./src/server/remote-model-catalog.ts");
		await initializeModelCatalog();
	}
	// Lecture notes the learner left unread (the app was killed mid-lecture, or no vision model was set): read them now, in the background.
	if (fs.existsSync(path.join(/* turbopackIgnore: true */ PATHS.lectureNotes, "pending.json"))) {
		try {
			const { pendingNotes } = await import("./src/store/lecture-notes.ts");
			if (pendingNotes().length > 0) {
				setImmediate(() => {
					void import("./src/server/lecture-note-reading.ts")
						.then(({ catchUpLectureNotes }) => catchUpLectureNotes())
						.catch((error: unknown) => console.error("[lecture-notes] Catch-up failed:", error));
				}).unref();
			}
		} catch (error) {
			console.error("[lecture-notes] Catch-up failed:", error);
		}
	}
	// after the first page, which it must not hold up
	setTimeout(() => {
		void import("./src/server/course-vocabulary.ts")
			.then(({ keepCourseVocabularyWarm }) => keepCourseVocabularyWarm())
			.catch((error: unknown) => console.error("[coverage] Reading ahead could not start:", error));
	}, 1_500).unref();
	// Start plugin discovery/activation in the background so GET /api/health and GET / never block on it;
	// every plugin consumer (getPluginHost, getPluginAgentContributions, getPluginQuestionTypeResolver) awaits runtime().ready.
	setImmediate(() => {
		void import("./src/server/plugins.ts")
			.then(({ initializePlugins }) => initializePlugins())
			.catch((error: unknown) => console.error("[plugins] Initialization failed; plugin management will report the error:", error));
	}).unref();
}
