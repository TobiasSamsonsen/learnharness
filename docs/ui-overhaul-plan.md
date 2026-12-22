# UI overhaul: implementation plan

Status: **approved by the owner** (2026-12-22), in progress on the branch `ui-overhaul`.
Mockup: https://claude.ai/artifact/JuKnpkXgExU8BjhupuzSdd (private to the owner). The mockup shows the look and the flow; where it and this plan differ, this plan wins.

## 1. Goal

Make the app much easier to use, more flowing and better looking, on Material 3, without removing features or settings. Take Duolingo's structure (a clear next step, a visible path, one task at a time, an answer moment, a proper ending), not its rewards. Long, worked problems come first.

## 2. Decisions made by the owner

| # | Topic | Decision |
|---|---|---|
| D1 | Rewards | None: no XP, streaks or confetti. The 2026-10-27 palette rule stands. |
| D2 | Start screen | Today, with one large Continue card and the ask box |
| D3 | Navigation | Bottom bar on phones, side rail on tablet and computer: Today, Courses, Sessions, Graph. Hidden during a lesson. |
| D4 | Course | A drawn path is the main view; list and map stay as view options; progress and exam get their own tab |
| D5 | Multiple choice | The result shows in place, with the explanation and Continue |
| D6 | Type | Source Sans 3 for the interface, CMU Serif for page titles, monospace only for code, 12 px smallest |
| D7 | Colour | Same mood, full Material 3 roles, worked out for every theme |
| D8 | Theme accent | Main buttons use each theme's own accent, adjusted only for contrast |
| D9 | Upstream | Diverge freely (replaces "keep merges manageable") |
| D10 | Rule changes | No left bar on learner messages; confidence appears after picking, without percentages or the red-to-green ramp; visible focus while using Tab; tokens, cost and model move into the lesson's ⋮ menu |
| D11 | Problem page | Tablet: full-screen writing page, problem in a pull-out panel. Computer: the same page, typing first, paste and drop images. Phone: typed lines, photo, smaller sketch. |
| D12 | What opens the page | Every practice problem and every lesson question answered in the learner's own words. Multiple choice stays a card. |
| D13 | Problem length | No new setting. The topic decides the length; the page adapts. The existing difficulty setting and the prompts about length are untouched. |
| D14 | Images | Attached beside the work first; writing on top of an image is a later step for computer and tablet together |
| D15 | Continue card | Free sessions appear only with an unanswered question or an unsolved problem |
| D16 | Plugins | In the rail on tablet and computer; under a fifth item, More, on phones |
| D17 | Visuals | Pictures have a fixed place in problems and solutions on every device |
| D18 | Sketch mode is only sketching (owner, 2026-12-22, after seeing it) | Typing is a page of its own; one button switches, one check sends both. Images live on the typing page. No bar of operators anywhere. The question and its options hide completely (Hide, or by writing while unpinned); the tab shows a tick once an option is picked, and Submit without one brings them back. |
| D19 | The open problem is one line in the conversation (owner, 2026-12-22) | The dock or the page shows it in full; a tap opens the line. Concluded problems show the whole statement. |
| D20 | The app sorts a course into units by itself, once (owner, 2026-12-22) | In the background, the first time an active course without units is opened (`ensureCourseUnits`). Noted as `learningPath.autoPlannedAt`, so an undone or failed sort is not repeated unasked. |

## 3. Choices this plan makes: approve or change

These were not asked one by one. Approving the plan approves them.

| # | Choice | Why |
|---|---|---|
| C1 | The interface font stays Source Sans 3 even if another reading font is picked in Appearance; that picker keeps changing lesson text only | A decorative reading font should not make buttons hard to read. It also avoids three self-referencing font variables. |
| C2 | Mod+B (today: toggle the sidebar) opens a Sessions panel over the current page. Mod+Shift+F opens it with search focused. | Without a sidebar, switching session from inside a lesson would otherwise take two steps |
| C3 | Continue picks the most recently used of: unfinished course sessions that have at least one learner message, and free sessions with open work. Then due reviews, then the next lesson. | Sessions that were opened but never used do not show up |
| C4 | The Graph page keeps its own ask box | Picked graph nodes are lost when the page changes, so the box must stay beside the graph |
| C5 | On phones and Android, moving between the main pages does not pile up in Back: Back goes to Today, then leaves the app | Standard Android behaviour |
| C6 | Check my work offers seven choices: Still working, I don't know, Guess, Unsure, Likely, Sure, Certain | The mockup forgot "I don't know", which exists today and must stay |
| C7 | The tutor marks only the first mistake on the page. Later lines that depend on it get "follows from line n". | The practice rules ask for one thing at a time |
| C8 | If handwritten lines cannot be matched reliably, the marks go on a typed copy of the work in the panel | No mark is better than a mark beside the wrong line |
| C9 | A phone is under 700 px wide; a tablet is wider with touch as its main input; everything else is a computer. The last tool used (pen or typing) is remembered per device. | Simple, and a touch laptop user can switch once |

## 4. Order of work

| Phase | Content | Ships as |
|---|---|---|
| 0 | Trial: can the tutor mark handwritten lines correctly? | A result table, no user-facing change |
| 1 | Foundation: colour, type, components, motion, focus | One release |
| 2 | Navigation and Today | One release |
| 3 | Problem page | Several releases, 3a to 3g |
| 4 | Course path | Own detailed plan |
| 5 | Lesson: multiple choice, tools, transcript | Own detailed plan |
| 6 | Endings, settings, first launch | Own detailed plan |
| 7 | Graph, plugins, wording, writing on images | Own detailed plan |

Phases 4 to 7 get a detailed plan and approval when they start, because they depend on how 1 to 3 turn out. Phase 0 runs beside phase 1.

## 5. Phase 0: line marking trial

**Question:** given a page of real handwriting with numbered lines, does the tutor put the right mark on the right line?

1. Pure line grouping in `src/core/sketch-lines.ts`: group strokes into rows from their bounding boxes (`sketchStrokeBounds`, `src/core/sketch.ts:507`), merge fractions, matrices and sub- or superscripts into the row they belong to, and return `{ n, box }` in page coordinates.
2. Draw the numbers in the left margin of the image the model sees, the way `freshBracket` already marks new ink (`src/core/sketch.ts:385`).
3. The owner writes 8 to 10 pages on the Tab in the development build: linear systems, a second-order differential equation, a fraction-heavy integral, a matrix, a crossed-out line, two columns. Some contain a deliberate mistake.
4. A script in `scripts/bench-line-marks/` asks the configured strong model for marks and compares them with the owner's key.

**Pass:** the grouping is right on at least 9 of 10 lines, the first mistake is on the right line in at least 8 of 10 pages, and correct work is never marked wrong on more than 1 page. **Fail:** use C8.

## 6. Phase 1: foundation

### 1.1 Colour roles
- New `src/core/color-roles.ts` (pure): hex to OKLCH and back, contrast ratio, and `deriveRoles(colors, mode, chrome?)`. Export it from `src/core/index.ts`. No helper for this exists in `src/core` today.
- `themeVars` (`src/core/themes.ts:267`) adds these variables; first paint and live switching then get them without further work:

| Role | Source |
|---|---|
| `--m3-surface` | `background` |
| `--m3-surface-container-low` | the theme's `surface`, unchanged |
| `--m3-surface-container`, `-high`, `-highest` | `surface` stepped towards the text colour in OKLCH |
| `--m3-on-surface`, `-variant`, `--m3-outline`, `-variant` | `text`, `textMuted`, `border`, a softer `border` |
| `--m3-primary` with `on-`, `-container`, `on-…-container` | `accent`, or `chrome.primary` in Default |
| `--m3-practice` (and its three partners) | a coral hue, fitted to the theme's lightness |
| `--m3-review` (and its three partners) | the existing "due" blue hue, fitted to the theme |
| `--m3-success`, `--m3-error` (and partners) | `success`, `error` |

- If practice or review lands within 25° of the primary hue, it turns 40° away.
- Every text pair reaches 4.5:1; lightness moves in small steps until it does.
- The existing variables stay and are remapped, so plugins and untouched screens keep working: `--primary` follows `--m3-primary`, `--popover` the container, `--accent` (the hover surface) the high container.
- Add `--color-*` lines to `@theme inline` and the Default literals to `app/globals.css`. Add the new names to the drawing pad's repaint list (`plugins/drawing-pad/src/theme.ts:7`).
- Electron and Android need no change: both use only the page background, which stays the same.

### 1.2 Type
- `--font-ui` becomes Source Sans 3; `--font-mono` stays JetBrains Mono (both have the same value today, `app/globals.css:166`).
- `--text-xs` becomes 12 px everywhere. Replace the 118 hard-coded 9 to 11 px sizes with it.
- `font-mono` stays on code, keys, URLs, model ids and `<kbd>`. Numbers, dates and percentages move to the interface font with `tabular-nums`. Names in delete dialogs move to the interface font.
- Uppercase, letter-spaced labels become sentence case.
- `components/plan-layout.ts:98` measures 11 px text: update it, its character widths, and the 11 px check in `scripts/smoke-plan-labels.mjs:191`, which runs in CI.

### 1.3 Components (`components/ui/`)

| Component | Notes |
|---|---|
| `button.tsx` | Same props and variants, because plugins use them publicly; new M3 look, 40 px default, `lh-press` built in |
| `icon-button.tsx`, `chip.tsx`, `segmented.tsx`, `card.tsx`, `list-item.tsx`, `progress.tsx` | New |
| `dialog.tsx` | The look and motion on top of `HostDialog` |
| `sheet.tsx` | Bottom sheet on phones, side sheet otherwise; replaces the three hand-built course sheets |
| Menu and popover look | One class set used by `MenuShell` and `AnchoredPopover` |

- Exit motion uses `@radix-ui/react-presence`, already a dependency. A closing layer stops being active **at once** (Escape, Back and focus move on) and only its picture animates out; `docs/dialog-overlay-contract.md` gets this rule.
- All motion uses the existing spring variables and stops under reduced motion, including the dock changes that ignore it today.
- Move the 5 settings-type dialogs, 4 delete dialogs, 5 blurred dialogs and 3 course sheets to the shared look. The 452 raw buttons move screen by screen in later phases; this phase does the shared ones and everything inside dialogs and sheets.

### 1.4 Left bars
Remove from: skill cards (`components/course-page.tsx:937-972`), the active course row (`components/courses-section.tsx:134`), learner message and thinking (`.lh-learner-band`), Markdown quotes (`app/globals.css:523`), and the citation, clarify and side-question quotes. Replacement: a tinted, rounded surface. Skill state is shown by its badge, which already exists. Table lines, panel edges and folder guides stay: they are dividers.

### 1.5 Keyboard focus
A small listener sets `data-nav="keyboard"` on `<html>` when Tab is pressed and clears it on any pointer press. The ring shows only under that attribute. This keeps the 2026-10-01 rule's intent: a clicked control never lights up on a later key press.

### 1.6 Tests
- New `tests/color-roles.test.ts`: every preset, both modes, all text pairs at 4.5:1 or more, stable output for Default.
- New `tests/theme-agreement.test.ts`: `globals.css`, `themeVars` and the Electron preset list agree. The old test for this was removed, and comments still claim it exists.
- Update `settings-pure`, `rich-text`, `read-sketch-card` and the plugin showcase typography test. New tests for layer release while a dialog animates out.

**Done when:** every preset looks right on Today, a course, a lesson and Settings at 360, 412, 820 and 1440 px; no colour bars remain; CI is green.

## 7. Phase 2: navigation and Today

### 2.1 Routes

| Route | Becomes |
|---|---|
| `/` | Today |
| `/today` | Redirects to `/` |
| `/graph` | Today's home: graph, node picking and its ask box |
| `/courses`, `/sessions` | New pages |
| `/chat/new` | Stays, for a new session with its options |

Mod+G and the "Graph view" shortcut go to `/graph`. After a delete, the app goes to the matching list rather than `/`. `app.openHome()` for plugins keeps meaning `/`.

### 2.2 Splitting the sidebar
`components/sidebar.tsx` (1,318 lines) is replaced by:

| New file | Takes over |
|---|---|
| `components/shell/app-shell.tsx` | Everything `AppShell` mounts, plus the bar and rail |
| `components/shell/desktop-bridge.tsx` | The ChatGPT bridge, platform class and zoom variable, now hidden inside `SidebarProvider` |
| `components/shell/nav-bar.tsx`, `nav-rail.tsx`, `nav-items.ts`, `more-sheet.tsx` | Navigation, plugins, background activity, Settings |
| `components/sessions/session-list.tsx`, `session-row.tsx` | Fetching, live events, search, filters, finished group, menus, swipes. Used by `/sessions` and the Mod+B panel. |
| `components/courses/courses-page.tsx` | Wraps the existing `CoursesSection` |

- The rail is 96 px wide with 48 px free at the top on macOS, so the window buttons (a 92 px area) fit.
- The bar and rail hide on `/chat/[id]` and on the problem page.
- Each page sets its own full height and bottom inset today (8 places). The shell takes over both, so insets are not added twice. The notice stack moves above the bar.
- The left-edge gesture area in the Android shell (32 × 180 dp, `MainActivity.kt:374`) is kept for the problem panel in phase 3.
- `window.lh` types, plugin widgets and the `home`, `draft` and `session` panel surfaces keep working. Today and Graph both register as `home`.

### 2.3 Today
- `src/core/continue.ts` (pure): `pickContinue(chats, courses)` with the order in C3. Archived courses are skipped.
- `GET /api/today` gains `continue?: { kind: "session" | "review" | "lesson"; title; courseId?; chatId?; skillId?; detail; progress? }`. It reads the cached chat list (`stores.chatStore.listChats()`), and works out progress for the one chosen session only.
- Page order: Continue, Rest of today, ask box, Coming up. With no course yet: one card to make a course, and the ask box.
- The ask box reuses the composer with its checks for dictation, missing setup, attachments and an unreachable server.

### 2.4 Tests
`tests/continue.test.ts`; `/api/today` with sessions; the redirect; Back order; plugin placement in the rail and More. Update `sidebar-drawer`, `drawer-swipe` and `exam-plan`, and the four smoke scripts that treat `/` as the composer.

**Done when:** opening the app to continuing work is one tap; every old sidebar function is reachable (checked against a written list); Back works on the Pixel.

## 8. Phase 3: problem page

### 3a. The page
New folder `components/workspace/`. The existing sketch canvas, native ink, undo and drafts are reused, not rewritten.

| File | Role |
|---|---|
| `problem-workspace.tsx` | Chooses the layout, owns state and submission |
| `use-device-layout.ts` | Phone, tablet or computer (C9) |
| `workspace-bar.tsx` | Progress, tools, Hint, Ask the tutor, Check my work. All at the top on tablet and computer. |
| `problem-panel.tsx` | The pull-out panel: statement, picture, hints, tutor's replies. Closed shows a small tab with what is being asked. |
| `work-lines.tsx` | Typed lines (the symbol row was dropped, D18) |
| `line-marks.tsx` | Marks and notes beside lines |

Behaviour:
- Opens by itself for the questions in D12, once the model is known to read images. A page the learner closes stays closed for that problem. With a text-only model, the page opens for typing only.
- Submitting no longer closes the page (it does today: `practice-dock.tsx:283`, `question-dock.tsx:779`). The reply streams into the panel, and the tab shows that something new is there.
- The panel opens when a new problem arrives, and tucks away when writing starts. The pin keeps it beside the page; the page then pans, ink included.
- **On the Tab:** the panel must be inside the canvas area and marked `data-ink-hole`, or it would be hidden while native ink is on. Its area is reported again when the slide ends. The Android app reports a stroke only when it is finished, so at first the panel closes after the first stroke and the tools do not fade while writing. A small Android update later adds a pen-down message for both.
- Escape and Back close the panel first, then the page.
- Nothing is lost: drafts of ink and typed lines are saved per problem as today.

### 3b. Typed lines
Lines are stored as one text with line breaks, so the record format does not change. Enter adds a line, Backspace on an empty line removes it, Mod+Enter checks. LaTeX in a line renders when the line is not being edited.

### 3c. Check my work and line marks
New tool `mark_work` for practice and for lesson questions answered in the learner's own words:

```ts
{
  submissionId: string,
  lines: Array<{
    n: number,                                   // the number printed beside the line
    mark: "right" | "slip" | "follows" | "unclear",
    from?: number,                               // for "follows": the line with the slip
    note?: string,                               // one short sentence; where it breaks, never the correction
  }>,
}
```

- The app owns positions. The model only ever names a line number. `SketchRef` gains optional `lines: { n, box }[]`, so old records stay valid.
- The tool refuses unknown line numbers, more than one `slip`, and marks before `read_sketch` on a page with ink.
- "Still working" sends the work without claiming an answer, through a new optional `unfinished: true` on the thinking input. "I don't know" stays as it is.
- Files touched: a new `src/agent/tools/mark-work.ts`; the practice and teacher tool lists; the reserved-name list; `components/artifacts/index.ts`; `transcript-rows.ts`; the grader transcripts; session export; the fake model, with a `/marks` scenario.

**Proposed prompt text** (practice and lesson, for the owner to approve word by word):

> **`mark_work`** marks the learner's work line by line. Call it on every submission with numbered lines, after `read_sketch` if the work is handwritten, and before your reply. Mark each line you have checked. Mark only the first real mistake as `slip`, and say in one short sentence where in the line it is, never what it should be. Lines that are correct reasoning from that mistake are `follows`. Use `unclear` when you cannot read a line; never guess. The marks carry the detail, so keep your reply to one or two sentences.

### 3d. Parts a, b, c
`problem` gains optional `parts: { label, ask }[]` (2 to 4). The model solution stays one text, and `conclude` still ends the whole problem. `mark_work` gains optional `part` and `partDone`; `partDone: true` opens the next part. Short difficulty keeps refusing parts, as today.

### 3e. Pictures
- The first figure in a statement becomes the panel's picture, with Enlarge; the rest stay in the text. Figures in a solution show at the top of the solution.
- New figure family `vectors3d`: vectors, the plane through two of them, an optional value that can be changed with a slider. Interactive, so it needs its own component beside the static ones. While the problem is open, the slider is hidden and the example value must not be the answer; the pose check refuses it otherwise.
- "Put on page" waits for writing on images (phase 7).

### 3f. Solution and images beside the work
- After `conclude`: the learner's work beside the full solution, then Continue. The outcome, verdict and rating change stay.
- A submission may carry a sketch **and** images. Lift the either-or rule in `src/core/input-events.ts:332`, the docks and storage. Paste and drop work anywhere on the page on a computer; the tablet and phone use the image and camera buttons.

### 3g. Phone
The problem folds to one line, typed lines fill the screen, and Hint, tutor, camera and Check my work sit at the bottom. Sketch opens a smaller writing area. Swiping the problem line down unfolds it.

### Tests
Line grouping (fractions, matrices, columns, crossed-out lines); `mark_work` rules; old records without `lines`; page stays open after submitting; close and reopen per problem; panel holes for native ink; sketch plus images end to end; seven choices. Update `practice-confidence`, `practice-flow`, `sketch-view`, `final-problem` and the photo contract tests.

**Done when:** on the Tab, a multi-step problem can be read, written, checked, corrected and finished with the pen without leaving the page, and the marks sit beside the right lines after panning and zooming.

## 9. Phases 4 to 7 in short

- **4, course path:** units from the learning tracks, skills as nodes (learned, due, next, not started), one Continue button, a skill sheet on tap, tabs Path, Progress and Materials (activity moves under Progress). Pinning and Follow my course move onto the path. No locks, as decided 2026-12-21.
- **5, lesson:** the result in place for multiple choice; confidence after picking; fewer tools showing at once; text at a readable width; ⋮ menu for tokens, cost and model.
- **6, endings, settings, first launch:** an ending for lessons, practice, reviews and placement; settings with everyday choices first and advanced ones below; the first message is sent after setup instead of being asked for twice.
- **7, the rest:** graph, sketch options, plugins, plain wording for unclear labels, and writing on top of images (payload, storage, sync, web canvas, and the Android app with a new install).

## 10. How each phase is checked

- Work on the branch `ui-overhaul`. Commit per step. Merge to `main` by fast-forward at the end of a phase, after asking.
- Run changed tests locally; run the full suite on GitHub by starting CI on the branch.
- Look at every changed screen in Chrome at 360, 412, 820 and 1440 px with `npm run dev:fake`. Add a seeded course and a long problem to that mode, so these screens can be checked without real data.
- On the Tab and the Pixel, use the same fake data over adb. The owner's real data is never touched.
- Each phase ends with a list of what was and was not checked on a device.

## 11. Risks

| Risk | Answer |
|---|---|
| Marks beside the wrong handwritten line | Phase 0 decides before anything is built on it; C8 is the fallback |
| Something from the sidebar gets lost | A written list of its functions is checked off in phase 2 |
| Plugins look wrong after the font and colour change | Old variables stay; the five bundled plugins are checked by eye |
| Upstream merges get slow | Accepted in D9 |
| A panel over native ink behaves differently on the device | Tested on the Tab in the first week of phase 3, before the rest is built on it |
