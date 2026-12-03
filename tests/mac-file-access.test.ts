import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { explainBlockedRead } from "../src/agent/tools/fs-shared.ts";
import { fileAccessNotice } from "../components/file-access-check.ts";

const require = createRequire(import.meta.url);
const { deniedProtectedFolders } = require("../electron/file-access.cjs") as {
	deniedProtectedFolders: (paths: unknown, deps: { platform: string; home: string; fsp: unknown }) => Promise<string[]>;
};

// An AirDropped iPad screenshot in ~/Downloads could not be read on a Mac (2026-12-03).
const home = "/Users/learner";
const eperm = () => Object.assign(new Error("operation not permitted"), { code: "EPERM" });

describe("macOS folder permission for attached files", () => {
	it("names the guarded folders macOS still denies, and only those", async () => {
		const touched: string[] = [];
		const fsp = {
			stat: async (p: string) => { touched.push(p); if (p.includes("/Downloads/")) throw eperm(); return { isDirectory: () => false }; },
			open: async () => ({ close: async () => {} }),
			readdir: async () => [],
		};
		const denied = await deniedProtectedFolders(
			[home + "/Downloads/IMG_0042.PNG", home + "/Desktop/notes.pdf", home + "/elsewhere/a.png", "relative.png", 42],
			{ platform: "darwin", home, fsp },
		);
		assert.deepEqual(denied, ["Downloads"]);
		assert.ok(!touched.includes(home + "/elsewhere/a.png"), "paths outside the guarded folders are not touched");
	});

	it("does nothing off macOS, and a missing file is not a denial", async () => {
		const fsp = { stat: async () => { throw Object.assign(new Error("nope"), { code: "ENOENT" }); } };
		assert.deepEqual(await deniedProtectedFolders([home + "/Downloads/x.png"], { platform: "win32", home, fsp }), []);
		assert.deepEqual(await deniedProtectedFolders([home + "/Downloads/x.png"], { platform: "darwin", home, fsp }), []);
	});

	it("tells the tutor what to say instead of a bare read failure", () => {
		const out = explainBlockedRead(eperm(), home + "/Downloads/IMG_0042.PNG", "darwin", home);
		assert.match(out!.message, /Files and Folders/);
		assert.match(out!.message, /Downloads/);
		assert.equal(explainBlockedRead(eperm(), home + "/Pictures/a.png", "darwin", home), null);
		assert.equal(explainBlockedRead(eperm(), home + "/Downloads/a.png", "linux", home), null);
	});

	it("words the attach notice for one or several folders", () => {
		assert.equal(fileAccessNotice([]), null);
		assert.match(fileAccessNotice(["Downloads"])!, /your Downloads folder/);
		assert.match(fileAccessNotice(["Downloads", "Desktop"])!, /your Downloads and Desktop folders/);
	});
});
