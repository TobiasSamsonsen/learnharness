# GitHub sync

Keeps one learner's data in step across devices through a **private GitHub
repo** the learner creates. Fork addition, 2026-11-02. Owner decisions are
marked (owner).

## Using it

1. Create an empty **private** repo on GitHub.
2. Create a fine-grained token limited to that repo, with **Contents: read
   and write**.
3. Settings → Sync → **Set up sync** opens the Sync page (`/sync`), which goes
   through it step by step: see "Setting up a device".

The token is stored in `auth.json` as `LH_GITHUB_SYNC_TOKEN` and never read
back. Removing it on the Sync page turns sync off, deletes nothing, and forgets
the last sync, so connecting again starts with the setup. A **public** repo is
refused: chats are stored readable, not encrypted (owner).

## Setting up a device

Owner, 2026-12-26. Before this, saving a repo and a token started a round
within seconds, and "newest wins" let an old copy of a course replace the real
one, because opening a course stamps it as changed. So:

- **Nothing syncs before the setup has run** for this repo on this device: no
  automatic round, no manual one (`setupNeeded` in the status: a repo and a
  token, but no `manifest.json` for that repo). A device that has synced with
  the repo before is not affected.
- **Connect** checks the token and that the repo is private. **Compare** reads
  both sides and changes nothing. **Choose** asks how to start, then one question at a time. **Confirm** shows
  in numbers what moves, with the exact sentences under Details. Only its button acts.
- **Use the repo's data here** makes this device's synced data exactly the
  repo's and sends nothing (below).
- **Combine both** asks about every difference. Two versions of a course or
  session are shown side by side and one is taken whole; they are never mixed.
  The more complete one is marked "Recommended" (skills, units and exam weights,
  or messages; never the date) and nothing is preselected. An item only on this
  device is sent or left out; if the repo once held it, the page says when it
  was deleted there. Left-out items are never looked at by a round, on either
  side, until "Send to repo". Settings come from the repo, the graph and the
  other files two devices can both add to go through the merge rules, any other
  differing file follows its course or session, else the repo. **Nothing is ever
  deleted from the repo.**
- A choice counts only for the versions compared (`fingerprint`: the repo's tip
  and every file here). If either side has changed, nothing is done and the page
  compares again.
- Combining writes the repo first: if the push fails, this device is untouched.
- An item is a course or session with everything under its id (sketches, sources,
  lecture notes, papers).

## Held back until you answer

Owner, 2026-12-26 (`src/server/sync/guard.ts`). A round leaves these alone on
both sides, and syncs the rest:

- a course that would lose skills, units or exam weights, here or in the repo;
- the deletion of a course;
- the deletion of more than 5 sessions at once (`MAX_SILENT_DELETES`).

A notice leads to the Sync page, where the two versions are shown. Either answer
settles both sides, and an answer about versions that have changed since does
nothing. A held deletion stays held until it is answered, also when the others
of its batch were settled. The device that deleted a course is asked too, and so
is each other device. Only devices with this version of the app have the guard.

What was left out, held and approved is in `data/sync/choices.json`, per device.

## Backups

The Sync page lists the courses and sessions kept under `data/sync/replaced-*`
and `data/sync/conflicts`, newest first. **Restore** puts one back with what
belongs to it, backs up the version it replaces, and syncs it. Other replaced
files (settings, graph) are kept there too but are not listed.

## When it runs

`instrumentation.ts` starts one loop per server process (Electron and the
Android guest run the same standalone server). `LH_SYNC=0` switches the loop
off; it never starts under test. The manual button always works.

Only after the setup (above).

- on start: a full round (pull, then push);
- every 5 minutes: a round;
- 30 seconds after the synced files stop changing: a round (a cheap
  path+size+mtime fingerprint, `quickFingerprint`, is polled every 10 s);
- a bad token, a missing repo or a public repo stops the automatic rounds
  until the configuration changes; a rate limit pauses them until GitHub says
  it lifts.

## What travels

Repo paths mirror the data dir. Scope is `syncScope` in `src/core/sync-plan.ts`.

| Travels | Notes |
|---|---|
| `chats/*.json` | |
| `courses/*.json` | held back while `status` is `drafting` |
| `graph/{nodes,chains,skills,coverage}.jsonl`, `positions.json`, `render-settings.json`, `format.json` | not `sources.json`, `source-organization.json`, `sessions.jsonl`: their ids hash a device-local file path (owner) |
| `sketches/<chat>/<sk>/strokes.json` and `N.svg` | a drawn page's `N.png` is a render of its SVG and does not travel; a photo sketch's does (owner). A synced sketch's PNG is re-rendered on first use (`ensureSketchPngs`) |
| `settings.json`, portable part only | `models`, `agent`, `graph`, `compaction`, `learner` (the note and the applied claims, merged key by key; update every device before first use, since a build without `learner` pushes a file that erases it), `general.language/lessonMinutes/pace/difficulty` (`pace`: from before lesson lengths, still read). Custom provider, Claude Code, dictation, appearance, notices and unknown keys stay on the device (owner) |
| `prompts/**/*.md` | |
| `exam-setup.json` | how old exams are taken and graded |
| `study-plan.json` | when the learner studies. Not `calendars/`: an address there opens a private calendar, so it stays on its device |
| `papers/<course>/*.json`, `paper-attempts/<course>/*.json` | old exams and the attempts at them ([student-tools.md](student-tools.md) 1). An attempt worked on from two devices keeps each task's newest answer, and a graded copy wins |
| `cards/<course>/<skill>.json`, `card-reviews/<course>/<month>.json` | a course's cards and every answer to them ([cards.md](cards.md)). Answers from two devices are all kept; cards are too, except those removed on either |
| `lecture-notes/<course>/<note>/note.json`, `seg-<id>.json`, `notes.md`, `text.json`, `digest.json`, `tr-<id>.json` | a lecture note's title, ink segments, its text (`notes.md` is made from `text.json`), its index lines, and the readings from before 2026-12-30 (owner, 2026-11-19 and 2026-12-30); `thumb.png` is derived and `lecture-notes/pending.json` is device-local, neither travels. A segment edited on two devices at once keeps one and saves the other as a conflict copy; deleting a note on one device deletes it on the other like a material |
| `materials/<chat>/index.json` (minus items still `reading`), `materials/<chat>/<id>/content.md` | original source files do not travel by default; the other device shows "original on another device" (owner) |
| `materials/<chat or course>/<id>/source.<ext>` | only with **Sync source files** on (Settings → Sync; `settings.json` `sync.sources`, per device, off by default; owner, 2026-11-18). The originals (PDFs, notes, images) then travel like any file: the first round uploads them all, and a device with the switch off neither sends nor receives nor deletes them. Scope: `syncScope(rel, { sources })` / `ownedByApp` in `core/sync-plan.ts`, threaded through `SyncDeps.scope` |

Never: `models/`, `jobs/`, `auth.json`, credentials, `debug/`, `sync/`.

## How a round works

`src/server/sync/engine.ts`, over `src/core/sync-plan.ts` and
`src/core/sync-merge.ts`.

1. **Read** (async): the repo tip and tree, this device's files as git blob
   SHAs (`scanLocal`), the manifest from the last completed round
   (`data/sync/manifest.json`: the base), and the blobs the plan needs.
2. **Plan**: a three-way compare of base / local / remote SHAs per file. No
   clocks. Both changed means a merge; a delete against an edit is a
   `conflict-delete`.
3. **Apply** (one synchronous section, no `await`): each touched file is
   re-read and must still match step 1, else it is skipped for this round.
   The stores write with synchronous fs in the same thread, so nothing can
   interleave. A chat mid-turn or mid-compaction (`isRepoPathBusy`) is also
   skipped. Writes are tmp + rename.
4. **Push**: one commit through the Git Data API (text inline in the tree,
   binary through the blob endpoint). The branch moving mid-push restarts the
   round; it is never forced.
5. **Remember**: the manifest records every file's SHA and the tip.

An empty repo gets a `.learnharness-sync` marker commit first (the Git Data
API refuses an empty repository).

## Merge rules (`mergeFile`)

Newest wins and **the loser is kept**: saved under
`data/sync/conflicts/<time>/<path with / as __>` (owner). A delete against an
edit keeps the edit (owner).

- **Chats**: messages are append-only, so one copy is normally a prefix of the
  other: take the longer. Continued on both devices: keep the newer whole.
  The one edit of an earlier message is "Grade again" (docs/courses.md §2), which
  writes grades into a practice `conclude` result that had none: where both
  copies hold the same message, the graded result is kept, whichever side it is
  on. A device on a build from before 2026-11-13 does not know this rule and can
  drop the grades; the problem then shows "Not graded" again.
  `turns`, `extractions`, `clarifyThreads` union by id; `title`, `settings`,
  `tree` take whichever side changed since the base.
- **Courses**: `title`, `language`, `note`, `lessonMinutes`, `pace`, `examDate`, `folder` per field; `skillWeights/weightsSummary/weightsAt/pastExams/weightsError`
  as one unit (a weighing pass sets them together); `status/skills/draft/error`
  as one unit (an approval sets all four); `drafts` union.
- **Graph ledgers**: line-level three-way against the base. A base line
  survives only if both sides keep it; an id one side deleted stays deleted;
  lines are grouped by id, oldest `createdAt` first. `coverage` keeps the
  later row per chat; `positions` the newer file; `format` the higher version.
- **Settings / render settings**: key by key, one level into nested objects.
- **Materials**: by id; further-along status wins (ready > error > reading).
- **Anything else**: the preferred side, the other kept. "Preferred" is the
  side whose file time is not older than the repo tip's commit time.

With no base (a first sync, or its blob is gone) every rule falls back to a
union: nothing is discarded, but a deletion made before the first sync can
come back.

## Using the repo's data on a device

"Use the repo's data here" in the setup, also reached later through "Compare
and set up again" (owner request, 2026-11-03; its own link until 2026-12-26).
Files only here are removed, differing files replaced, repo-only files added.
Use it to start a device from an existing repo, or to throw away a device's
divergent state.

- Nothing on the device is touched until every needed file has been fetched,
  and the change is then applied in one synchronous step, so a network failure
  leaves the device as it was.
- Everything replaced or removed is first copied to
  `data/sync/replaced-<time>/` (owner decision), reported in the status. It is
  not synced; delete it when no longer needed.
- Not touched: settings that stay on the device (custom provider, Claude Code,
  dictation, appearance), the token, original source files (unless Sync source
  files is on: then a source file the repo lacks is removed here like any other,
  after the backup), `models/`. The shared part of settings is replaced.
- Refused: a repo holding no synced data (it would only delete everything), a
  public repo, and a round already running.
- Skipped, and said so: a chat in use, a course still drafting, a file written
  while it fetched. A material still being read on this device stays.
- Afterwards the repo's state is this device's sync base, so the next normal
  round is idle and the removed files are not pushed back.

## Limits and known gaps

- Text and web materials have no original on the other device either unless
  Sync source files is on (their source file is the text).
- Sync source files has no size cap: GitHub blocks a blob over 100 MiB and the
  upload limit for a material is 100 MB. A large library makes the first round
  slow and the repo large; history never shrinks.
- Sketch SVGs are large (about 0.4 MB each); they dominate repo growth.
  GitHub recommends repos under 1 GB; history never shrinks.
- Two devices extracting the same chat independently mint different node ids
  and the graph keeps both.
- Listing needs one recursive tree request; a repo too large for it fails with
  a clear message.
- Verified live (2026-11-03) against a real private repo with two simulated
  devices: the empty-repo bootstrap, a 658-file first push (chained trees),
  byte-exact binary files, pull, device-only settings left alone, a chat
  continued on both devices (newer kept, loser saved, devices converge),
  delete propagation, delete-vs-edit, an idle round making no commit, and the
  refusal of a public repo. The production standalone build starts the loop at
  boot. On a Galaxy Tab S10+ the engine and service ran inside the app's proot
  guest (Node 26.12.1, linux/arm64) against an in-memory repo; everything passed,
  as did an anonymous TLS read of api.github.com. On a Pixel 7 Pro (test device,
  2026-11-03) a locally assembled linux-arm64 standalone server was run in the
  guest on scratch data: with a repo in settings.json and a token in the
  environment, the boot hook started a round by itself, which pulled 656 files
  from the real test repo, merged settings, and pushed 6 files (3 chats and a
  binary photo page, byte-exact in the repo) as one commit. A fake token ended
  the same round with the "token refused" error. The guest's `resolv.conf` is
  written by the app at server start, so a stale one (a different network)
  breaks every outbound call until the app restarts the server.

## Files

`src/core/sync-plan.ts` (scope, three-way), `src/core/sync-merge.ts` (merge
rules, portable settings/materials), `src/core/sync-status.ts` (status shape
for the UI), `src/core/sync-setup.ts` (items, completeness, the review's sentences),
`src/server/sync/{github,local,engine,guard,choices,setup,service}.ts`,
`src/server/sync-service.ts` (wiring), `app/api/sync/**` (status, run, setup,
answer, left-out, backups), `components/sync/**` (the page, the notice),
`components/settings/sync-{section,client}.ts*`, `instrumentation.ts`.
