/**
 * Setting up GitHub sync and guarding it afterwards (src/server/sync/setup.ts,
 * guard.ts, service.ts, src/core/sync-setup.ts; owner, 2026-12-26).
 *
 * The case behind it: an old copy of a course, stamped newer because it had
 * been opened, won over the real one. Pinned: nothing syncs before the
 * learner has chosen; comparing changes nothing; the more complete version is
 * recommended whatever its date; a combine follows the choices, never deletes
 * from the repo, keeps every replaced version, and does nothing when a side
 * has changed or a push fails; what is left out stays out; a round holds back
 * a course that would shrink, a deleted course and a large batch of deleted
 * sessions while the rest syncs; an answer settles both sides; a backup comes
 * back and syncs.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { courseLoss, moreComplete, openChoices, reviewSetup, type SetupChoice } from "../src/core/index.ts";
import type { RemoteRepo } from "../src/server/sync/github.ts";
import { scanLocal } from "../src/server/sync/local.ts";
import { createSyncService } from "../src/server/sync/service.ts";
import { FakeRemote } from "./sync-fake-remote.ts";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sync-setup-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const j = (v: unknown) => JSON.stringify(v, null, "\t");
const chat = (id: string, over: Record<string, unknown> = {}) => j({ id, title: id, createdAt: "1", updatedAt: "2026-01-01T00:00:00Z", messages: [{ id: "m1" }], version: 1, ...over });
const course = (id: string, skills: number, over: Record<string, unknown> = {}) =>
	j({
		id,
		title: id,
		createdAt: "1",
		updatedAt: "2026-01-01T00:00:00Z",
		status: "active",
		skills: Array.from({ length: skills }, (_, i) => `s${i}`),
		learningPath: { pinned: [], tracks: Array.from({ length: Math.floor(skills / 5) }, (_, i) => ({ id: `t${i}` })), updatedAt: "1" },
		skillWeights: Object.fromEntries(Array.from({ length: skills }, (_, i) => [`s${i}`, 1])),
		version: 1,
		...over,
	});

let n = 0;
let t = Date.parse("2026-03-01T00:00:00Z");
function device(remote: FakeRemote, busy: Set<string> = new Set()) {
	const dataDir = path.join(TMP, `d${n++}`, "data");
	fs.mkdirSync(dataDir, { recursive: true });
	const service = createSyncService({
		dataDir,
		syncDir: path.join(dataDir, "sync"),
		readConfig: () => ({ repo: "me/sync", token: "tok" }),
		makeRemote: () => remote as unknown as RemoteRepo,
		now: () => new Date((t += 1000)),
		isBusy: (rel) => busy.has(rel),
	});
	const self = {
		dataDir,
		service,
		w(rel: string, content: string) {
			const f = path.join(dataDir, rel);
			fs.mkdirSync(path.dirname(f), { recursive: true });
			fs.writeFileSync(f, content);
		},
		r(rel: string): string | null {
			try {
				return fs.readFileSync(path.join(dataDir, rel), "utf8");
			} catch {
				return null;
			}
		},
		rm: (rel: string) => fs.rmSync(path.join(dataDir, rel), { recursive: true }),
		skills: (id: string) => (JSON.parse(self.r(`courses/${id}.json`) ?? "{}") as { skills?: string[] }).skills?.length ?? null,
		async compare() {
			const { comparison, error } = await service.compare();
			assert.equal(error, null);
			assert.ok(comparison);
			return comparison;
		},
		async combine(choices: Record<string, SetupChoice> = {}) {
			const c = await self.compare();
			const all = Object.fromEntries(openChoices(c, choices).map((i) => [i.key, i.state === "device" ? "send" : "repo"] as const));
			return service.setUp("combine", { ...all, ...choices }, c.fingerprint);
		},
	};
	return self;
}
const repoSkills = (remote: FakeRemote, id: string) => (JSON.parse(remote.text(`courses/${id}.json`) ?? "{}") as { skills?: string[] }).skills?.length ?? null;

/** A repo another device filled: the real course, two sessions, settings and a graph. */
async function filled() {
	const remote = new FakeRemote();
	const other = device(remote);
	other.w("courses/matte.json", course("matte", 53));
	other.w("chats/shared.json", chat("shared", { course: { courseId: "matte" } }));
	other.w("chats/repo_only.json", chat("repo_only"));
	other.w("settings.json", j({ version: 1, models: { strong: "from-repo" } }));
	other.w("graph/nodes.jsonl", `${JSON.stringify({ id: "a", at: "1" })}\n`);
	assert.equal((await other.combine()).error, null);
	return { remote, other };
}

/** The laptop: an old, smaller course that was opened today, and a session of its own. */
function laptop(remote: FakeRemote, busy?: Set<string>) {
	const d = device(remote, busy);
	d.w("courses/matte.json", course("matte", 44, { updatedAt: "2026-12-25T22:00:00Z" }));
	d.w("chats/shared.json", chat("shared", { course: { courseId: "matte" } }));
	d.w("chats/mine.json", chat("mine", { title: "LU-faktorisering" }));
	d.w("sketches/mine/sk1/strokes.json", "[]");
	d.w("settings.json", j({ version: 1, models: { strong: "from-laptop" }, appearance: { theme: "dark" } }));
	d.w("graph/nodes.jsonl", `${JSON.stringify({ id: "b", at: "1" })}\n`);
	return d;
}

describe("before the setup is finished", () => {
	it("syncs nothing, by itself or on demand, however long a repo and token have been saved", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		const before = { pushes: remote.pushes, local: scanLocal(d.dataDir) };
		for (let i = 0; i < 3; i++) {
			d.service.tick();
			await d.service.whenIdle();
			t += 10 * 60_000;
		}
		const st = await d.service.syncNow();
		assert.equal(st.setupNeeded, true);
		assert.equal(st.lastRunAt, null);
		assert.equal(remote.pushes, before.pushes);
		assert.deepEqual(scanLocal(d.dataDir), before.local);
	});

	it("compares without changing anything, and says what each side has", async () => {
		const { remote } = await filled();
		remote.deleted["chats/mine.json"] = "2026-02-01T00:00:00Z";
		const d = laptop(remote);
		const before = { pushes: remote.pushes, local: scanLocal(d.dataDir) };
		const c = await d.compare();
		const of = (key: string) => c.items.find((i) => i.key === key);
		assert.equal(of("matte")?.state, "differs");
		assert.equal(of("matte")?.device?.skills, 44);
		assert.equal(of("matte")?.repo?.skills, 53);
		assert.equal(of("matte")?.repo?.lastSession, "2026-01-01T00:00:00Z");
		assert.equal(of("matte")?.recommended, "repo", "the more complete one, although the other is newer");
		assert.equal(of("shared")?.state, "same");
		assert.equal(of("repo_only")?.state, "repo");
		assert.equal(of("mine")?.state, "device");
		assert.equal(of("mine")?.deletedAt, "2026-02-01T00:00:00Z");
		assert.equal(c.settings, "differs");
		assert.equal(remote.pushes, before.pushes);
		assert.deepEqual(scanLocal(d.dataDir), before.local);
		assert.equal(d.service.status().setupNeeded, true);
	});

	it("refuses a public repo while comparing", async () => {
		const { remote } = await filled();
		remote.isPrivate = false;
		const { comparison, error } = await laptop(remote).service.compare();
		assert.equal(comparison, null);
		assert.equal(error?.code, "public-repo");
	});
});

describe("combining", () => {
	it("follows the choices, keeps both replaced versions, and is in step afterwards", async () => {
		const { remote, other } = await filled();
		const d = laptop(remote);
		const r = await d.combine({ matte: "repo", mine: "send" });
		assert.equal(r.error, null);
		assert.equal(d.skills("matte"), 53);
		assert.equal(repoSkills(remote, "matte"), 53);
		assert.ok(d.r("chats/repo_only.json"));
		assert.ok(remote.text("chats/mine.json"));
		assert.ok(remote.text("sketches/mine/sk1/strokes.json"), "what belongs to a session goes with it");
		const settings = JSON.parse(d.r("settings.json") ?? "{}") as { models: { strong: string }; appearance: { theme: string } };
		assert.equal(settings.models.strong, "from-repo");
		assert.equal(settings.appearance.theme, "dark", "this device's own settings stay");
		for (const side of [d.r("graph/nodes.jsonl"), remote.text("graph/nodes.jsonl")]) assert.match(side ?? "", /"a"[\s\S]*"b"|"b"[\s\S]*"a"/);
		assert.deepEqual(d.service.backups().map((b) => [b.key, b.facts.skills]), [["matte", 44]]);
		const next = await d.service.syncNow();
		assert.equal(next.setupNeeded, false);
		assert.equal(next.last?.idle, true);
		await other.service.syncNow();
		assert.equal(other.skills("matte"), 53);
		assert.ok(other.r("chats/mine.json"));
	});

	it("sends this device's version only when that is chosen, and keeps the repo's in the backups", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		await d.combine({ matte: "device" });
		assert.equal(repoSkills(remote, "matte"), 44);
		assert.deepEqual(d.service.backups().map((b) => [b.key, b.facts.skills]), [["matte", 53]]);
	});

	it("runs nothing while a choice is missing", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		const before = { pushes: remote.pushes, local: scanLocal(d.dataDir) };
		const c = await d.compare();
		assert.deepEqual(openChoices(c, {}).map((i) => i.key).sort(), ["matte", "mine"]);
		const r = await d.service.setUp("combine", { matte: "repo" }, c.fingerprint);
		assert.match(r.error?.message ?? "", /LU-faktorisering/);
		assert.equal(remote.pushes, before.pushes);
		assert.deepEqual(scanLocal(d.dataDir), before.local);
	});

	it("does nothing when either side changed after the comparison", async () => {
		for (const change of ["device", "repo"] as const) {
			for (const mode of ["repo", "combine"] as const) {
				const { remote, other } = await filled();
				const d = laptop(remote);
				const c = await d.compare();
				if (change === "device") d.w("chats/new.json", chat("new"));
				else {
					other.w("chats/new.json", chat("new"));
					await other.service.syncNow();
				}
				const before = { pushes: remote.pushes, local: scanLocal(d.dataDir) };
				const r = await d.service.setUp(mode, { matte: "repo", mine: "send" }, c.fingerprint);
				assert.equal(r.changed, true, `${change} ${mode}`);
				assert.equal(remote.pushes, before.pushes);
				assert.deepEqual(scanLocal(d.dataDir), before.local);
				assert.equal(r.status.setupNeeded, true);
			}
		}
	});

	it("leaves this device untouched when the push fails", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		const before = scanLocal(d.dataDir);
		remote.failPushes = 1;
		const r = await d.combine();
		assert.equal(r.changed, true);
		assert.deepEqual(scanLocal(d.dataDir), before);
		assert.deepEqual(d.service.backups(), []);
		assert.equal(d.service.status().setupNeeded, true);
	});

	it("leaves out what the learner leaves out, for good, until they send it", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		await d.combine({ mine: "leave" });
		assert.deepEqual(d.service.status().leftOut.map((i) => i.title), ["LU-faktorisering"]);
		d.w("chats/mine.json", chat("mine", { title: "LU-faktorisering", updatedAt: "2026-04-01T00:00:00Z" }));
		await d.service.syncNow();
		assert.equal(remote.text("chats/mine.json"), null);
		assert.equal(remote.text("sketches/mine/sk1/strokes.json"), null);
		assert.ok(d.r("chats/mine.json"));
		const st = await d.service.sendLeftOut("mine");
		assert.deepEqual(st.leftOut, []);
		assert.ok(remote.text("chats/mine.json"));
		assert.ok(remote.text("sketches/mine/sk1/strokes.json"));
	});

	it("starts an empty repo with what is on this device", async () => {
		const remote = new FakeRemote();
		const d = laptop(remote);
		assert.equal((await d.compare()).emptyRepo, true);
		assert.equal((await d.combine()).error, null);
		assert.equal(repoSkills(remote, "matte"), 44);
		assert.ok(d.r("chats/mine.json"));
	});

	it("uses the repo's data without sending anything, and keeps what it removes", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		const pushes = remote.pushes;
		const c = await d.compare();
		const r = await d.service.setUp("repo", {}, c.fingerprint);
		assert.equal(r.error, null);
		assert.equal(remote.pushes, pushes);
		assert.equal(d.r("chats/mine.json"), null);
		assert.equal(d.skills("matte"), 53);
		assert.deepEqual(d.service.backups().map((b) => b.key).sort(), ["matte", "mine"]);
		assert.equal((await d.service.syncNow()).last?.idle, true);
	});

	it("does not rewrite a session that is in use", async () => {
		const { remote } = await filled();
		const d = laptop(remote, new Set(["chats/shared.json"]));
		d.w("chats/shared.json", chat("shared", { messages: [] }));
		const r = await d.combine({ shared: "repo" });
		assert.deepEqual(r.status.skipped.map((s) => s.path), ["chats/shared.json"]);
		assert.equal(d.r("chats/shared.json"), chat("shared", { messages: [] }));
	});
});

/** Two devices in step. */
async function pair() {
	const { remote, other } = await filled();
	const d = device(remote);
	for (let i = 0; i < 7; i++) other.w(`chats/c${i}.json`, chat(`c${i}`));
	other.w("sketches/c0/sk1/strokes.json", "[]");
	await other.service.syncNow();
	const c = await d.compare();
	await d.service.setUp("repo", {}, c.fingerprint);
	return { remote, other, d };
}

describe("later rounds", () => {
	it("hold back a course that would shrink in the repo, and sync the rest", async () => {
		const { remote, d } = await pair();
		d.w("courses/matte.json", course("matte", 44, { updatedAt: "2026-12-25T22:00:00Z" }));
		d.w("chats/new.json", chat("new"));
		const st = await d.service.syncNow();
		assert.equal(repoSkills(remote, "matte"), 53);
		assert.ok(remote.text("chats/new.json"));
		assert.equal(st.held.length, 1);
		assert.match(st.held[0]?.reason ?? "", /9 skills, 2 units and 9 exam weights from it in the repo/);
		assert.equal(st.held[0]?.recommended, "repo");
		const again = await d.service.syncNow();
		assert.equal(again.held[0]?.at, st.held[0]?.at, "still the same question");
		assert.equal(repoSkills(remote, "matte"), 53);
	});

	it("hold back a course that would shrink here, whichever way it comes", async () => {
		const { remote, d } = await pair();
		remote.put("courses/matte.json", course("matte", 44));
		remote.n++;
		assert.equal((await d.service.syncNow()).held.length, 1);
		assert.equal(d.skills("matte"), 53);
		d.w("courses/matte.json", course("matte", 53, { note: "changed here too", updatedAt: "2025-01-01T00:00:00Z" }));
		assert.equal((await d.service.syncNow()).held.length, 1);
		assert.equal(d.skills("matte"), 53);
	});

	it("let a course grow, and let an ordinary edit through, without asking", async () => {
		const { remote, d } = await pair();
		d.w("courses/matte.json", course("matte", 60));
		assert.deepEqual((await d.service.syncNow()).held, []);
		assert.equal(repoSkills(remote, "matte"), 60);
	});

	it("ask before deleting a course, and either answer settles both sides", async () => {
		for (const side of ["device", "repo"] as const) {
			const { remote, d } = await pair();
			d.w("lecture-notes/matte/n1/note.json", "{}");
			await d.service.syncNow();
			d.rm("courses/matte.json");
			d.rm("lecture-notes/matte");
			const st = await d.service.syncNow();
			assert.equal(st.held[0]?.device, null);
			assert.ok(remote.text("lecture-notes/matte/n1/note.json"), "what belongs to it waits too");
			const r = await d.service.answer("matte", side, st.held[0]?.stamp ?? "");
			assert.equal(r.error, null);
			assert.deepEqual(r.status.held, []);
			assert.equal(repoSkills(remote, "matte"), side === "repo" ? 53 : null);
			assert.equal(d.skills("matte"), side === "repo" ? 53 : null);
			assert.equal(remote.text("lecture-notes/matte/n1/note.json") !== null, side === "repo");
			assert.equal((await d.service.syncNow()).last?.idle, true);
			if (side === "device") assert.deepEqual(d.service.backups().map((b) => b.key), ["matte"], "the deleted version is kept");
		}
	});

	it("ask before deleting many sessions, and keep asking for the ones not answered", async () => {
		const { remote, other, d } = await pair();
		for (let i = 0; i < 7; i++) other.rm(`chats/c${i}.json`);
		other.rm("sketches/c0");
		const there = await other.service.syncNow();
		assert.equal(there.held.length, 7, "the device that deleted them is asked first");
		for (let i = 0; i < 7; i++) assert.ok(remote.text(`chats/c${i}.json`));
		for (const h of there.held) assert.equal((await other.service.answer(h.key, "device", h.stamp)).error, null);
		assert.equal(remote.text("chats/c0.json"), null);

		const here = await d.service.syncNow();
		assert.equal(here.held.length, 7);
		assert.ok(d.r("sketches/c0/sk1/strokes.json"));
		for (const h of here.held.slice(0, 4)) await d.service.answer(h.key, "repo", h.stamp);
		const left = await d.service.syncNow();
		assert.equal(left.held.length, 3, "three is below the limit, but they were already waiting");
		assert.equal(d.r("chats/c0.json"), null);
		assert.equal(d.r("sketches/c0/sk1/strokes.json"), null);
		assert.ok(d.r("chats/c6.json"));
		const kept = left.held.find((h) => h.key === "c6");
		await d.service.answer("c6", "device", kept?.stamp ?? "");
		assert.ok(remote.text("chats/c6.json"), "keeping it puts it back in the repo");
	});

	it("delete a few sessions without asking", async () => {
		const { remote, d } = await pair();
		for (let i = 0; i < 5; i++) d.rm(`chats/c${i}.json`);
		assert.deepEqual((await d.service.syncNow()).held, []);
		assert.equal(remote.text("chats/c4.json"), null);
	});

	it("refuse an answer about versions that are no longer the ones shown, and show the new ones", async () => {
		const { remote, d } = await pair();
		d.w("courses/matte.json", course("matte", 44));
		const shown = (await d.service.syncNow()).held[0];
		d.w("courses/matte.json", course("matte", 40));
		const r = await d.service.answer("matte", "device", shown?.stamp ?? "");
		assert.equal(r.changed, true);
		assert.equal(repoSkills(remote, "matte"), 53);
		assert.equal(r.status.held[0]?.device?.skills, 40);
	});
});

describe("disconnecting", () => {
	it("deletes nothing, and makes the next connection start with the setup", async () => {
		const { remote, d } = await pair();
		const before = { pushes: remote.pushes, local: scanLocal(d.dataDir) };
		assert.equal((await d.service.disconnect()).setupNeeded, true);
		d.w("chats/new.json", chat("new"));
		await d.service.syncNow();
		assert.equal(remote.pushes, before.pushes);
		d.rm("chats/new.json");
		assert.deepEqual(scanLocal(d.dataDir), before.local);
	});
});

describe("backups", () => {
	it("bring a session back with its sketches, and send it to the repo", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		await d.service.setUp("repo", {}, (await d.compare()).fingerprint);
		const b = d.service.backups().find((x) => x.key === "mine");
		assert.equal(b?.facts.title, "LU-faktorisering");
		assert.equal(b?.present, false);
		const r = await d.service.restore(b?.id ?? "");
		assert.equal(r.error, null);
		assert.ok(d.r("chats/mine.json"));
		assert.ok(d.r("sketches/mine/sk1/strokes.json"));
		assert.ok(remote.text("chats/mine.json"));
		assert.ok(remote.text("sketches/mine/sk1/strokes.json"));
	});

	it("bring back a smaller course without a second question, keeping the one it replaces", async () => {
		const { remote } = await filled();
		const d = laptop(remote);
		await d.combine({ matte: "repo" });
		const old = d.service.backups()[0];
		assert.equal(old?.present, true);
		const r = await d.service.restore(old?.id ?? "");
		assert.deepEqual(r.status.held, []);
		assert.equal(d.skills("matte"), 44);
		assert.equal(repoSkills(remote, "matte"), 44);
		assert.deepEqual(d.service.backups().map((b) => b.facts.skills).sort(), [44, 53]);
	});

	it("refuse a made-up id and a session in use", async () => {
		const { remote } = await filled();
		const busy = new Set<string>();
		const d = laptop(remote, busy);
		await d.service.setUp("repo", {}, (await d.compare()).fingerprint);
		for (const id of ["../../settings.json", "replaced-x/chats/mine.json", ""]) assert.ok((await d.service.restore(id)).error);
		busy.add("chats/mine.json");
		assert.match((await d.service.restore(d.service.backups().find((b) => b.key === "mine")?.id ?? "")).error ?? "", /in use/);
		assert.equal(d.r("chats/mine.json"), null);
	});
});

describe("what travels", () => {
	it("includes the study plan and old exams made on this device", () => {
		const d = device(new FakeRemote());
		for (const rel of ["study-plan.json", "exam-setup.json", "papers/c1/p1.json", "paper-attempts/c1/a1.json"]) d.w(rel, "{}");
		d.w("calendars/x.json", "{}");
		assert.deepEqual(Object.keys(scanLocal(d.dataDir)).sort(), ["exam-setup.json", "paper-attempts/c1/a1.json", "papers/c1/p1.json", "study-plan.json"]);
	});
});

describe("the words", () => {
	it("recommends completeness only, and nothing when each side has something", () => {
		const f = (skills: number, units: number) => ({ title: "x", updatedAt: null, skills, units, weights: 0 });
		assert.equal(moreComplete("course", f(44, 6), f(53, 9)), "repo");
		assert.equal(moreComplete("course", f(44, 9), f(53, 6)), null);
		assert.equal(moreComplete("course", f(44, 9), f(44, 9)), null);
		assert.equal(moreComplete("chat", { title: "x", updatedAt: null, messages: 9 }, { title: "x", updatedAt: null, messages: 2 }), "device");
	});

	it("counts a swapped skill as lost, and an unreadable new version as losing everything", () => {
		assert.equal(courseLoss(j({ skills: ["a", "b"] }), j({ skills: ["a", "c"] })), "1 skill");
		assert.equal(courseLoss(j({ skills: ["a", "b"] }), "{"), "2 skills");
		assert.equal(courseLoss(j({ skills: ["a"] }), j({ skills: ["a", "b"] })), null);
	});

	it("reviews exactly what was chosen", async () => {
		const { remote } = await filled();
		const c = await laptop(remote).compare();
		const combine = reviewSetup(c, "combine", { matte: "repo", mine: "send" });
		assert.ok(combine.device.includes("matte: the repo's version is used. This device's version goes to Backups."));
		assert.ok(combine.repo.includes("LU-faktorisering is sent to the repo."));
		assert.ok(combine.repo.includes("Nothing is deleted from the repo."));
		assert.equal(combine.button, "Combine and send 1 session to the repo");
		assert.equal(reviewSetup(c, "combine", { matte: "device", mine: "send" }).button, "Combine and send 1 course and 1 session to the repo");
		assert.equal(reviewSetup(c, "combine", { matte: "repo", mine: "leave" }).button, "Combine and start syncing");
		const repo = reviewSetup(c, "repo", {});
		assert.deepEqual(repo.repo, ["Nothing in the repo is changed."]);
		assert.ok(repo.device.some((s) => s.startsWith("LU-faktorisering: removed from this device")));
		assert.equal(repo.button, "Use the repo's data on this device");
	});
});
