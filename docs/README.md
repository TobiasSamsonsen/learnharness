# Documentation

## User guides

- [Getting started](getting-started.md) — connections, models, sessions, dictation, files, and notes imports.
- [Keyboard shortcuts](keyboard.md) — defaults, rebinding, and navigation.
- [Claude Code](claude-code.md) — use an installed CLI and troubleshoot its connection.
- [Custom and local models](custom-providers.md) — configure an OpenAI-compatible endpoint.
- [Context, caching, and costs](compaction-accounting.md) — understand the session meters and advanced cache preferences.
- [Learning-data skill](../skills/learnharness/SKILL.md) — a read-only guide and standalone readers for local learning records.

## Development and maintenance

- [Development](development.md) — setup, configuration, safe local work, debugging, and checks.
- [Plugin authoring](plugin-authoring.md) — public API, local installation, and [release packaging and catalog discovery](plugin-authoring.md#get-your-plugin-discovered).
- [Architecture](architecture.md) — runtime flows, storage, and integration boundaries.
- [Prompt composition](../src/agent/prompts/README.md) — source fragments and user overrides.
- [Tool-content recovery](tool-content-recovery.md) — display-only recovery of model-authored escaping defects.
- [Desktop builds and releases](desktop-release.md) — packaging, release gates, and updates.

## Fork additions

Features that exist only in this fork:

- [Courses](courses.md) — a curriculum turned into skills and a route, with placement and spaced practice.
- [Student tools](student-tools.md) — old exams on the clock, the study plan and calendars, the last week, sources beside the chat, checked solutions.
- [Cards](cards.md) — a course's flashcards for spare minutes: how they are made, their schedule, a round.
- [Connect a tablet](connect-a-tablet.md) — type on the computer and draw on the tablet, on the same problem.
- [GitHub sync](sync.md) — keep the learning data in step across devices through a private repo.
- [Figures](figures.md) — text-described diagrams the app draws.
- [Android app](android/STATUS.md) — the standalone phone build: status, plans and device notes.

## Teaching method

[The theory of learning and teaching](teaching-methodology.md) is the owner's theory underlying the teaching method. It is not a runtime specification or evidence of measured learning outcomes.

## History

[Archived design documents](archive/README.md) preserve earlier plans and decisions. They are not current specifications or instructions for development.

## About these docs

These guides follow the repository source. For a particular installed release, use the documentation at its Git tag and its release notes. Archived plans are historical; unmerged proposals are not documented as available features.
