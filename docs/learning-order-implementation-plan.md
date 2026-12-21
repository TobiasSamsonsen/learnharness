# Learning Order, Track Prediction & Unlocking — Implementation Plan

> **Handoff note for implementing agent:** All core design decisions below were confirmed with the owner. Read `AGENTS.md` before starting. The two minor defaults marked *(confirm if unchanged)* can be double-checked with the owner if needed before coding.

---

## 1. Goal & Motivation
Allow learners to steer the order in which they learn skills in a course — e.g., following a university course's weekly lecture/problem-set sequence while using LearnHarness as a supporting learning tool — **even when they do not know the full semester's order up front**:
- If the learner starts on one subject/track (e.g. *Linear Algebra* in a combined LinAlg + Calculus course), LearnHarness should **predict and stay on that track** until the learner switches subjects (e.g. to *Calculus*), rather than zigzagging by exam weight / unlock fan-out.
- **Spaced-repetition reviews stay global** across all learned skills (e.g. *Linear Algebra* continues surfacing for review while *Calculus* is being learned).
- **Hard prerequisite locking is removed completely** so the learner can work on harder skills anytime (e.g. jumping straight into a topic just covered in lecture).

---

## 2. Confirmed Owner Design Decisions

1. **Ordering model — Hybrid Queue + AI Track Prediction + "Follow my course" matcher:**
   - Lightweight user-pinned **"Up Next"** queue (manual pin/unpin/reorder).
   - **AI-predicted continuation** of the unknown order, grouped into coherent subject tracks (staying on the active track until the user switches tracks), backed by a **deterministic graph-track fallback** so ordering is always instant with zero latency.
   - **"Follow my course"** AI matcher: type this week's topic, paste a syllabus/ukeplan, or pick recent `LectureNote`s to queue matching skills and predict the remaining sequence.
   - FSRS spaced-repetition reviews continue globally across all learned skills.
2. **Hard locking removed completely:**
   - Never block `Learn` or `Practice` (single or multi-select) on any approved course skill in UI or server.
   - Keep `requires` edges as soft **"Builds on"** guidance.
   - Pass unlearned prerequisites into the tutor's lesson context so the tutor probes briefly and backfills concrete gaps on the fly (rather than lecturing basics from scratch).
   - Passing a harder skill's lesson final (`good` or `easy`) automatically credits its **unlearned** transitive prerequisites (matching placement `creditPrereqs` behavior, without perturbing already-learned prerequisites).
3. **Interaction with `/today` and exam weights:**
   - **`My path`** mode drives `Up next` and `/today` for new lessons (`pinned` → active-track `predicted` → remaining tracks / deterministic graph-track fallback).
   - Exam weights (`skillWeights`) still hide `Not examined` (`w = 0`) from automatic `Up next`, drive exam readiness and review prioritization, and can be switched back on via a **`My path` / `Exam priority`** toggle near exams.
4. **UI surface:**
   - Dedicated **`Path` sheet/drawer** (`components/course-path-sheet.tsx`) accessible from Course Overview & Skills tab, containing: "Follow my course" input + recent lecture-note chips + `My path` / `Exam priority` toggle + pinned queue (drag-and-drop on desktop, up/down buttons on mobile) + AI-predicted tracks.
   - Quick **"Queue next"** / pin buttons directly on every skill card and inside `CourseSkillSheet`.
5. **Minor defaults *(confirm with owner if they didn't already confirm)*:**
   - Default `mode` for courses: `"path"` (track-coherent ordering immediately, 1-click toggle back to `"exam"`).
   - After AI "Follow my course" runs: apply immediately with a 1-click **Undo** (no extra preview/confirm modal).

6. **Owner answers, 2026-12-21 (supersede item 5 and the toggle placement in item 4):**
   - **Default mode** (course has no saved `learningPath.mode`): `"path"`, except `"exam"` when the exam is 0–14 days away **and** exam readiness (`examReadiness(...).score`, credit = `examCredit ?? knownShare(understanding)`, same as the Overview bar) is below **70%**. Outside that rule the learner switches by hand. Once the learner flips the switch, the saved mode wins and the auto rule stops for that course.
   - **One switch only:** the `My path` / `Exam priority` segmented switch lives in the Course Overview **"Up next" header**, always shown. The auto rule flips that same switch (no second control). The Path sheet shows the current mode read-only.
   - **Follow my course:** apply immediately with a 1-click Undo.
   - **Auto caption:** while the auto rule picked `Exam priority`, a small caption by the switch reads `Auto: exam in N days, readiness X%`; it disappears once the learner picks a mode.

## 2b. Corrections Found While Re-Verifying (2026-12-21)
- The lesson-final outcome is `"finished"` (not `"lesson"`): credit unlearned prereqs on `outcome === "finished"` with grade `good`/`easy`.
- Learn was never server-blocked; only multi-select practice (`skillIds`) is refused at `createCourseSession` (~L1442).
- Approval triggers weighing from `app/api/courses/[id]/approve/route.ts` (`scheduleAutoWeigh`), not inside `approveCourse`; the path planner is scheduled there too.
- Course mutations go through `PATCH app/api/courses/[id]/route.ts`; the new `path` route follows `weigh/route.ts`'s shape.
- "Locked" also appears as a Skills-tab filter chip (`course-page.tsx` ~L649/670), in `skill-visual.ts` `SkillChip`, and in `skill-visuals.tsx` (hatched track): all renamed to "Has prereqs" / neutral styling.
- Tutor prompt `course-session.ts` ~L337 says a finish "unlocks the skills that build on it" → reword to "and credits any prerequisites not learned yet".

---

## 3. Codebase Map (Verified Reference Points)

- **Course & skill contracts:** `src/core/contracts/course.ts` (`CourseRecord`, `CourseView`, `CourseSkillView`, `SkillLine`)
- **Cross-device sync:** `src/core/sync-merge.ts` (`COURSE_WEIGHTS_UNIT` at ~L305, `mergeCourse` at ~L310)
- **Mastery, locking & FSRS folding:** `src/core/mastery.ts` (`foldSkills` L378-445, `creditPrereqs` L407-417, `pickReviewSkills` L466-515, `partitionSkills` L541-573)
- **Exam plan & ordering:** `src/core/exam-plan.ts` (`priorities` L88-112, `orderNextUp` L123-152, `lessonsToday` L357-364)
- **Course server logic & session guards:** `src/server/courses.ts`:
  - `examPlanOf` (~L478-536)
  - `/today` assembly (~L570-641)
  - `courseView` (~L660-730)
  - `approveCourse` (~L1206-1252)
  - `lessonResult` "Next" skill (~L1388-1398)
  - `createCourseSession` (~L1417-1488; locked guard at ~L1441)
  - `courseForTurn` (~L1600-1640)
- **Tutor prompt context:** `src/core/course-session.ts` (`coursePromptSection`, `background` / `openerSkills`)
- **Lecture notes:** `src/core/lecture-notes.ts`, `src/server/lecture-notes.ts` (dated notes with `title`, `topic`, `date`, `digest.json`)
- **Materials / profiles:** `src/server/materials.ts`, `src/agent/subagents/material-profiler.ts` (profiles include `Approach and order` section)
- **UI:**
  - `components/course-page.tsx` (Overview hero ~L303-394, Skills tab ~L582-1046, locked guards ~L848/868/932)
  - `components/course-skill-sheet.tsx` (locked guard ~L74/131, `Requires` chips ~L302-329)
  - `components/course-labels.ts` (`skillStatusKey` ~L47-58, `SKILL_STATUS_TEXT` ~L62-70)
  - `components/skill-map.tsx` (all nodes already clickable to open `CourseSkillSheet`)
  - `components/today-page.tsx` (renders `/today` lessons & "Get ahead")
  - `src/core/skill-visual.ts` (`matchesSelection` ~L86-90)

---

## 4. Detailed Implementation Plan

### Step 1: Data Model & Cross-Device Sync
1. **`src/core/contracts/course.ts`**:
   - Add:
     ```ts
     export type OrderMode = "path" | "exam";

     export interface LearningTrack {
     	label: string;
     	skillIds: string[];
     }

     export interface LearningPath {
     	mode: OrderMode;
     	/** User-pinned skill IDs in exact desired order. */
     	pinned: string[];
     	/** AI-predicted ordered tracks covering remaining course skills. */
     	tracks?: LearningTrack[];
     	/** Short summary of how the current prediction was derived. */
     	summary?: string;
     	/** Optional user hint/excerpt stored for context on re-prediction. */
     	sourceNote?: string;
     	updatedAt: string;
     	error?: string;
     }
     ```
   - Add `learningPath?: LearningPath` to `CourseRecord`.
   - Expose normalized `learningPath` and resolved `activeTrack?: string` + per-skill `pinnedIndex?: number` and `trackLabel?: string` on `CourseView` / `CourseSkillView` (and optional `activeTrack` on `/today` course items).
   - Export new types from `src/core/index.ts` (note: ESLint enforces barrel imports `@/src/core` in `app/` routes).
2. **`src/core/sync-merge.ts`**:
   - Add `const COURSE_PATH_UNIT = ["learningPath"] as const;` and merge it in `mergeCourse` identically to `COURSE_WEIGHTS_UNIT` (atomic newer-wins with conflict note/copy on concurrent edits).

### Step 2: Remove Hard Locking, Add Tutor Backfill Context & Lesson Prereq Credit
1. **`src/core/mastery.ts`**:
   - In `foldSkills`: add helper `creditUnlearnedPrereqs(skillId, at, event)` that iterates `prerequisiteClosure(skillId, requiresOf)` and skips `id === skillId`, `states.has(id)` (already learned — do NOT disturb existing FSRS state), `missedDirectly.has(id)`, and `creditedOnce.has(id)`. For qualifying unlearned prereqs, call `review(id, "good", at, event)` and `seed(id, PREREQUISITE_SEED_DAYS)`.
   - Invoke `creditUnlearnedPrereqs` when `event.outcome === "lesson"` and `(grade === "good" || grade === "easy")`.
   - Keep `missing` computed per skill (`requiresOf(id).filter(req => skillsById.has(req) && !skillStates.has(req))`) as soft metadata.
2. **`src/server/courses.ts`**:
   - In `createCourseSession`: remove the `409` rejection for `chosen.some((id) => p.locked.includes(id))` (~L1441) so `learn` and `practice` (single or multi-select `skillIds`) succeed on any approved skill.
   - In `courseForTurn`: compute `unlearnedPrereqs` (direct `requires` of the session's target skill(s) not present in `ctx.skillStates`) and pass them into `coursePromptSection`.
3. **`src/core/course-session.ts`**:
   - Add optional `unlearnedPrereqs?: readonly { id: string; name: string; statement: string }[]` to `coursePromptSection`.
   - When non-empty in `learn` (or `practice`) mode, emit a concise prompt block:
     > The learner jumped ahead to this skill (for example, following a university lecture) without having completed these prerequisites in LearnHarness yet. Do not assume they lack them and do not lecture them from scratch — probe briefly during setup or the first check, and backfill only the concrete gaps that surface.
4. **UI unlocking (`components/course-labels.ts`, `components/course-page.tsx`, `components/course-skill-sheet.tsx`, `src/core/skill-visual.ts`)**:
   - Replace `"Locked"` status text/pill with `"Has prereqs"` (neutral styling, tooltip `"Builds on unlearned prerequisites — you can still start anytime"`).
   - In `components/course-page.tsx`:
     - Always show the inline `Learn` / `Practice` CTA on unlearned skill cards (remove `!locked` guard).
     - Always allow toggling checkboxes in `"Select to practice"` mode (remove `if (!locked)` guard and `cursor-not-allowed opacity-50`).
     - Show subtle `"Builds on N"` indicator when `s.missing.length > 0`.
   - In `components/course-skill-sheet.tsx`:
     - Remove `{!locked && (...)}` guard so `Learn`, `Practice`, and pace override are always available.
     - Rename `"Requires"` header to `"Builds on"` and keep clickable prerequisite chips showing Learned vs Not yet learned status.

### Step 3: Smart Ordering Engine
Create **`src/core/learning-path.ts`** (pure, deterministic, easily unit-tested):
- Export `resolveLearningOrder(input)`:
  - Inputs: `allIds` (`p.order`), `learnedIds` (`skillStates`), `lastReviewBySkill`, `requiresOf`, `priority`, `learningPath`, `fallbackOrder` (from `orderNextUp`).
  - **If `mode === "exam"`**: return existing `orderNextUp` output (`nextUp`, `notExamined`, `activeTrack: undefined`).
  - **If `mode === "path"` (default)**:
    1. **Tier 1 — Pinned queue**: take all unlearned IDs in `learningPath.pinned` that exist in `allIds`, in exact user order — **even if they have unlearned prerequisites or `priority === 0`** (explicit user intent wins).
    2. **Determine active anchor**:
       - Last skill in `learningPath.pinned` (if any), else the most recently reviewed/learned skill in `allIds` (max `lastReviewBySkill`), else `undefined`.
    3. **Tier 2 — Remaining unlearned skills (`priority > 0`, not already in Tier 1)**:
       - **When `learningPath.tracks` is present**:
         - Find the track containing the anchor skill (if any) and rotate/promote that track to the front, followed by remaining tracks in their predicted order.
         - Within each track, order its remaining unlearned skills respecting prerequisites *within that track* (Kahn's topo tie-broken by the track's listed order). Do **not** block a skill in the active track just because a prerequisite lives in another unstarted track.
         - Any unlearned `priority > 0` skill missing from `tracks` is appended at the end using `orderNextUp`.
       - **Deterministic graph-track fallback (when no AI `tracks` exist yet)**:
         - If an anchor skill exists: compute undirected graph distance from the anchor within `allIds` (using `requires` edges), prioritizing:
           1. Direct/transitive downstream dependents of the anchor (closest first),
           2. Other skills in the same connected component (by shortest undirected hop distance),
           3. Remaining disconnected components.
         - Within each bucket, respect prerequisites (skills with `missing.length === 0` before their dependents) and break ties by `priority` desc → `fanOut` desc → `topoOrder` asc.
         - If no anchor exists yet: fall back to `orderNextUp`.
    4. Return `{ nextUp, notExamined, activeTrack, trackBySkill }`.
- Wire `resolveLearningOrder` into `examPlanOf` in **`src/server/courses.ts`** so Course Overview hero, `plan.lessons`, `"Get ahead"`, `lessonResult` ("Next" after finishing a lesson), and `/today` all share the exact same order.
- Keep `pickReviewSkills` and `reviewDue` untouched (global across all learned skills).

### Step 4: AI Track Predictor & "Follow My Course" Matcher
Create **`src/agent/subagents/path-planner.ts`** (modeled after `src/agent/subagents/exam-weigher.ts` using `runSubmitAgent`):
- Tool `submit_path` schema:
  - `pinned?: string[]` (optional immediate focus skills when user gives a narrow topic/week/lecture note)
  - `tracks: Array<{ label: string; skillIds: string[] }>` (coherent subject/unit tracks covering all remaining course skills in realistic university order, e.g. `Linear Algebra` → `Calculus`)
  - `summary: string` (1-sentence human-readable summary)
- Inputs to `planLearningPath`:
  - Course title, language, approved skills (`id`, `name`, `statement`, `requires`, `learned: boolean`),
  - Current `pinned` skills and recently learned skills (so it knows the active track),
  - Optional user `prompt` (e.g. `"Week 3: eigenvalues"` or pasted semester plan / ukeplan),
  - Optional selected `lectureNotes` (`title`, `date`, `topic`, `digest`),
  - Optional `materialTools` (`material_search`, `material_read`) to consult uploaded syllabus / `Approach and order` profiles.
- Pure sanitizer/validator (`sanitizePathPlan`): strips unknown IDs, deduplicates across `pinned` and `tracks`, preserves all remaining unlearned course skills (appending any omitted ones to a final fallback track if needed).
- **Triggers**:
  - On demand via `POST /api/courses/[id]/path`.
  - Background fire-and-forget on `approveCourse` (alongside `weighCourse` / `mapCourseTerms`) so new courses get syllabus-aware tracks automatically.
  - Runtime track switches (pinning or starting a skill in another track) re-anchor **instantly** in `resolveLearningOrder` without needing an AI call.

### Step 5: API Route
Create **`app/api/courses/[id]/path/route.ts`**:
- `PATCH`: synchronous mutations (`{ mode?, pinned?, tracks? }`). Validates skill IDs against `course.skills`, persists `course.learningPath` with `updatedAt`, returns `{ learningPath }`.
- `POST`: invokes `planLearningPath` with `{ prompt?: string, lectureNoteIds?: string[], predictOnly?: boolean }`, persists the new `learningPath`, and returns `{ learningPath, previous }` (allowing 1-click Undo on the client via `PATCH`).

### Step 6: UI Components
1. **New `components/course-path-sheet.tsx`**:
   - Responsive sheet matching `CourseSkillSheet` / `CourseSettingsSheet` (`sm:w-[480px]` right drawer on `sm+`, bottom sheet `max-sm:max-h-[88dvh] max-sm:rounded-t-2xl` with safe-area padding on mobile).
   - **Header**: Title `"Learning path"` + segmented toggle **`My path`** / **`Exam priority`**.
   - **"Follow my course" card**:
     - Textarea (`placeholder="e.g. 'Week 3: eigenvalues' or paste a semester plan..."`),
     - Quick-select chips for the 5 most recent `LectureNote`s (showing `date` + `topic`/`title`),
     - `"Match & order"` button (loading state) + inline `"Undo"` banner after an AI update.
   - **Pinned queue ("Up next · Pinned")**:
     - Desktop (`pointer: fine`): drag-and-drop reorder.
     - Mobile/touch (always accessible): up/down arrow buttons (`m3-icon-button` / `m3-target`) + unpin (`×`) + `"Clear"`.
     - Shows skill name, soft `"Builds on N"` pill if `missing.length > 0`, and 1-click `"Learn"`.
   - **Predicted continuation ("Predicted next")**:
     - Grouped by track headers (active track highlighted first, showing remaining count).
     - Per-skill `"Pin"` and `"Learn"` buttons; header `"Re-predict"` button.
2. **Updates to `components/course-page.tsx`, `components/course-skill-sheet.tsx`, `components/today-page.tsx`**:
   - Add `"Path"` button on Course Overview (beside `"Up next"`) and Skills toolbar (badge showing pinned count or active track) to open `CoursePathSheet`.
   - Add quick pin/unpin icon button (`"Queue next"` / `"#1"`) on every unlearned skill card and in `CourseSkillSheet`.
   - Show subtle active-track subtitle (e.g. `Linear Algebra`) on Overview `"Up next"` and `/today` when driven by `My path`.

---

## 5. Repo Pitfalls & Verification Checklist

### Pitfalls to Respect (`AGENTS.md`)
- Strict `noUncheckedIndexedAccess` in TypeScript.
- Relative imports in `src/` and `components/` use `.ts` / `.tsx` extensions; `app/` routes must import from `@/src/core` barrel (ESLint `import/no-restricted-paths`).
- Indentation uses **leading tabs**.
- Use `edit_file` / `write_file` only (no sed / inline scripts).
- Run tests with **`npx cross-env NODE_ENV=test tsx --test <files>`** (NOT `node --experimental-strip-types --test`).
- Pre-existing `tsc --noEmit` errors under `plugins/` (missing `learnharness-plugin-api`) are unrelated; check `npx tsc --noEmit | Select-String -NotMatch '^plugins/'`.

### Verification Plan
1. **New unit tests `tests/learning-path.test.ts`**:
   - Pinned skills come first in exact order (even with unlearned prereqs or `w = 0`).
   - Active-track continuation: stays in *Linear Algebra* until the learner learns or pins a *Calculus* skill, then switches to *Calculus*.
   - Deterministic graph-track fallback works without AI `tracks`.
   - `mode: "exam"` falls back to exam-priority order.
   - Global FSRS reviews still surface *Linear Algebra* while learning *Calculus*.
   - `sanitizePathPlan` drops invalid IDs, deduplicates, and preserves all unlearned skills.
2. **Updated tests (`tests/exam-plan.test.tsx`, `tests/courses.test.tsx`, `tests/sync-merge.test.ts`)**:
   - `foldSkills` credits unlearned transitive prereqs on passing `lesson` (`good`/`easy`), skips already-learned and `missedDirectly` prereqs, and does not credit on `again`/`hard`.
   - `createCourseSession` allows `learn` and `practice` (single + multi-select) on skills with unlearned prereqs and injects `unlearnedPrereqs` into tutor prompt context.
   - `mergeCourse` 3-way merges `COURSE_PATH_UNIT`.
3. **Static checks**: `tsc --noEmit` (outside `plugins/`), ESLint on all touched/new files.
4. **UI check**: Verify `CoursePathSheet`, unlocked skill cards, `CourseSkillSheet`, Overview, and `/today` on desktop and mobile (360/412 px) — or explicitly list as not visually verified if no browser/device is reachable.
