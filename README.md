<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/lh_banner_dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/lh_banner_light.png">
    <img src="docs/assets/lh_banner_light.png" alt="LearnHarness" width="640">
  </picture>
</p>

<p align="center"><strong>An agent harness for learning, built for courses and exams.</strong></p>

<p align="center">
  <a href="#install-this-fork">Install</a> ·
  <a href="#what-this-fork-adds">What this fork adds</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="#upstream">Upstream</a>
</p>

This is a fork of [LearnHarness](https://github.com/amosblomqvist/learnharness) by Amos Blomqvist (AGPL-3.0). It started from upstream's teaching engine and builds a study system around it. It now goes its own way: it no longer follows upstream release by release, but adapts [selected features and fixes](#upstream) from it.

Some features are ported from [YasushikoX/learnharness](https://github.com/YasushikoX/learnharness), a fork of this fork (AGPL-3.0): the whole-document index of PDFs, recall-aware practice hints, the optional confidence slider, the turn-stream keepalive and the course-evidence cache.

Give it a curriculum and an exam date. It drafts a map of the skills, finds where you start, teaches what is missing, schedules spaced practice, and shows how ready you are for the exam. It runs on desktop, on an Android tablet or phone with stylus handwriting, and on your Claude subscription.

![LearnHarness teaching session](docs/assets/teaching-session.png)

## What this fork adds

**Courses and exam preparation** ([docs/courses.md](docs/courses.md))
- A curriculum (PDFs, notes, links) becomes a map of checkable skills with prerequisites. A placement test finds your starting point.
- Learn, practice and review sessions for each skill. Spaced practice (FSRS) gives every skill an understanding from 0 to 10 and brings it back when your memory fades.
- An exam date and exam weights order what to learn. An **exam readiness score** counts what the exams test and the foundations they rest on, and says how many past exams it is based on.
- A **Next up** box with the review due, today's lessons and the next skills, each with its own button. **Choose skills** practices any set you tick, known skills included. Courses go in folders.
- The start screen is the **Schedule**: Today with one large Continue, and This week with what is planned, due and done each day and how each course is doing.

**Teaching and practice**
- The tutor picks the question type (calculations free-form, concept checks multiple choice), offers hints that never give the answer (a Hint button on lesson checks and practice problems, also in the sketch view, where the hint reads what you have written so far), and checks every answer key before you see the question.
- **Lesson length** (25, 45 or 60 minutes, or no limit), **problem difficulty** up to exam level, and a **learner profile** that adapts to your mistakes.
- [Figures](docs/figures.md): plots, block diagrams, circuits and logic diagrams, shown only when the tutor decides they help.

**Writing, speaking and sources**
- **[Connect a tablet](docs/connect-a-tablet.md)** to your computer: type on one, draw on the other, on the same problem, and check both together.
- **Sketch answers** with a stylus: the agent reads your handwriting back to you and you confirm it before it counts. Photos from the camera work as answers and as sources.
- **Paste or attach several images** to one answer, for example screenshots of work written in GoodNotes.
- Lessons in **English or Norwegian**, and **local dictation** on your GPU (Whisper, offline after a download).
- **Source material** (PDFs, notes, images, links) sets a lesson's scope and is searched by the teacher.

**Models**
- Run every agent on your **Claude Pro/Max subscription** through the Claude Code CLI, with a usage pill for your plan.

**Devices**
- An **Android app** for tablets and phones, with an on-device server, stylus ink, a tablet layout and an in-app Claude sign-in ([docs/android/STATUS.md](docs/android/STATUS.md)).
- [GitHub sync](docs/sync.md) across devices, a headless server with an access token, a Windows installer you build from this fork, and a notice when upstream publishes a release, so you can see whether it has something worth adapting.

## How it works

The teaching engine comes from upstream and has been adapted here. LearnHarness uses AI agents to plan and teach lessons from your current understanding to your goal. It builds a detailed picture of what you understand and how you reason. That picture is updated as you learn.

Instead of just giving you an explanation, it uses your answers and thinking to decide what you need next. Teaching builds understanding one reasoning step at a time. Practice makes it usable. A persistent knowledge graph carries it across sessions.

1. **Measure.** Before teaching, the agent finds where your understanding ends on each part the lesson depends on. Your answers, confidence, and thinking show it where to start.
2. **Plan.** It works out a dependency map from that starting point to your goal. You can see the plan, and the lesson adapts when your understanding turns out different.
3. **Teach.** Each step builds on something you already understand. You predict, get an explanation, and check your understanding. Confusions are repaired before anything is built on them. The aim is for the goal to feel obviously true, not merely familiar.
4. **Practice.** Separate sessions pose varied problems that require the right knowledge to come to mind without being named first. Problems and hints adapt to your reasoning.

**Think out loud.** The thinking fields let you explain your reasoning, uncertainties, and reactions in your own words. This is how the agent gets a detailed picture rather than just a record of right and wrong answers. You can type or use dictation.

**Bring your files.** In the desktop app, attach PDFs, photos, or any other file with the paperclip, or drag them in. The file stays where it is: the message carries its path, and the agent reads it from there.

The agent can also research questions in the background, create visual explanations, show your own images in the lesson and mark them up with arrows and labels (including figures it crops straight out of your PDFs, such as lecture slides), and build interactive demonstrations.

## Knowledge that carries forward

What you are taught accumulates as propositions and reasoning chains: individual claims and the premises that lead to them. The graph shows this structure, with links back to the source sessions. You can also import notes.

Future teaching sessions can read the graph instead of starting from scratch. Practice sessions can draw their material from it. It stores the ideas and their connections, not ratings of your ability. The skills of a [course](#courses-a-curriculum-to-learn-in-full) show an understanding score, worked out from your practice records.

![LearnHarness knowledge graph](docs/assets/knowledge-graph.png)

## Install this fork

This fork does not publish desktop builds. Use the Android app, build the Windows installer yourself, or run it from source.

- **Android (tablet or phone):** download `learnharness-android-debug.apk` from the [android-latest release](https://github.com/TobiasSamsonsen/learnharness/releases/tag/android-latest) and install it. It is debug-signed, so Android asks you to allow installs from the app you download it with. On first run the app downloads its Linux environment and server, then offers an in-app Claude sign-in. Device notes and status: [docs/android/STATUS.md](docs/android/STATUS.md).
- **Windows:** build the installer (below).
- **macOS and Linux:** run from source ([development](docs/development.md)).

Choose your models, then start a session with what you want to understand. You can use provider API keys, supported subscription connections in the desktop app, an installed [Claude Code CLI](docs/claude-code.md), or a [custom OpenAI-compatible endpoint](docs/custom-providers.md), including a local model server. Dictation runs locally on your machine with Whisper by default (see below); it also supports cloud services, a custom transcription server, and on-device Parakeet with an explicitly downloaded speech model.

For optional web search, add a key under Settings → Accounts → Search for Tavily, Brave, Exa, Firecrawl, hosted Ollama, or DeepSeek Search. DeepSeek Search sends queries to DeepSeek and uses your account balance. Adding a DeepSeek model key alone does not activate search.

See [Getting started](docs/getting-started.md) for model setup, dictation, files, and notes imports, and [context, caching, and costs](docs/compaction-accounting.md) for advanced cache preferences.

### Windows

Build the installer on the Windows machine (Node 24+ and Git):

```sh
git clone https://github.com/TobiasSamsonsen/learnharness.git
cd learnharness
npm ci
npm run desktop:dist:win
```

Then run `dist\LearnHarness-<version>-x64-setup.exe`. It installs per user (no administrator rights) into `%LOCALAPPDATA%\Programs\LearnHarness`, with Start menu and desktop shortcuts. The installer is unsigned, so Windows SmartScreen shows "Windows protected your PC": choose **More info → Run anyway**. Uninstall from Settings → Apps. Your lessons and settings live in `%APPDATA%\LearnHarness` and survive reinstalls.

In-app updates check this fork's GitHub Releases, so an installed copy never "updates" to upstream's build. Until the fork publishes a release, the update check finds nothing and the app keeps running as is.

### New upstream releases

This fork does not merge every upstream release. It takes the parts that fit and leaves the rest. The version number (`package.json` `version`) is the last upstream release that was merged in full. Every few hours the app checks [upstream's releases](https://github.com/amosblomqvist/learnharness/releases) (anonymously, through GitHub's public API). When one is newer than that number, a notice appears in the bottom-right corner:

- **Release notes** opens upstream's release page: start here, to see what is worth adapting.
- **Update with Claude Code** is for taking the whole release. It opens a terminal running Claude Code in the fork's checkout, the folder the installed app was built from. Claude is asked to merge the release on a new branch, keep the fork's features, run the typecheck, lint, and tests, rebuild the installer, and ask you before pushing or merging. The button appears only when that folder and the `claude` CLI are both on this machine.
- **Copy prompt** copies the same instructions to paste into Claude Code yourself.
- The Android app does not show this card: the phone has no checkout to merge into, and the app updates through its own update prompt.
- **✕** hides the notice until the *next* upstream release. Use it when you skip a release or have adapted only parts of it.

After a full merge, a rebuild and an install, the version matches upstream's and the notice goes away. `LH_UPSTREAM_CHECK=0` turns the check off.

### Use your Claude subscription (Claude Code)

This fork can run every agent on your Claude Pro/Max subscription instead of an API key, by routing model turns through your locally installed [Claude Code](https://claude.com/claude-code) CLI.

1. Install Claude Code and run `claude` once to sign in with your Claude account.
2. Start LearnHarness and switch **Claude Code** on in Settings (an explicit opt-in; nothing runs through the CLI until you do). The Android app switches it on for you after its in-app Claude sign-in succeeds. No key is needed.
3. Choose **Use recommended** in the setup dialog, or later **Settings → Models and agent → Claude subscription preset → Apply**. You can also pick the Claude Code models (Opus, Sonnet, Haiku) yourself. Settings from before the 0.4.0 merge that pin the old model ids are migrated to these aliases, but the opt-in has to be switched on once.

How it works: each conversation keeps one live `claude -p` process with Claude Code's own prompt, built-in tools, settings and MCP servers switched off. The app's tools are declared through a small MCP bridge. When the model calls one, the bridge hands the call to LearnHarness, which runs the real tool and passes the result back, so Claude Code keeps the true conversation and its own prompt caching. New learner messages go in on the open stdin. If the app's history no longer continues what the process has seen (compaction, a changed system prompt, a restart), a fresh process starts from the replayed transcript. Claude Code owns the sign-in. LearnHarness never sees or stores a credential, and `ANTHROPIC_API_KEY` is stripped from the CLI's environment so turns bill the subscription, not a key. With `LH_CLAUDE_IDLE_REUSE=1` (the Android app sets it) the process is kept idle after a plain final answer, and the learner's next message goes straight into it instead of replaying the transcript.

**Usage on a Claude plan.** The preset routes work by how much a stronger model helps:

| Work | Model | Effort |
| --- | --- | --- |
| Probing, teaching, practice | Sonnet 5.5 | medium |
| Planning each lesson (one turn) | Opus 5.5 | medium |
| Research, graph extraction and its audit | Haiku 5.5 | low |
| Interactive demos | Sonnet 5.5 | low |
| Figures, PDF reading, source-material profiles | Sonnet 5.5 | low |

It also extracts the graph in 12k-token batches and compacts the context at 100k tokens. Measured on a Team plan: a 20-step lesson with graph extraction used about 4% of the 5-hour window and under 1% of the week. Each model call read the conversation from cache and wrote only the new part, about 6× less input-side usage than replaying the transcript every call. The **Plan** pill under the composer shows the 5-hour window, with the week in its tooltip, as Claude Code last reported it. The cost meter shows $0 for these models because they aren't billed per token.

Options: the `claude` executable is looked up on `PATH` and in the usual install folders. `LH_CLAUDE_CODE_MAX_SESSIONS=<n>` caps the live `claude` processes kept warm (default 6; a positive integer, anything else is the default). Fewer suits a small device. `LH_CLAUDE_IDLE_MIN=<n>` sets how many minutes an idle process is kept (default 10; 40 with idle reuse on, inside the one-hour prompt cache).

### Lesson language: English or Norwegian

Every lesson has a language, **English** or **Norsk (bokmål)**. The prober, teacher, and practice agents teach in it: messages, questions, options, plan labels, demos, and figures. The knowledge graph's propositions from that lesson are written in it, and dictation transcribes it.

- **Default:** Settings → Learning → *Default lesson language*. New lessons start in it; the language pill on the new-lesson screen sets the same default.
- **Per lesson:** the **EN / NO** pill next to the model picker, under the composer. Switching takes effect from the next turn; the agent continues in the new language even if earlier messages were in the other one.

Lessons created before this feature are treated as English.

### Source material

A lesson can carry source material: **PDFs** (textbooks, slides, past exams), **text or Markdown** (notes, a syllabus, exam rules), **images** (photographed pages, a whiteboard), and **web links**. Add it with the **Sources** pill under the composer, either on the new-lesson screen or at any time during a lesson.

- Each item is copied into the lesson (the data folder's `materials/`) and read once in the background with the vision model. That produces a *profile*: the material's targets, contents with page numbers, definitions, notation and terms, its approach, and its exercises. A new lesson waits for its material before the first question.
- **The material sets the lesson's target and scope.** Teaching uses its definitions, notation and terminology. The teacher may explain things its own way, add perspectives, and change the order, as long as every target in the material is met. It cites the material ("Definition 4.1, p. 1") and says when it goes beyond or differs from it.
- To quote exactly, the teacher looks passages up in the material itself (`material_search`, `material_read`); math-heavy PDF pages can be read visually.
- Material added mid-lesson is announced to the teacher once, so it can adjust the plan. Removing an item takes effect from the next turn.

### Handwriting: sketch answers

On a question or a practice problem, **Open in sketch** gives you a full-screen canvas with the problem floating above it. Write a derivation or draw a diagram with a stylus (or a mouse) and submit. The agent reads it first and shows you what it read ("I read: …", with any symbol it is unsure of); a solved problem is not graded until the reading is clear, and "That's not what I wrote" sends it back to re-read. Native ink on Android keeps the pen responsive on long pages. See [docs/android/plan.md](docs/android/plan.md).

### Lesson length, difficulty and your learner profile

- **Lesson length** is what the tutor plans for: 25, 45 or 60 minutes, or no limit. It becomes a number of questions at the speed you work, and a shorter lesson goes less deep. It is a target, not a cut-off: a lesson always goes on to its final problem. Set a default in Settings, a length per course, or change it for a session.
- **Problem difficulty** sets the size of practice problems, from short single-skill ones up to exam level that combine four to six skills.
- **Learner profile** (Settings → Learning): a note about you that every lesson reads, plus a record of the mistakes you tend to make. **Adapt** updates it from your recent sessions when you ask.

### Sync between devices

Keep one learner's chats, graph and courses in step across devices through a private GitHub repo you create: add the repo and a fine-grained token in Settings → Sync. It pulls and pushes every few minutes; a public repo is refused. See [docs/sync.md](docs/sync.md).

### Connect a tablet to your computer

Pair a tablet over your own Wi-Fi and it follows the computer: type there, draw on the tablet, and the drawing shows on the computer as you make it. See [docs/connect-a-tablet.md](docs/connect-a-tablet.md).

### Courses: a curriculum to learn in full

A **course** turns a curriculum into a map of skills and tracks how much of it you know. Create one with **Courses → New course**, and group courses in folders from a course's menu (swipe, right-click or long-press).

1. **Add the curriculum** (PDFs, notes, a syllabus, links) with the Sources pill on the course page, then **Draft skill map**. The course planner reads it and drafts specific, checkable skills ("Differentiate a composition with the chain rule"), with the prerequisites between them. It reuses skills other courses already have, and links each skill to what your knowledge graph already holds.
2. **Review the draft.** Ask for changes in your own words, or **Approve**: the skills join your knowledge graph, shared with every course that needs them.
3. **Find your starting point.** Right after approval the course offers a quick **placement test**: short multiple-choice questions, about one for every three skills, hardest first. A confident correct answer marks the skill and everything it requires as known, so you start at your weak spots instead of the most basic skill.
4. **Follow the route.** The course page opens on **Next up**: the review due today, today's lessons and the next skills to learn, each with its own button, so you can start without hunting for a skill. Below it, your skills are grouped (due for review, next up, learning, known, locked), each as a bar; tap one for its understanding, recall, due date, what it needs and its exam weight, with **Learn**, **Practice** or **Quick check**. **Choose skills** lets you tick any learned or next-up skill and practice them in one session, known skills included. A lesson ends with **Finish lesson** (top bar), or when the teacher sees you can do it: the skill is then learned, and the skills that build on it unlock.
5. **Skills you already have from another course** are listed under **From another course** with a **Quick check**: one or two problems in this course's terms, explaining only what works differently here. It's optional, and nothing is locked behind it.

The skills you know show in the **knowledge graph** beside the ideas you have learned: each one a gold square (solid when known, faint while still being learned), linked to its prerequisite skills and to the propositions it rests on, grouped by course. When a lesson finishes, whatever it taught goes into the graph, however short the lesson.

**Answer keys are checked before you see a question.** A question with Python code is run, and its real output must match the answer key. Anything that can't be run (math, concepts) is solved independently by a second model that never sees the key; set which model under Settings → Models and agent → **Answer checker** (a different, stronger model catches more). A question that fails goes back to the teacher to fix. The check needs Python 3 on your machine for code questions (`LH_PYTHON` picks a specific interpreter; `LH_ANSWER_CHECK=0` turns the whole check off).

**Known** is measured by spaced practice with an FSRS memory model: every skill has an understanding from 0 to 10 (how long it lasts; 10 is a year) and counts as known from 6, about a month of memory. A lesson ends with one unaided final problem, and the grade it earns is the skill's first rating (learned). In course practice sessions every problem is tagged with the skills it tests, and a separate grader model rates each skill from the whole problem: a clean solve on a later day grows the understanding, a hinted one grows it less (a hint that only pointed at a slip costs nothing, a nudge caps the grade at Good, a hint that carried you forward at Hard), and giving up sets it back. A skill that needs review (recall below 90%) comes back in a Review session. A course can carry an exam date and per-skill exam weights (press **Weigh by exams** once; it reads your past exams), so Next up is ordered by what the exams use and a Today list shows the reviews and lessons for today. The **exam readiness** score weighs each skill by how likely the exams are to use it (a prerequisite counts like the skills built on it) and by how many past exams the weighing found: with few exams the rarely tested skills keep real weight, so 100% needs every skill. A tick on its bar marks where the foundation and the most tested skills end. In the placement test, a correct answer at confidence 70 or more marks the skill and all its prerequisites as known; a less sure correct answer marks it learned; a wrong answer changes nothing, except that a skill you got wrong is never marked known just because it is a prerequisite of one you got right.

### Local dictation

Dictation is transcribed **on your machine** with Whisper (transformers.js + onnxruntime). It's free, works offline after a one-time model download, and audio never leaves the computer. It runs on the **GPU** through WebGPU (on a laptop with two GPUs, the discrete one). Each language has its own model, chosen by benchmark on 99 s of FLEURS speech on an RTX 5060 laptop:

| Language | Model (GPU) | Download | Speed | Word error rate* |
| --- | --- | --- | --- | --- |
| English | `onnx-community/whisper-large-v3-turbo` (fp16) | ~1.6 GB | ~12× real time | large-model English |
| Norwegian | `Hjertelig/nb-whisper-large-ONNX` (q4), the National Library's Norwegian Whisper, large | ~1.3 GB | ~5× real time | 5.7% |

\*Norwegian, measured on FLEURS nb_no. The small model used before was 8.0%.

Dictation is **live**: the recording is cut at natural pauses (after at least 8 s of speech, never past 25 s), and each piece is transcribed while you keep talking, so its text appears in the field a few seconds behind your voice. At stop only the last piece is left: on a 3.6-minute recording the text was complete 1.2 s after stop, against 44 s when the whole recording was transcribed at the end, with fewer word errors too (6.8% vs 12.8%). Esc throws a dictation away, including the pieces it already added.

If the GPU path can't run (no WebGPU adapter, a driver error), dictation falls back to the small models on the CPU (`whisper-small` and `nb-whisper-small-ONNX`, q8, ~6× real time), and Settings → Dictation shows that it did. A transcription that fails on the GPU is retried on the CPU, so a recording is never lost; a failed transcription keeps the recording, and **Retry** sends it again.

The model for a lesson's language downloads the first time you dictate in that language. The dictation bar shows the progress, or you can download in advance under Settings → Dictation. Models are stored in the app's data folder under `models/stt`. Transcription runs in a separate worker process that exits after 10 idle minutes to free its memory (~1 GB).

`LH_STT_DEVICE=cpu` makes this engine use only the small CPU models, so a machine without WebGPU (a phone or tablet) never downloads the 1.3–1.6 GB GPU weights; Settings shows "CPU". The default is `auto`, as described above. The whisper.cpp engine below ignores it.

#### whisper.cpp engine (optional, `LH_STT_ENGINE=whispercpp`)

Dictation can run on [whisper.cpp](https://github.com/ggml-org/whisper.cpp)'s `whisper-server` instead of the transformers.js worker; the Android setup uses it. It is chosen only by environment variable, with one server per language (the small q5 models: `nb-whisper-small` and `whisper small.en`):

- `LH_WHISPER_BIN=<path to whisper-server>`: the app starts it on first use, downloads the model once into `models/stt/ggml` in the data folder, and stops it after 10 idle minutes. `LH_WHISPER_THREADS` sets its `-t`.
- `LH_WHISPER_URL_NB` / `LH_WHISPER_URL_EN`: use a server that is already running (nothing is spawned or downloaded).
- `LH_STT_PIECE_S=3-8`: how long a live dictation piece may be (the shortest, then the longest, in seconds); the default is 8-25. A phone wants short pieces: they transcribe sooner and lose fewer sentences. The dictation hook learns it from the prepare route.
- `LH_WHISPER_MAX_S=12`: the longest audio one whisper request may carry. Set it to match a `whisper-server` started with a short `-ac` audio context (`-ac 640` is 12.8 s), which truncates anything longer; a longer clip is then split at its quietest frames and the texts joined. Unset = no cap.

If whisper.cpp fails, the transcription fails (the recording is kept; **Retry** sends it again); there is no fallback to the other engine. The engine biases the transcript toward the lesson's own terms (the active question or problem, the plan's titles, recent bold terms) through whisper.cpp's prompt. Numbers: [docs/android/stt-bench.md](docs/android/stt-bench.md).

To use Deepgram's cloud engine instead, choose *Deepgram (cloud)* as the *Dictation engine* under Settings → Dictation and add a Deepgram key there; its language is the dictation language set in the same group.

### Cloud dictation (Deepgram, optional)

Create a [Deepgram API key](https://console.deepgram.com/) with the **Member role or higher** ([required for token minting](https://developers.deepgram.com/reference/auth/tokens/grant)) and add it under **Settings → Dictation**, then pick the Deepgram engine in the same group. The cloud engine's language is the **dictation language** chosen below the key (**Multilingual** supports automatic recognition and mixed-language speech); it does not follow the lesson's language, unlike the local engine. A `403 Insufficient permissions` error during token minting can indicate an insufficient key role.

### Headless server (optional)

Run the standalone server (`node .next/standalone/server.js`) on a device you reach through a browser, as the Android setup does (see [docs/android/plan.md](docs/android/plan.md)). By default it is open to anything that can reach its port, as on a desktop. To lock it down, set:

- `LH_ACCESS_TOKEN=<at least 32 characters>`: pages and API then need a paired browser. Visit `http://127.0.0.1:<port>/?lh_token=<token>` once: the server sets an HttpOnly, SameSite=Strict cookie and redirects to the same page without the token. Without the cookie, pages answer a 403 and the API a JSON 403. A shorter token locks everything out.
- `HOSTNAME=127.0.0.1`: Next's default is `0.0.0.0`.
- `LH_ALLOWED_HOSTS=<name>,<name>`: with a token set, the `Host` header must be `127.0.0.1`, `localhost` or `[::1]` (any port), against DNS rebinding; list other names here. A write (POST/PUT/PATCH/DELETE) must also carry an `Origin` equal to the `Host`.

`GET /api/health` is public (Host-checked only) and returns `{ok, version, tokenMode}`. The Electron app ignores `LH_ACCESS_TOKEN` and keeps its own per-launch secret. CI builds a linux-arm64 tarball for this setup (`.github/workflows/android-server.yml`, run by hand or on a version tag), and `node scripts/smoke-headless.mjs` checks the token mode and a chat turn against a fake `claude` after `npm run build` and `node scripts/build-server.mjs`.

## Upstream

This fork is built on [amosblomqvist/learnharness](https://github.com/amosblomqvist/learnharness) but no longer tracks it closely. Upstream's development is followed selectively: features and fixes that fit are adapted here, often rewritten for this fork's interface, and the rest is left out. The two therefore differ more over time, and upstream's documentation may not match this app. Upstream's own site, downloads, [Issues](https://github.com/amosblomqvist/learnharness/issues) and [Discord](https://discord.gg/5tCHHQEB2e) are at [learnharness.ai](https://learnharness.ai); they cover upstream's app, not the fork's additions.

## Your keys, your data

- **Your keys and models.** No LearnHarness subscription or markup. Billing depends on your provider, CLI configuration, subscription, or local setup. The live cost meter estimates known API costs, not subscription, CLI, or custom-endpoint charges.
- **Local storage.** Your chats, graph, settings, and API keys live on your machine. Learning records are plain files you can inspect.
- **External services.** Models run through your configured providers. Model requests send the context needed for the task; web research and cloud dictation also contact external services, and the fork's upstream release check reads GitHub's public API (no account, nothing sent but the request). Local storage does not mean offline processing.
- **Inspectable behavior.** System prompts are visible and editable. The app is open source under the AGPL-3.0 license.

## Development and support

```bash
npm ci
npm run plugins:setup
npm run dev        # http://localhost:3000
npm test           # fixtures and fake providers
```

See the [documentation index](docs/README.md) for all guides, [development](docs/development.md) for setup and checks, [architecture](docs/architecture.md) for the runtime, [keyboard shortcuts](docs/keyboard.md), [themes](docs/themes.md) for the theme file format, and [desktop builds and releases](docs/desktop-release.md).

For trusted local plugins, start with the [authoring guide and capability map](docs/plugin-authoring.md), or open **Settings → Community plugins → Download authoring skill** for the guide, examples and SDK in one ZIP. To publish a release ZIP for automatic Community catalog discovery, see [Get your plugin discovered](docs/plugin-authoring.md#get-your-plugin-discovered). Use [`examples/plugins/`](examples/plugins/) for small runnable templates, [`plugins/`](plugins/) for feature source projects, and the [host architecture](docs/plugin-architecture.md) for internals.

Issues are switched off on this fork. For questions about the teaching engine itself, use [upstream's Issues](https://github.com/amosblomqvist/learnharness/issues).

Security vulnerabilities: report privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[AGPL-3.0](LICENSE)

Upstream's pledge: the app is free and open forever. If they ever charge for anything, it will be for convenience — managed keys, hosting — never for features you can run locally.
