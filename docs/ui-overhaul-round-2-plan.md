# UI overhaul, round 2: implementation plan

Status: **approved by the owner** (2026-12-22), in progress. Branch: `ui-overhaul`.
Builds on [ui-overhaul-plan.md](ui-overhaul-plan.md) (D1 to D20 still stand). Covers its phases 3d, 3e and 3f, the multiple-choice part of 5, the endings and settings parts of 6, and the course map.

## 1. Decisions made by the owner (2026-12-22)

| # | Topic | Decision |
|---|---|---|
| E1 | Multiple choice | The result stays in place until Continue. The answer is saved and the tutor starts at once; its reply stays hidden until Continue. |
| E2 | Map | Units first; tapping a unit opens its own skill map. Courses that fit readably, or have no units, show all skills directly. |
| E3 | Settings | Regrouped into everyday and advanced. Opens on Learning. Every setting is kept. |
| E4 | Endings | A full page when a session finishes, kept as a card at the end of the conversation |
| E5 | 3D figures | Vectors, points, lines, planes and one slider value. Plain SVG, no new library. |
| E6 | Problem parts | All parts visible, the current one active. A later part can be tapped to work on it first. |
| E7 | Tab S10+ | One check of everything, at the end |

## 2. Choices this plan makes: approve or change

| # | Choice | Why |
|---|---|---|
| F1 | The in-place result covers every multiple-choice question that has a right answer: lesson questions, the opening probes, placement. Preference questions and plugin questions stay as they are. | They already show right or wrong today, only elsewhere |
| F2 | Continue is always needed, also after a right answer. Enter and Escape both press it. | Escape would otherwise stop the hidden reply |
| F3 | After a reload, the question is not held again: the conversation shows the answered card | The held result is only a view; nothing is stored for it |
| F4 | The next step after a lesson is the next lesson. After anything else: reviews still due in that course, then the next lesson, then the course page. | Same order as Today, but it stays in the course |
| F5 | The ending page opens only when the session finishes in front of you. Opening an old finished session shows the conversation, with the card at its end. | No page in the way when looking something up |
| F6 | Free sessions get no ending | They have no finish today |
| F7 | All parts of a problem share one page and one set of typed lines. The check says which part it is for. | On paper it is one sheet, and part b often uses part a |
| F8 | The tutor cannot conclude a problem as solved while a part is not done. Other outcomes are allowed. | Otherwise a part can be skipped by mistake |
| F9 | A statement with its own "a)" and "b)" in the text is refused; the tutor must use the parts field. Bold labels count too, which also closes a gap in the Short rule. | Otherwise two kinds of parts exist side by side |
| F10 | Plugin problems do not get parts | Plugins bring their own editors |
| F11 | In the conversation, dragging a 3D figure sideways turns it and dragging up or down scrolls the page. Enlarged, it turns freely. | Otherwise the page gets stuck on the figure on a touch screen |
| F12 | Sliders are not allowed in a multiple-choice question or its options, only in its explanation | The slider could give the answer away |
| F13 | With ink on the page, a camera photo goes along as an ordinary image. A photo alone works as today, with the tutor's reading of it. | One submission has one sketch slot |
| F14 | The course map shows the path's four states (learned, due, next, not started). The plan diagram in lessons keeps its look. | Due and next are invisible on the map today |
| F15 | "Refuse finishing a lesson…" (experimental) moves to Models and agent. The GitHub sync token is removed from Accounts, since it is already in Sync. | It is not an everyday choice; the token is shown twice |

## 3. Steps

One commit or more per step, in this order. Each step ends with its tests green.

### Step 1: sketch and images together, and two bugs

Two cases lose ink without telling the learner (found by reading the code, to be reproduced by a failing test first):

- **Lesson question:** the dock shows "Sketch attached", but Submit takes the prepare route and leaves the ink out (`components/question-dock.tsx:672`).
- **Problem page:** with a photo waiting, new ink is marked as sent although only the photo went (`components/practice-dock.tsx:327-331`).

Then:

- `prepareBuiltin` and `prepareThinking` (`components/chat.tsx:929, 960`) carry the sketch as well as the images, so there is one send path.
- Lift the either-or rule in `src/core/input-events.ts:307, 335`, in both docks, and for drops on the sketch page. `sketch` with `sketchRef` stays refused.
- The request stays under the existing 26 MiB limit. If it is too large, nothing is sent and the reason is shown.
- The solution page shows sent images too.

**Prompt text, added to `shared/18-sketches.md`:**

> A submission can carry both handwriting and images. Read the handwriting with `read_sketch` as always. Look at the images as part of the same work, and say which one you mean when you refer to one.

### Step 2: multiple choice in place

- `DockOverlay` keeps the answered question as a held result. It shows the options with right and wrong, the explanation opened, and Continue. It reuses `AnsweredOptionRow`.
- While it is held, the conversation hides everything after that question. If the tutor's reply fails, the error shows after Continue.
- If the answer could not be sent, the question comes back with the choice kept, as today.
- The confidence buttons appear only once an option is picked; "I don't know" is always there (D10).
- The answered card shows confidence as a word, without the percentage and the red-to-green rail (D10). The same goes for practice cards.
- The sketch page's Submit closes the page and shows the held result in the dock.

### Step 3: endings

- New `GET /api/chats/[id]/session-result`, replacing `lesson-result`. New `components/session-ending.tsx` for the page; the card in the conversation uses the same data.

| Session | What the page shows |
|---|---|
| Lesson | The skill, understanding before and after, when it is reviewed, the tutor's summary |
| Practice | Problems done and how they ended, each skill before and after, the summary |
| Review, check | Which skills held and which slipped, the new review dates, how many reviews are left |
| Placement | What is solid, what is not yet, what was not tested, and where to start |

- One main button (F4). Beside it: Back to course and Look back. After a lesson also Practice this skill.
- The page opens when the tutor's last turn is done, so the numbers are final.

### Step 4: problems in parts

- `problem` gains `parts?: { label, ask }[]`, 2 to 4. `statement` then holds only what they share. Added to the native tool only (F10).
- `mark_work` gains `part?` and `partDone?`. An unknown part, or `partDone` without `part`, is refused.
- The learner's check gains `part?`: the active part's label.
- The parts show in the panel, the dock, the phone page, the conversation, the solution page and the export. The grader and side chat get them as text.
- Old records without parts are unchanged. Short keeps refusing parts.

**Prompt text, `parts` in the `problem` tool:**

> Only when the problem has separate questions that build on one setup: 2 to 4 parts, each with a label ("a", "b", …) and what it asks. The statement then holds only the shared setup, and never lists the parts itself. Omit for a single question.

**Prompt text, added to `shared/19-mark-work.md`:**

> When the problem has parts, name the part you checked in `part`. Set `partDone: true` once that part is fully answered and correct; the learner then moves on to the next part. A submission says which part it is for, but the page can hold work on several. Conclude only after every part is done, or when the learner gives up or you worked it through together.

### Step 5: 3D figures and the picture in the panel

- New family `vectors3d`: parser in `src/core/figures/vectors3d.ts`, component in `components/figures/vectors3d-figure.tsx`, wired into every place the existing families are listed. Arrow keys turn it; a button resets the view.
- The slider is hidden while the problem is open and appears once it is concluded.
- `problem` gains `sliderAnswer?: number[]`. It is required when the statement has a slider, and the pose is refused if the slider's start value is in it.
- The first figure in a statement moves to the top of the panel with an Enlarge button; the rest stay in the text. In a solution, figures come first.
- Enlarge opens inside the sketch page, as an ink hole. Today's Enlarge opens outside it, where native ink would hide it on the Tab.

**Syntax, returned by `figure_guide`:**

| Line | Meaning |
|---|---|
| `vector u = (1, 0, 2)` | An arrow from the origin. `; from P` starts it at a point. |
| `point P = (1, 1, 1)` | A named point |
| `line P along u` | A line through a point (or `origin`) in a vector's direction |
| `plane span u v` | The plane through the origin and two vectors. `; at P` moves it to a point. |
| `plane normal n at P` | The plane through a point with that normal |
| `slider k = 1 from -3 to 3` | At most one value the reader can change; any coordinate may use it, e.g. `(1, k, 2k)` |
| `range -4..4` | The axes; chosen automatically when left out |
| `view 35 20` | The starting angle: around, then up |

**Prompt text, added to the list in `shared/45-figures.md`** ("Five fenced blocks" becomes "Six fenced blocks"):

> - ` ```vectors3d ` — vectors, points, lines and planes in space, which the learner can turn. One value can be put on a slider; the learner gets it only after the problem is concluded.

**Prompt text, `sliderAnswer` in the `problem` tool:**

> REQUIRED when a vectors3d figure in the statement has a slider: every slider value that would answer the problem, or an empty list if none does. The slider's start value must not be one of them.

### Step 6: map

- Pure `unitMapOf` in `src/core/course-units.ts`: units as boxes, with one arrow between two units where skills depend on each other. If they depend both ways, the arrow follows the units' order.
- The units view is used when the course has two or more units and the whole map would open below the existing readable zoom of 0.9.
- A unit's map opens at readable size, centred on its next or due skill. Skills it builds on in other units show as small links that lead there. "All units" and Back return.
- Without units, a large course opens at readable size, centred on the next or due skill.
- A search or filter shows the number of matches on each unit.

### Step 7: settings

| Group | Section | Contents |
|---|---|---|
| Everyday | **Learning** | Language, pace, difficulty, quizzing, confidence input, how I learn best, mistake patterns, Adapt |
| | **Appearance** | As today, without confidence input |
| | **Dictation** | As today |
| | **Accounts** | Today's Providers, without the sync token |
| | **Sync** | As today |
| | **Updates** | Version, release notes, updates |
| Advanced | **Models and agent** | Models, roles, tools, context, system prompts, the experimental lesson rule |
| | **Graph**, **Keyboard** | As today |
| Plugins | **Core plugins**, **Community plugins**, each plugin | As today |

- Stored settings do not change shape or place, so nothing needs migrating and sync is unaffected.
- The old ids `general` and `learner` keep working as links. Messages, README and docs that name a settings path are updated.

### Step 8: checks

1. Fake data (`npm run dev:fake`) gains a course with 60 skills in 8 units, a finished lesson, a review and a placement chat, and keywords for parts, a 3D figure and finishing. The fake reply that says "Not quite" to right answers is fixed. Each part is added in the step that needs it.
2. Chrome at 360, 412, 820 and 1440 px, in the dark theme and every light theme.
3. The desktop app with fake data. Installing a new version waits for the owner.
4. The full test suite on GitHub, not locally.
5. The Tab S10+, with fake data only: every screen, native ink with the panel open, pinned and closing, then the owner writes with the real pen. Needs wireless debugging on.
6. A list of what was and was not checked on a device. Merging to `main` only after asking.

## 4. Not in this round

- Marks beside handwritten lines (the phase 0 trial). Handwriting keeps the typed copy.
- The tutor's reply inside the panel for lesson questions; progress and Ask the tutor in the page's bar.
- A smaller sketch area on phones; writing on top of images; surfaces and curves in 3D.
- First launch, and the lesson's ⋮ menu.
- The Android app itself: nothing here needs a new install.

## 5. Risks

| Risk | Answer |
|---|---|
| The held result hides something important | Only the view is held. A reload shows everything, and errors show after Continue. |
| New tool fields make the tutor misuse parts or sliders | The tool refuses wrong calls with a reason. Tried with the real model on throwaway data before merging. |
| Changed prompts cost one cache rebuild per session | Once per open session, after updating |
| Pen and panel problems on the Tab found late (E7) | Steps 1 and 5 touch that area; both are checked early at tablet size in Chrome, but native ink is only tested at the end |
