# Development

For product setup, see [Getting started](getting-started.md). For runtime flows, see [Architecture](architecture.md). These guides follow [the repository source](README.md#about-these-docs).

## Setup

CI and release builds use **Node 26**. Use the lockfile and a compatible native build environment:

```sh
npm ci
npm run plugins:setup  # generate local SDKs and install locked source-plugin dependencies
npm run dev            # normally http://localhost:3000
npm run desktop:dev    # Next dev + Electron on localhost:3000
```

`plugins:setup` prepares each source package under `plugins/`: it generates its ignored `.sdk/` when needed, then runs `npm ci`. Run it after a fresh checkout and again after public API or plugin lockfile changes. Root typecheck/build includes plugin sources, so CI uses the same preparation. It does not build plugin bundles, install/enable plugins in your learning-data directory, or populate `core-plugins/`.

`npm run plugins:build-core` builds the IDs in `core-plugins.json` and stages complete app-owned packages in generated `core-plugins/<id>/`. `dev` and `build` run it automatically; `desktop:dev`, `desktop:dist` and `dev:fresh` use those entry points. Core code loads directly from this directory; restart the server after source edits/rebuilding (there is no plugin hot reload). Do not use raw `next dev`/`next build` without first staging core packages. Fresh checkouts need `plugins:setup` before these commands.

`desktop:dev` waits for the development server to answer HTTP before opening its Electron window, including core-package staging and first-route compilation. Startup has a 30-second total budget; an unavailable server produces a terminal/log error and unsuccessful exit, while Next's development error pages remain visible normally.

For a community/developer plugin, build in its source directory and follow the [installation guide](plugin-authoring.md#package-and-installation). Generated `core-plugins/`, plugin `dist/`, `.sdk/` and `node_modules/` stay out of Git. UI Showcase and Flashcards are source examples, not shipped core packages. Never install a community package using a reserved core ID.

Core data lives in `<learning data>/core-plugin-data/<id>/`; community code/data remains `<learning data>/plugins/<id>/{dist,data}/`. All newly discovered plugins start disabled. Core code is never copied into the learning-data directory, and switching to this layout does not migrate old development data.

No key is needed to open the UI. Configure connections and the Strong/Cheap/Vision slots before model-driven use; there are no factory model selections. OpenRouter is supported, not mandatory.

```sh
npm run build          # stage core plugins, then Next production/standalone build
npm start              # serve the production build with Next
```

`npm run desktop:dist` is the local **signed macOS** packaging path, not a portable unsigned shortcut. Prerequisites and Windows/Linux instructions are in [Desktop builds and releases](desktop-release.md).

## Run CI locally before pushing

CI (`.github/workflows/ci.yml`) runs typecheck, tests and lint on **Ubuntu 24.04 with Node 26**. The project is developed on Windows, where some tests behave differently (a 12-hour clock, file modes, shell scripts, path separators), so a green `npm test` on Windows does not mean a green CI, and every failed push mails the owner. Run CI itself on a clean copy of your commit first:

```bash
npm run ci:local       # npm ci (only when package-lock.json changed), typecheck, tests, lint: all four always run
```

It tests the commit `HEAD` (commit first; `LH_CI_REF=<sha>` picks another, `LH_CI_WORKTREE=1` tests uncommitted changes, with Windows line endings). On Linux and macOS it runs directly; on Windows it runs inside WSL. The first run installs dependencies (a few minutes); later runs reuse them in `~/.cache/lh-ci`. Per-step logs are in `~/.cache/lh-ci/logs/` inside the distro.

**One-time WSL setup on Windows** (what the project's CI runner has, as far as the tests can tell):

1. Enable WSL2 (`wsl --install --no-distribution`, then restart if asked) and import the official Ubuntu 24.04 image, checking its checksum against `https://releases.ubuntu.com/noble/SHA256SUMS`: `wsl --import Ubuntu-24.04 <folder> ubuntu-24.04.5-wsl-amd64.wsl --version 2`.
2. Inside it, as root: `apt-get install -y git curl xz-utils ca-certificates rsync python3 make g++ unzip`, then Node 26 from nodejs.org (`https://nodejs.org/dist/index.json` lists the latest v26; extract the linux-x64 tarball into `/usr/local` with `--strip-components=1`, after checking it against that release's `SHASUMS256.txt`).
3. `npm run ci:local` finds the distro by name; set `LH_CI_WSL` to use another one.

**Optional pre-push hook:** `git config core.hooksPath .githooks` makes a push to `main` run this first and refuse when CI would fail (`git push --no-verify` skips it once; `git config --unset core.hooksPath` turns it off). It is off by default because it adds about five minutes to each push to `main`.

### Other devices on your network

`npm run dev`, `npm start`, and `desktop:dev` listen on `localhost` only. Browser-only mode has **no login**: anyone who can reach the port can read every chat and setting, change saved keys, and start agent turns. To open it from another device on a network you trust, pass a later host flag:

```sh
npm run dev -- -H 0.0.0.0     # then browse to http://<this machine's IP>:3000
```

The API accepts `localhost` and IP addresses as the host name. To use any other name (`mymac.local`, a reverse-proxy domain), list it in `LH_ALLOWED_HOSTS`. Browser writes must come from the same origin as the page.

## Configuration

Nonsecret settings are deltas in `<data root>/settings.json`; absent values resolve through `src/core/settings.ts` and `settings-resolution.ts`. Models and role overrides are settings, not environment variables. [Prompt overrides](../src/agent/prompts/README.md) live under `<data root>/prompts/` and require explicit enable switches.

| Variable | Purpose |
| --- | --- |
| `LH_DATA_DIR` | Mutable chats/jobs/graph/settings/prompts; default repo `data/`. |
| `LH_AUTH_FILE` | Keys/custom-endpoint binding; default repo-root `auth.json`, outside `data/`. |
| Provider API-key variables | Optional, selected-provider dependent; UI names are in `src/core/auth-keys.ts`. |
| `TAVILY_API_KEY`, `BRAVE_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`, `OLLAMA_API_KEY`, `DEEPSEEK_SEARCH_API_KEY` | Optional search adapters. Without a Settings pin, the first keyed engine wins: Tavily → Brave → Exa → Firecrawl → Ollama → DeepSeek Search. DeepSeek Search sends queries to the standalone DeepSeek API and bills the configured account. It never reads the model credential `DEEPSEEK_API_KEY`. A pinned engine requires its own key; no silent fallback. Ollama search is hosted at ollama.com, not a local model server. Page fetching is independent; research can fetch known URLs without a search key. |
| `DEEPGRAM_API_KEY` | Optional dictation token minting. |
| `CHROME_PATH` | Chrome/Chromium executable fallback for demo verification; Electron's browser helper is primary. No extra Chromium is downloaded. |
| `LH_ALLOWED_HOSTS` | Browser-only mode: extra host names the API accepts besides `localhost` and IP addresses. Comma-separated, case-insensitive, port ignored, no wildcards. |

Ordinary Next development can read `.env.local`. Real environment keys take precedence over saved keys. Saved auth is restrictive-permission plaintext, not an encrypted vault. Packaged Electron sets separate data/auth locations under `userData`; it does not use the repo development profile.

Ordinary key inventory reads treat an unreadable or malformed `auth.json` as having no saved keys. Saving or deleting a key refuses such a file without changing it or the live reflected keys; repair the file and retry. Only a missing file can initialize empty. Updates to valid JSON objects preserve unrelated entries, including unknown values and the custom endpoint credential binding.

Provider-specific setup and limitations: [Claude Code](claude-code.md), [custom endpoints](custom-providers.md), [context/cost accounting](compaction-accounting.md).

### Subscription connections in web/dev

`npm run dev` and `npm start` support ChatGPT, GitHub Copilot, and Grok sign-in. `desktop:dev` uses those same dev-server connections; packaged desktop has a separate main-process credential owner/private transport. Subscription routes do not fall back to API-key billing.

Web/dev writes `chatgpt-credentials.json`, `github-copilot-credentials.json`, and `xai-credentials.json` **beside `LH_AUTH_FILE`**, in the repo by default—not under `data/` or a global Pi profile. Git/build exclusions cover these files and their write temporaries. Refresh serialization is process-local: use one server per credential directory.

ChatGPT's callback listener is `127.0.0.1` on the **server's machine**; complete sign-in in a browser there. Copilot/Grok use device codes. Allow the initiating browser's sign-in tab if blocked; Electron dev opens provider pages in the system browser. Connected browsers share server credentials, background-use consent, keys, and learning data.

This is **trusted local/shared development**, not multi-user hosting. The API's host-name and same-origin checks block DNS rebinding and cross-site writes from other websites, but they are not user authentication; nor are the short-lived, origin-bound, one-use browser-opening actions. Do not expose the server to untrusted users/public Internet without an independent access gate. Per-user isolation, remote ChatGPT callback routing, and credential import are not implemented.

## Safe local work

Use a disposable data root and a separate empty `{}` auth file:

```sh
LH_DATA_DIR=/absolute/path/to/scratch/data \
LH_AUTH_FILE=/absolute/path/to/scratch/auth.json \
npm run dev -- --port 3001
```

These variables isolate app records/saved keys, **not every external effect**. Ambient keys still win; subscription files follow the auth directory; Claude Code can use its native profile. File tools have broad read access under the server's user, subject to the [path guard](architecture.md#file-access-and-external-services). A scratch data root is not a filesystem or credential sandbox. Use synthetic fixtures/fake providers for automated reproduction and avoid personal files or ambient credentials.

Do not commit `.env.local`, credentials, or learning records. Do not copy a personal profile into a fixture. Avoid separate writers against live profiles; store initialization and maintenance scripts can mutate data or invoke model stages. Inspect scripts before using them. See [storage and compatibility](architecture.md#storage-and-notifications) before changing formats.

Read the relevant installed Next guide under `node_modules/next/dist/docs/` before framework-facing changes. The import restrictions live in `eslint.config.mjs`; they do not enforce every architectural convention. [Architecture's code map](architecture.md#code-boundaries) and [prompt composition](../src/agent/prompts/README.md) identify the main entry points. For plugins, start with the [authoring/capability map](plugin-authoring.md), [host source map and verification](plugin-architecture.md), [`examples/plugins/`](../examples/plugins/) templates and [`plugins/`](../plugins/) feature sources.

## Checking a change on a phone

Run the PC's code in the Android app, with a throwaway data root (see above), instead of building the server bundle:

1. `LH_DATA_DIR=<empty dir> npm run dev`, then `adb reverse tcp:3000 tcp:3000`. If the app's own server is already listening on the phone's port 3000 the reverse fails ("Address already in use") and the WebView silently shows the phone's server: `adb shell am force-stop dev.learnharness.android` first, then reverse.
2. Start the debug APK in dev mode: `adb shell am start -n dev.learnharness.android/.MainActivity --ez lh.dev true`. It sticks until you start it with `--ez lh.dev false`; in dev mode the app never provisions its own server.
3. `next dev` blocks client chunks requested from `127.0.0.1` unless `allowedDevOrigins` allows it (it does, in `next.config.ts`); without that the page renders and never hydrates. The first compile of a route over the phone takes about ten seconds, so give a page time before judging it.
4. `/dev-sketch` mounts the sketch view with the throwaway ink key `dev-sketch` (a 404 in a production build), to seed ink and try the erasers without a lesson.
5. Debug builds enable WebView debugging: find the socket with `adb shell cat /proc/net/unix` (`webview_devtools_remote_<pid>`), `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`, then use the DevTools protocol on `http://127.0.0.1:9222/json`.
6. `adb shell input swipe` and `input motionevent DOWN|MOVE|UP` inject finger touches through the native ink layer. Start at least ~100 px (device px) in from the screen's side edge: closer is Android's Back gesture and leaves the page.

**On a device with real data, use the test copy.** `gh workflow run android-apk.yml --ref <branch> -f test=true` builds "LearnHarness Test" (`dev.learnharness.android.test`): its own app ID and storage, opening in dev mode on port 3100 (`adb reverse tcp:3100 tcp:3100`). It is only an artifact of that run, never attached to the `android-latest` release. Install it beside the real app, and `adb uninstall dev.learnharness.android.test` when done.

The dev server and the installed app share the origin `http://127.0.0.1:3000`, so a device with real data keeps its settings and unsent ink in the same `localStorage`: never clear it there; remove only keys you created. `next dev` rewrites a heading in `AGENTS.md` when it starts: `git checkout AGENTS.md` before committing.

## Inspecting the UI without a model

`npm run dev:fake` runs the dev server with a scripted fake model ([`src/agent/fake-model/`](../src/agent/fake-model/index.ts)), so any session state can be reached with no provider key and no tokens. It is meant for people and for AI agents checking UI changes.

- **What it does.** `scripts/dev-fake.mjs` wipes and re-seeds a scratch data root (`<os tmpdir>/learnharness-dev-fake`) on every launch: `settings.json` with all three model slots on "Fake (dev)" (`openrouter:fake-dev`), two fixture sessions (wide content, a failed turn), a 12-skill course with practice history, an open long problem, a finished lesson and a finished placement, and a 60-skill course in 8 units for the map. It sets `LH_FAKE_MODEL=1`, a dummy `OPENROUTER_API_KEY` (only to pass the "configured" gate; nothing sends it) and `LH_SYNC=0`, then starts `next dev -H 127.0.0.1` on port 3000.
- **The gate.** `LH_FAKE_MODEL=1` and `NODE_ENV !== "production"`. While on, every model call in the server (teacher, graders, researcher, compaction, side chats) is the fake model; nothing reaches a provider.
- **Keywords.** A session's message picks the scenario by its first word:

  | Keyword | Result |
  |---|---|
  | `/long` | Thinking, then a wide code block, wide table, display math, long inline code and a long URL |
  | `/slow` | Text at ~3 tokens/s: press Stop (a "Stopped" line) or queue a message |
  | `/error` | A failed turn with a long error message (banner + Retry) |
  | `/tools` | A `list_sessions` call, then a reply |
  | `/question` | `ask_user_question` (the question dock) |
  | `/quiz` | A multiple-choice quiz card |
  | `/problem` | A practice problem with the YOUR THINKING dock (Practice sessions only: start one at `/chat/new?mode=practice`) |
  | `/parts` | A practice problem in three parts (Practice sessions): a check finishes its part unless it contains `wrong` |
  | `/plan` | `plan_init` (the plan graph) |
  | `/research` | A background research job and its brief |
  | `/finish` | The end of a course session: at once in practice, review and placement; in a lesson through a final problem |
  | anything else | A short reply listing the keywords |

- **Phases are handled for you.** New teaching sessions start in PROBING, where `quiz` and `plan_init` don't exist. A keyword whose tool is missing first calls `probe_done`; its handoff turn replays the keyword, makes a plan if the card needs a plan node, then shows the card. A tool the session never offers (`/problem` in a teaching session) is named in a reply together with the tools available.
- **Grading.** An answer containing the word `wrong` is graded incorrect (quiz reactions, practice `conclude`, placement grades); anything else is correct. A tool that returns an error gets an error reaction, never a grade.

Pitfalls when driving it from a script or an agent:

- Open `http://127.0.0.1:<port>`, not `localhost`: `allowedDevOrigins` allows only `127.0.0.1` (see step 3 above).
- Start the server from the repo's real path. A working directory whose case differs from the folder on disk (`documents` vs `Documents` on Windows) sends `next dev` into an endless full-reload loop; the launcher resolves the real path itself.
- In Git Bash, `adb shell input text /quiz` arrives as a Windows path (`C:/Program Files/Git/quiz`). Set `MSYS_NO_PATHCONV=1`. Spaces go as `%s`.
- In the composer, Enter adds a newline on a touch keyboard: tap the send button.
- The fake model only sees the request, so a session doesn't remember scenarios: every keyword starts from what the session's record shows.

On the phone, combine it with the dev-mode steps above: `npm run dev:fake`, force-stop the app, `adb reverse tcp:3000 tcp:3000`, start with `--ez lh.dev true`, and back with `--ez lh.dev false` when done. Tests: `tests/fake-model.test.ts` (keyword dispatch, the phase chain, grading, and every scripted tool argument against the live schema).

## Measuring the tutor

`scripts/tutor-baseline.ts` plays a scripted learner (right, wrong, "don't know", right-but-confused, ...) through one real lesson and reports how often each gate refused, the tutor's reply length after a miss and after a confused answer, visible characters against thinking and output tokens, picture-before-first-question, duplicate picture jobs and seconds per turn. Run it before and after a prompt or gate change:

```bash
LH_DATA_DIR=<temp dir with a settings.json copy and {"claudeCode":{"enabled":true}}> npx next dev -p 3111
npx tsx scripts/tutor-baseline.ts --base http://127.0.0.1:3111 --topic "the epsilon-delta definition of a limit" --out before.json
```

It spends real model turns (about 14 questions per run). `next dev` rewrites `AGENTS.md`; restore it from a copy afterwards.

`--language nb` plays a Norwegian learner (the lines live in `scripts/baseline-lang.ts`; `en` is the original English text) against a lesson taught in Norwegian. Besides the metrics above, every report counts praise/filler in the tutor's prose (`fillerHits`, `fillerByTerm`, `fillerPer1kChars`; the word lists are in `baseline-lang.ts`) and, for nb, estimates how much of that prose reads as English (`englishLeak`: a function-word heuristic over sentences of five or more words, with code and math ignored, so treat it as an estimate and read the `samples`). Reports record `language` and `thinking`. Compare two reports without a server:

```bash
npx tsx scripts/tutor-baseline.ts --compare before.json after.json
```

The table's delta column is after − before. Compare like with like (nb before and after a change): Norwegian prose runs longer in characters than English, so en against nb is a sanity check, not a measurement.

## Debugging

- `LH_PROVIDER_EVENTS=1` saves raw provider events under the selected data root. They may contain private lesson/provider content.
- `LH_BACKGROUND_CAPTURE=auditor` (or comma-separated roles, or `all`) captures background requests/results. Roles are `researcher`, `demoBuilder`, `extractor`, `auditor`, `visualMaker`, and `pdfReader`; foreground teaching/probing is excluded.

For example:

```sh
LH_BACKGROUND_CAPTURE=auditor npm run desktop:dev
```

The flag must reach the **Next server**; restart an existing server to change it. Captures are off by default and written to `<data root>/debug/background-captures/<role>-<run ID>.json`. Each file retains the last request and response/error/tool results, with prior conversation in that request and compact per-turn timings—not every request body.

`request.format: provider` means adapter-exposed outgoing payload after app transport restrictions; `context` means model-facing conversation, not HTTP wire (for example, CLI). Captures do not enable thinking or recover reasoning a provider did not return. Request options/auth headers are not recorded, recognized nested credential/header fields are redacted, and POSIX files are owner-only. They still contain private source/graph content, have **no automatic expiry**, and require review before sharing and manual deletion when no longer needed. Capture/serialization errors do not fail workers.

For frontend failures, inspect the actual UI, requests, console, and state. A static render alone does not establish that an interaction works.

### Reload loop

If a page in `next dev` reloads over and over ("✓ Compiled" repeating in the log with nobody editing), run
`node scripts/check-dev-reload.mjs --running` first. It asks the server whether it is ordering the reloads.

The cause found on 2026-12-22 is a Next bug ([vercel/next.js#100267](https://github.com/vercel/next.js/issues/100267)):
with Turbopack's dev cache on disk, a restarted server can order a reload on every load. A changed baked-in value sets it
off, and this app bakes in the commit, so any commit followed by a restart could do it. `next.config.ts` keeps that cache
off, `tests/next-config.test.ts` pins it, and `node scripts/check-dev-reload.mjs` (no server running) repeats the sequence
that triggers it: run that before turning the cache on again or after updating Next. The other known cause is a working
directory whose letter case differs from the folder on disk (see "Inspecting the UI without a model").

## Checks

```sh
npm test               # node:test via tsx; injected engines, fixtures, fake transports
npm run typecheck      # tsc --noEmit
npm run lint           # ESLint, including import restrictions
npm run build          # Next production build
```

The suite requires no paid models or real sign-in. Some tests use temporary files, native processes, or local fake endpoints: deterministic does not mean every test is pure or cannot bind a loopback port. Inspect focused-suite setup before running beside a live app.

[Golden fixtures](../tests/fixtures/golden-data/README.md) exercise saved records through production paths. Keep compatibility expectations with intentional format changes; do not hand-edit fixture content to make tests pass. [Standalone skill-reader tests](../tests/skills/README.md) run separately with Python and no app runtime.

Additional runtime gates have prerequisites:

| Check | Prerequisite / purpose |
| --- | --- |
| `node scripts/smoke-provider-runtime.mjs` | Fresh build; traced provider payload/runtime paths with fixtures. Also used during packaging. |
| `node scripts/smoke-web-subscriptions.mjs` | Build, no dev server running; isolated synthetic connection checks, external traffic blocked. Briefly changes/restores a source mtime to exercise reload. |
| `node scripts/build-plugin-types.mjs` | Builds the portable type-only plugin SDK under `dist/plugin-sdk`. |
| `node scripts/build-server.mjs` then `node scripts/smoke-server.mjs --isolated --browser` | Fresh build; assemble/verify a source-free standalone copy, installed plugin backends and browser UI. Add `--electron` for Electron's bundled Node; browser checks require local Chrome/Chromium. |
| `node --test scripts/smoke-selection-boundaries.mjs` | Local Chrome/Chromium (`CHROME_PATH` if not the default macOS path); checks the selection projection with real DOM ranges, without a dev server. |
| `node scripts/smoke-right-panel.mjs` | POSIX, local Chrome/Chromium (`CHROME_PATH` if not the default macOS path), installed unchanged-lockfile dependencies and regenerated SDKs; run `npm run plugins:build-core` and `npm --prefix plugins/ui-showcase run build` first. Starts its own loopback dev server with synthetic home/data/auth and browser profile, tests right-panel layout, tab/portal focus and navigation with no model or microphone calls, and cleans up owned processes/scratch on exit. Renderer chord checks are not proof of browser-chrome or Electron physical shortcut delivery. |
| `node scripts/smoke-desktop-ui-preferences.mjs` | Installed unchanged-lockfile Electron and a graphical session (including Windows/Linux). Starts the real development shell with a fresh scratch profile, a minimal loopback page using the real panel state, and two different renderer origins. Verifies that a cold first open, hide and close survive immediate normal quit and relaunch without waiting for a preference acknowledgment, while an unrelated saved view stays unchanged. No learning data, external requests or packaged update checks; removes the scratch profile on exit. |
| `node --test scripts/smoke-session-scroll.mjs` | POSIX, local Chrome/Chromium (`CHROME_PATH` if needed), installed dependencies, no other dev server in the checkout. Starts its own scratch dev app and a keyless loopback fixture to check transcript scroll stability and layout, plus plan marginalia resizing without horizontal overflow. Set `LH_SCROLL_SMOKE_PORTS=FIRST-LAST` to use a loopback port range other than `3140-3149`. Set `LH_TRANSCRIPT_SURFACE_SHOTS` to an existing scratch directory to save the transcript's real-font Dark and Ivory screenshots, or `LH_NARROW_COMPOSER_SHOTS` to capture the composer stages in Dark. Set `LH_SCROLL_SMOKE_CASE=narrow-composer` to run only the composer check. It sweeps dock widths pixel by pixel and covers panel combinations and desktop CSS viewport floors; recording uses a synthetic audio source, not a microphone or speech-to-text provider. |
| Other `scripts/smoke-*.mjs` | Standalone/native renderers, image workers, demo helper, compression, file paths, opening. Read each script and the [release guide](desktop-release.md) before running. |

Run checks proportionate to the change. Offline gates prove exercised contracts, not live entitlements or model-authored lesson quality.
