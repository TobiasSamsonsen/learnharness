# Courses — curriculum → skill map → known

Status: **as built** (2026-10-24, approved by the owner the same day). Fork addition. Where the build differs from the plan text below, the "As built" section at the end says how.

A course turns a curriculum (PDFs, notes, links) into a map of **skills** that
live in the knowledge graph, tracks how many of them you **know**, and computes
the route from where you are to the whole curriculum from what you know now.
Flashcards for a course's skills are a supplement beside the sessions: [cards.md](cards.md).

> **2026-11-07:** the Leitner boxes named in the decisions below were replaced by an
> FSRS understanding model (spec: section 2). Read "box" in the older text as
> "understanding"; section 2 is current.

## Owner decisions (2026-10-24)

| Question | Decision |
|---|---|
| Where skills live | A new **skill** node kind in the graph, in its own ledger (`graph/skills.jsonl`). Skills have `requires` edges to skills and `restsOn` links to propositions. A skill two courses need is ONE node shared by both. |
| Curriculum → skills | A **course-planner agent drafts**, the owner reviews ("ask for changes" re-drafts with feedback), and **Approve** writes it to the graph. |
| What "known" means (stand-in) | **Leitner boxes 0–5** per skill, driven by practice outcomes. Clean solve +1, solved with hints = stay, moved on / gave up → box 1. Due after 1/3/7/16/35 days by box. **Known = box ≥ 3.** Overdue still counts as known until a review is missed. |
| Box timing | A clean solve **promotes only when the skill is due** (box 0 is always due). Misses always reset to box 1. |
| The route | **Computed frontier**, no agent: next up = not-known course skills whose prerequisites are all known. |
| What you already know | **Placement check**: a clean placement solve → box 3 *and* every transitive prerequisite → box 3. A placement miss → box 1. |
| Proposition links | **Planner + derived**: the planner stores links to existing propositions; propositions extracted from a Learn session on a skill rest on it, derived at read time (not stored). |
| Which practice moves boxes | **Course sessions only** (Practice, Review, Placement started from a course). |
| UI | A **Courses section in the sidebar** (above sessions) plus a **course page** `/course/[id]`. Sessions started from a course are labelled with it. |
| Canvas | **Course page only for v1.** The home canvas is unchanged. |

## Owner decisions (2026-10-25 — after the first real lesson)

The first ITGK lesson showed four gaps: no way to finish a lesson (so nothing
unlocked), a placement check nobody found, wrong answer keys, and no teaching
between questions. Decided:

| Question | Decision |
|---|---|
| Who finishes a Learn session | **Both**: the teacher's `finish_lesson` tool (goal demonstrated, or the learner asks) and a **Finish lesson** button on the session's top bar. Either logs it; the first one counts. The session stays open afterwards. |
| What finishing does | The skill becomes **learned** (box ≥ 1). |
| The unlock rule | **Learned unlocks**: a skill is next up once every prerequisite is learned (box ≥ 1). Known (box ≥ 3) stays the progress number, earned by spaced practice and review. |
| Learned, not known | A new **Learning** group (box 1–2) on the course page, with Practice and Learn again. **Practice all** practices this group. |
| The curriculum test | A **quick multiple-choice placement test** (a soft target of about a third of the skill count; the hardest technical skills first, judgment skills last, credited skills never re-asked), offered first after approval ("Find your starting point", with "Start from the beginning"). It replaces the problem-based placement check. |
| Placement grading | **Confidence-weighted**: correct with confidence ≥ 70 → known (box 3) plus every transitive prerequisite; correct but less sure → learned (box 1); wrong or "I don't know" → nothing (never lowers, never counts as learned). **A direct miss beats inferred credit:** a skill missed directly is never credited as someone else's prerequisite, whichever answer came first (owner, 2026-10-25). |
| A miss in practice | Back to box 1 — but a skill at box 0 stays there: a miss never counts as learned (follows from "learned unlocks"). |
| Wrong answer keys | **Solve first**: the quiz schema emits the worked `explanation` before the `options`; the options are built around the answer it reaches. **Then checked before posing** (all three multiple-choice tools): the question's one python block is run (its printed output, when it is an option, must be the key); an optional `verify` program must print the correct label; anything Python did not settle is solved blind by the `checker` role, which never sees the key (`core/answer-check.ts`, `server/question-check.ts`). A checker disagreement refuses once; the same call sent again unchanged goes through. |
| Skills had from another course | **A context check, never a course**: a course skill learned or known on evidence from other courses only is listed under **From another course** with **Quick check** — a short practice session (`mode: "check"`: one problem, two at most, framed in this course's terms; only what differs here is explained). Optional: the skill stays learned/known and unlocks what builds on it. The placement test skips these skills. |
| Finishing any course session | **Every mode finishes**, not only Learn: the agent's `finish_session` (practice, review, context check, placement — when the course section says the work is done, or the learner asks) or the learner's **Finish session** button (top bar; refused over an open question or a live problem). It only marks the session done; a Learn finish still makes the skill learned. Finished sessions show **Finished** with a check in the sidebar, and fold into a collapsed **Finished** group under the course page's Sessions. |
| The skill map's size | The map lives in a **pan/zoom viewport** that opens readable (zoom 0.9, centered on what is due or next up) instead of the whole map shrunk into the column (a 32-skill map's text had shrunk to ~5px). Drag pans, Ctrl/⌘ + wheel zooms (a plain wheel scrolls the page), buttons zoom, fit and **expand** the map to the window. A map that is readable whole shows whole. |
| The skills you know | **In the knowledge graph**, as its second node kind: every held skill (learned or known) drawn as a rounded square in the skill color — solid when known, faint while learning, ringed when due — with arrows from its prerequisite skills and from the propositions it rests on, and one region per course. Clicking one opens its card (state, courses, what it rests on). The snapshot carries them as `skills` (`graphSkillLayer`); the canvas folds them in at fetch (`withSkillLayer`). |
| Short lessons in the graph | **Extract on finish**: a finished Learn session extracts whatever text is left, however little (`extractionDue`); a lesson under the batch budget used to never reach the graph. |
| No teaching between questions | **Gate + prompt**: the teacher's quiz/explain call, and its `ask_user_question` (since 2026-11-05, answered through `send_to_user` or plain text), is refused when no text has reached the learner since their last graded answer (`core/prose-gate.ts`), plus a teaching-prompt rule. |

## 1. Data

### 1.1 Skills ledger — `data/graph/skills.jsonl` (new, append-only)

```ts
interface SkillLine {
  id: string;          // "sk_" + nanoid-like, store-assigned
  name: string;        // short handle, like a node's name ("Chain rule")
  statement: string;   // the checkable ability: "Differentiate a composition f(g(x)) with the chain rule"
  requires: string[];  // skill ids that must be known first
  restsOn: string[];   // proposition ids (n_…) — the planner's stored links
  createdAt: string;
}
```

Same discipline as `nodes.jsonl`. The **first line for an id defines**
name/statement/createdAt. Later lines for the same id are **link-appends**:
their `requires` and `restsOn` union in (a second course reusing a skill can add
edges). A line with `reworded: true` also replaces name/statement, the last one
winning — the planner re-words a reused skill in the course language when it is in another. Readers merge by id. References to dead propositions (graph deletion)
or unknown skills are dropped at read time, never rewritten.

- `GraphStore` port gains `readSkills(): Skill[]` and `appendSkills(lines)`.
  `src/store/graph.ts` implements both. `LEDGER_FILES.skills` is added to
  `config.ts`. No graph format bump: an existing file doesn't change shape, and
  older builds ignore the new file.
- **Writer:** the course-approval seam (`approveCourse`) is the skills ledger's
  ONLY writer. The extraction pipeline stays the sole writer of
  nodes/chains/coverage. `architecture.md` records this as the ledger's owner.

### 1.2 Course store — `data/courses/<courseId>.json` (new; `CourseStore` port, sole writer `src/store/courses.ts`)

```ts
interface CourseRecord {
  id: string;                 // "course_" + random
  title: string;
  createdAt: string; updatedAt: string;
  version?: number;           // schema stamp, same lazy-v1 rule as chats
  status: "new" | "drafting" | "draft" | "active" | "error";
  skills: string[];           // the APPROVED skill set (sk_ ids); [] until first approval
  draft?: CourseDraft;        // the pending planner output (cleared on approve)
  language?: "en" | "nb";     // the course's language (stamped from the default at creation; absent = the current default)
  error?: string;             // last drafting failure
  drafts?: CourseDraftUsage[];// planner usage log (money channel, like extractions)
}
interface CourseDraft {
  createdAt: string;
  summary: string;            // the planner's short prose: approach, what it reused
  feedback?: string;          // the owner's change request this draft answered
  skills: DraftSkill[];
}
interface DraftSkill {
  key: string;                // draft-local "s1", "s2", …
  reuse?: string;             // an EXISTING sk_ id this IS (identity judgment, like the auditor's link)
  name: string; statement: string;
  requires: string[];         // other draft keys
  restsOn: string[];          // existing proposition ids
  cite?: string;              // where in the curriculum ("Ch. 3, p. 41")
}
```

- **Approve** turns the draft into ledger lines. A new skill gets a fresh
  `sk_` id. A `reuse` skill is link-appended with any new edges. The course's
  `skills` becomes the draft's resolved id set, and status becomes `active`.
  Approval **validates**: requires form a DAG and stay inside the course's
  skill set, restsOn ids exist, and reuse ids exist.
- **Re-planning after approval:** add more material or ask for changes →
  Draft again → Approve again. Approval replaces the course's `skills`. Skills
  dropped from a course stay in the graph (shared, and their history keeps).
- **Materials:** the existing `materialStore`, keyed by the course id
  (`data/materials/course_…/`). Profiling is unchanged (`src/server/materials.ts`
  seams take an owner id instead of assuming a chat).
- **Delete course:** removes the record and its materials. Skills stay in the
  graph. Sessions stay, and their course label falls back to plain sessions.

### 1.3 Chat record — `course?` link (contracts/chat.ts)

```ts
course?: { courseId: string; mode: "learn" | "practice" | "review" | "placement"; skillIds: string[] };
```

Stamped at creation by the course-session route and never changed afterwards.
`learn` = a teach session aimed at one skill. The other three are practice
sessions.

### 1.4 Practice `problem` tool — optional `skills`

Present **only when the session has a course**: `skills?: string[]`, the skill
id(s) the problem tests. They are checked against the session's skill set
(rejected otherwise) and normalised from names to ids, like `target`. They are
stored in the tool call's arguments, so the record carries the evidence and
nothing is stored anywhere else.

## 2. Understanding — `src/core/mastery.ts` (pure, browser-safe, derived on read)

Every skill has an **FSRS-6 memory state** (difficulty, stability) folded from the
course sessions' evidence in time order, using the pure model of the `ts-fsrs`
package with its default parameters, no learning steps and no fuzz. Stability *S*
is the number of days for recall to fall from 100% to 90%; retrievability *R(t, S)*
is the chance of recall `t` days after the last review. Background:
<https://github.com/open-spaced-repetition/awesome-fsrs/wiki/ABC-of-FSRS>.

**Events** (`skillEventsOf`, per course chat):
- practice / review → every concluded problem with `skills` → `{ skillId, at: conclude timestamp, outcome, grade? }`; `grade` is the grader's per-skill grade from the `conclude` RESULT's `details.grades` (`concludeGradesOf`; records from before the grader keep the tutor's own `grades` argument);
- Learn → its finish (`sessionFinishOf`: a clean `finish_lesson` call, or a `lesson-finished` marker from before 2026-11-13, the first one) → `finished`, with the grader's grade of the final problem when the finish result carries one (see "The final problem" below);
- placement test → every answered placement `probe` (its `skill` arg + the answer's `correct`/`confidence`/`dontKnow`) → `placementKnown` / `placementUnsure` / `placementMiss`;
- legacy placement checks (problems, before 2026-10-25) keep `placement: true`.

**Grades** are the Anki scale, least to most learned: `again`, `hard`, `good`, `easy`.
A separate **grader** model grades each tagged skill of a problem (owner, 2026-11-09: the tutor
graded a hint-assisted, 30%-confident review `good`). When a `conclude` succeeds in a course
session, the practice agent's `afterToolCall` hook (`src/agent/practice-grade.ts`) slices the
problem out of the live turn (pose to conclusion: statement, committed solution, the learner's
work with stated confidence, tutor replies, sketch read-backs, the tutor's own conclusion;
`src/core/practice-grading.ts`), runs the `grader` role (strong slot, Settings override;
`src/agent/subagents/grader.ts`, whose owner-approved rubric is code, not an editable fragment)
and writes the grades into the result's `details`. The tutor no longer grades: `conclude` has no
`grades` field and drops one sent anyway. A skill the grader skipped gets the cautious default
(a solve counts as `hard`, other outcomes keep their own default).
A record without grader grades (older chats) takes the tutor's own, then the outcome's default.

**When the grader fails (owner, 2026-11-13).** A grader slot out of credit once left nine
problems ungraded with nothing on screen. Now (`src/server/practice-grade.ts`):

- **Fallback.** If the grader's model is missing, errors or passes its 120 s limit, the
  session's own model grades once with a 60 s limit (`gradeWithFallback`). No second attempt
  when the session already runs on the grader's model, and none when the learner stopped the turn.
- **What is stored**, beside `grades` in the conclude result's `details`: `gradedBy: "session"`
  only when the fallback graded, and `gradeError`, a short readable reason for the grader's
  failure ("out of credit (Google)", `core/grade-failure.ts`), kept when the fallback graded and
  when nothing did. With nothing graded `grades` is `[]` and the cautious default applies.
- **The concluded card** shows nothing new when the grader worked; "Graded by the session's
  model. The grader failed: …" after a fallback; and "Not graded. The grader failed: …. A
  cautious default grade applies." with a **Grade again** button when nothing graded (an older
  ungraded problem shows the same line without a reason).
- **Grade again** (`POST /api/chats/[id]/regrade { toolCallId }`, `regradeConcludedProblem`)
  grades the stored problem with the same fallback and writes the grades into that conclude
  result. It is refused (409) while a turn or a compaction runs in the chat, since their saves
  replace the whole message list; a grading that fails again leaves the record unchanged and
  the reason shows under the button. On success it emits `record-changed` and
  `courses-changed`. This is the only place an earlier message is edited; docs/sync.md has the
  merge rule that goes with it.

Each event is one FSRS review:

| Event | Grade |
|---|---|
| tutor's `grade` | as given |
| `finished` | the final problem's grade; hard when a grading ran and left none; good for a finish from before the final problem |
| `solved` (no grade) | good |
| `solvedWithHints` (no grade) | hard |
| `movedOn` / `surrendered` / `taught` (no grade) | again — on a skill never learned: ignored, a miss never counts as learned |
| `dismissed` | ignored |
| `placementKnown` (strong answer, confidence ≥ 90; 70 until 2026-12-27) | the skill easy, then seeded to ≥ 40 days of stability (`PLACEMENT_SEED_DAYS`, understanding ≈ 6.3: known at once); every transitive `requires` good, seeded to ≥ 7 days (`PREREQUISITE_SEED_DAYS`, ≈ 3.5: learning; 20 days until 2026-11-16, shortened so an inferred prerequisite is confirmed by practice within a week), except a skill with a `placementMiss` of its own |
| `placementGood` (strong answer, less sure than 90) | good, seeded to ≥ 12 days (`PLACEMENT_GOOD_SEED_DAYS`): learned, its lesson skipped, and back for practice; credits `requires` like `placementKnown` |
| `placementUnsure` (weak answer; without a grader: correct, < 70) | hard |
| `placementMiss` (wrong / I don't know) | nothing; blocks its inferred credit (any order) |
| legacy placement: solved / with hints / miss | as `placementKnown` / hard / nothing |

A review at the same moment as the last adds no stability (no credit for drilling);
a review once recall has faded grows it more. `taught` is the outcome for a problem
where the tutor showed the correction and taught the point itself.

**The final problem (owner, 2026-11-13).** Finishing a lesson used to count as `good` whatever
happened in it, and the first practice afterwards mostly needed hints. A course Learn session now
ends with ONE unaided problem (`core/final-problem.ts`):

- **Form.** The teacher poses it with `explain` and `type: "final"`: always free-form (writing or
  a sketch, no options), whatever the Quizzing setting. A multiple-choice lesson keeps `quiz` for
  its checks and gets `explain` for the final problem alone (`ExplainScope` in `agent/tools.ts`).
  The dock labels it "Final problem", shows "No hints. Sets your first rating." and has an
  "I don't know" button. It arrives open, never behind the reveal.
- **The finish gate.** `finish_lesson` is refused until a final problem has been answered since
  the last finish attempt, and when the answer was "I don't know" (`finishGateProblem`, chained
  with the teacher's other gates and under the same refusal cap).
- **The grade.** When `finish_lesson` goes through, the teacher's `afterToolCall` hook
  (`agent/lesson-grade.ts`) has the practice grader, with its fallback, rate the final problem
  for the lesson's skill from the final problem to the finish call. The grade rides the finish
  result's `details.grades`, like a conclude's, and is the skill's first rating. `again` turns
  the finish into an error result ("NOT FINISHED"): the transcript holds no clean finish, the
  skill stays not learned, and the teacher repairs the gap and poses a new final problem. A
  grading that fails altogether lets the finish stand; the fold counts it as `hard`.
  Hint-button hints taken on the lesson's earlier checks (not steered answers, not the tutor's own
  repairs) ride after the final problem's lines as a labelled block (`lessonHintsBlock` in
  `core/final-problem.ts`, owner 2026-11-19); the grader sizes them and the usual cap applies
  (nudge: Good at most, carry: Hard at most), never down to `again`.
  The page each hint was written from (kept under `sketches/<chat>/hint-pages/`, on the device that
  gave the hint only) rides the hinted answer to the tutor as images under sketch-shaped labels
  (`hintPageId` in `core/sketch.ts`, `toLlmMessages`'s `hintPages` resolver) until the tutor has
  recorded them with `read_sketch`; a hint-page read never ends the turn and has no card, and its
  reading is added to that hint's line in the grader's block. Practice hints work the same way
  (owner, 2026-11-19): a `practice-hint` marker's page rides the marker's message, and the reading
  is added to its `HINT BY BUTTON` line (`renderProblemSpan`).
- **The Finish lesson button** no longer finishes a Learn session. It appends a `lesson-finished`
  marker with `details.request: true` ("Finish requested · final problem next") whose text tells
  the teacher to pose the final problem at once. `sessionFinishOf` skips request markers; a Learn
  marker from before this change has no `request` and still counts as the finish it was. Every
  other course session's Finish button is unchanged.

**Understanding (0–10, what the learner sees)** = `ln(1 + S) / ln(1 + 365) × 10`: how long
the skill lasts, a year being 10 (S = 1 day: 1.2, 8: 3.7, 30: 5.8, 100: 7.8). It does not
fall as days pass. **Needs review** = retrievability now below 90% (`DESIRED_RETENTION`),
i.e. one stability after the last review. **Learned** = has a memory state (a review
happened); it unlocks what builds on it. **Known** = understanding ≥ 6
(`KNOWN_UNDERSTANDING`, about a month of memory). The skill count "x/y known" counts
the known skills. **Course progress %** (owner, 2026-11-08) is the average of each skill's
`knownShare` = understanding / 6, capped at 1 (`courseProgressPercent`), so a known skill is
100%, an inferred prerequisite (5.2) is 87%, and the 0–10 depth above the line adds nothing to
coverage. The skill rows keep the 0–10 score with a "lasts about …" note (`lastsLabel`: the
stability behind the number).

**Views (pure functions of skills + states + now):** `review` = learned and needs
review, in topological order (the review queue's ordering, cap and mix are a later
step). `nextUp` = not learned with every `requires` learned, in topological order.
`learning` = learned, not known. `locked` = not learned with some prerequisite not
learned, listing which. `known`. `contextCheck` = learned, but this course has no
evidence on it (`inCourseEvidence`: a fold of the course's own events — inferred
placement credit included — plus any skill its sessions touched); it also stays in
`known`/`learning`.

Nothing is stored. The course API computes the fold from chat records on read,
in line with the graph's "derive, don't store" rule.

**Review sessions (2026-11-07).** A Review session is not every due skill: `pickReviewSkills`
(core/mastery.ts) takes at most `REVIEW_SESSION_SIZE` = 6 of the skills that need review: the
four with the lowest understanding, the one not practiced for the longest of the rest, and one
morale skill (the highest understanding of what is left). With six or fewer, all of them. They
are posed morale first, then weakest to strongest, and the unpicked ones stay due for the next
session (`CourseView.reviewBatch` is how many the next one takes). The prompt
(`coursePromptSection`) says the listed skills ARE the session, and that every skill is tested
in the listed order; a problem may group several skills at a higher difficulty.

**Retest what I know (owner, 2026-11-16).** A button on the course page (shown once any skill is learned
and `plan.retestCount` > 0) starts a placement test on only what is not learned or needs review, so a
learner who comes back after months, or just before the exam, does not re-answer what they still hold.
The credit rules are the placement test's (confidence 70 or more renews the skill and its prerequisites)
with one change: a wrong answer or "I don't know" on a skill learned before is a `retestMiss`, folded as
an `again` (a lapse: the memory shortens and the skill returns to review); on a skill never learned the
fold ignores the `again`, so a miss still changes nothing. A skill missed in a retest also blocks
inferred prerequisite credit, like a direct placement miss.

**Missed problems (owner, 2026-11-16).** A course practice, review or check problem concluded as
`surrendered`, `movedOn`, `taught` or `solvedWithHints` is a miss (a dismissed one is not). Misses are
derived from the chats (`core/missed-problems.ts`, nothing stored): a miss is open until a LATER problem
that covers every one of its skills is concluded `solved`. A practice or review session tells the tutor
about the open misses that share a skill with it (the "MISSED EARLIER" block of `coursePromptSection`,
newest first, at most 6) and asks for a VARIANT of each: same idea and difficulty, a fresh surface, never the
original, counted as one of the session's problems. The course page lists the open misses (`CourseView.missed`,
at most 20) under Due for review, each with **Retry as new variant**, which starts a practice session on
that problem's skills.

**Exam-aware review (owner, 2026-11-16).** With an upcoming exam date, a learned skill also needs
review when it is fine today but its projected recall on exam day is below 90%
(`fadesBefore`, `partitionSkills(…, examAt)`; `SkillPartition.fading` lists those, and the Next up
box and the Due for review heading say "N fading before the exam"). The skill's own view still
says recall is fine today. In the session pick, the four "weakest" slots take the highest
`examReviewScore` = exam weight (`readinessWeight`: priority shrunk by the past-exam count, so a
priority-0 skill sinks without vanishing) × (1 − projected recall on exam day); the stalest and
morale slots are unchanged. A course with no exam date, or one whose exam has passed, behaves as
above.

**Difficulty (2026-11-07, core/difficulty.ts).** Every practice-kind session carries
`ChatSettings.difficulty` (default Short; the general default `GeneralSettings.difficulty`
(Settings → Learning → Practice) stamps new sessions; the pill in the composer edge changes it): Short 1 skill ~3 min, Medium 2
skills ~6, Long 3-4 ~12, Exam 4-6 ~20 and exam-level (calibrated to past exams in the course
sources when there are any). The level's skill cap is enforced by the `problem` tool; minutes
and "size by the work, not only the skill count" are prompt-only (`<difficulty>` section,
practice agent only). Practice prompt fragment added: `30-short-sessions.md` (short feedback, the tutor decides when to show the
correction and teach it, ending as `taught`, at most one retest after a taught problem).
A concluded problem that ended taught / moved on / surrendered shows a "Learn <skill>" button
per again-graded skill: it opens a Learn session on that skill, and Next problem continues
the review on return.

**Rating change after a problem (owner, 2026-11-13).** A concluded course practice, review or check
problem shows under its card how it moved its skills: "Product rule: understanding 3.1 → 4.2 · review in 5
days". `GET /api/chats/[id]/rating-changes` (`ratingChanges` in `src/server/courses.ts`) folds every
course's evidence before each problem of the session and with it (the same `foldSkills` the course page
reads), one request per chat for all its cards; `components/rating-change.tsx` asks again when a turn
settles, since the problem is only in the record by then. Nothing is stored.

**The lesson's result (owner, 2026-11-13).** What the teacher says it showed when it finishes a lesson (the
`summary` argument of the clean `finish_lesson` call, `finishSummaryOf` in `core/course-session.ts`) used to
be read by nothing. It is now the skill's **lesson note**, derived from the transcript on read (nothing is
stored): the skill's detail on the course page shows it with a link to the lesson
(`CourseSkillView.lessonNote`, the newest finished lesson wins), and the context marker of a later Practice,
Review or Check session lists it under the skill ("note from its last lesson: …") as the tutor's opening
reminder.

**Endings (owner, 2026-12-22).** Every finished course session has an ending (`GET /api/chats/[id]/session-result`,
`sessionResult` in `server/courses.ts`, `components/session-ending.tsx`): a page that opens when the session finishes in
front of the learner, once the tutor's last turn has settled and no result or solution is still on show, and the same
content as a card under the finish divider. It shows the tutor's summary, each skill's understanding before and after,
when it comes up for review, how the problems ended, and for a placement test what is solid, not yet and not tested. One
main button leads on: after a lesson the next lesson, after anything else the reviews still due in the course, then the
next lesson, then the course page. Opening an old finished session shows the conversation. Free sessions have no ending.

**Sources before the plan (owner, 2026-11-13, `core/sources-gate.ts`).** In 22 tablet chats the tutor
searched the course's sources once, and only after the learner asked for the full syllabus. In a course
Learn session whose tutor has `material_search`, `plan_init` is now refused until a lookup
(`material_search` or `material_read`) has succeeded, and the FIRST plan must carry a `sources` field
saying what the lookup showed and what the plan uses (a later rewrite of the map does not need it again).
Same refusal cap as the other teacher gates (3 per run), and the planning prompt says the same.

**The recall opener and a mixed Practice all (owner, 2026-11-13).** A Learn session whose skill has learned
prerequisites opens its teaching (after the plan, before the first step) with one or two short free-form
questions on them: `explain` with `type: "recall"` and `skill` (a learned prerequisite of the lesson's skill,
validated; none learned = no opener, and the tool refuses the type). No hints, they arrive open, and the dock
labels them "Recall". The grader rates each when the lesson finishes (`recallOpenersOf` in
`core/final-problem.ts`, graded in `agent/lesson-grade.ts` only on a finish that goes through) and the grades ride
the finish result as `details.openers`; the fold reads each as a `solved` review of its skill at the finish time
(`skillEventsOf`), so a good answer strengthens that skill's memory and a miss brings its review forward. A
grading that fails adds nothing. "Practice all" poses the learning skills in a shuffled order (`shuffled`), so
the session interleaves them; the context marker says "in a mixed order".

**Course folders (owner, 2026-11-14, `core/course-folders.ts`).** The sidebar can separate courses by year or
semester. A folder is a NAME on each course (`CourseRecord.folder`, 1 to 60 characters, one level), not a
registry: it exists while a course is in it, you make one by moving a course into "New folder…", and an emptied
folder is gone. Because it is a course field it syncs per field like the title (`docs/sync.md`), so an older
build cannot wipe it. Names match case-insensitively and a new name takes the spelling an existing folder has.
The order depends on the names alone, never on activity: courses with no folder first, by name; then folders,
HIGHEST name first (name them "2026-2 Høst", "2026-1 Vår" so the newest is on top; numbers compare as numbers);
courses by name inside a folder. `PATCH /api/courses/[id]` takes `folder` (null or blank takes the course out);
`POST /api/courses/folders` renames a folder (every course in it moves, merging into a folder of the new name)
or removes it (its courses leave it; none is deleted).

**Retry on another model (owner, 2026-11-13, `core/turn-fallback.ts`).** When a turn fails with a recognised
provider failure, the banner offers "Retry on <Cheap slot model>" beside Retry: one press moves THIS session
to that model (its other settings kept) and retries. It is never automatic, and only between API-key models:
a subscription session (Claude Code, ChatGPT, Copilot, ...) gets no button and a subscription is never the
target, so the rule that subscriptions do not fall back stays. The target must have a key and differ from the
model that failed.

**Exam date, weights and Today (owner, 2026-11-13, `core/exam-plan.ts`).** A course may carry an
exam date and a weight per skill, so the learner spends the time left on what the exams use:

- **Stored** on the course record: `examDate` ("YYYY-MM-DD"), `skillWeights` (skill id → `{w: 0-3,
  reason?, by: "model" | "learner"}`), and the weighing pass's `weightsSummary`, `weightsAt`,
  `weightsError`. A skill without a weight counts as 1, so a course with no weights behaves exactly as
  before. Weights belong to the course, not the skill (a skill two courses share is weighed in each).
- **Weigh by exams** (`agent/subagents/exam-weigher.ts`, role `coursePlanner`, started by
  `POST /api/courses/[id]/weigh`, runs in the background like drafting): one pass over the sources (past
  exams first, then exam-preparation sets, then the syllabus; it reads them with the lookup tools) and
  the approved skill list; every skill gets 0 (never examined), 1 (sometimes, or unknown), 2 (several
  exams) or 3 (nearly every exam) with a one-line reason, and the summary says when no past exams were
  found. The submit check refuses a missing, repeated or unknown skill. A re-weigh keeps every weight the
  learner set by hand (`mergeModelWeights`). The skill map itself is never touched.
- **Priority.** A skill's priority is the highest weight among itself and everything it unlocks, so
  the prerequisites of heavily examined skills come first. **Next up** is ordered by priority (ties keep
  the topological order). A next-up skill with priority 0 (not examined, and nothing examined builds on
  it) moves to a collapsed **Not examined** group; it can still be learned.
- **Countdown and forecast.** With an exam date the page shows the days left, the skills left (Next up
  and Locked, not examined ones left out), the lessons a day they need, and the recent pace: Learn
  finishes over the last 14 days (fewer, at least 3, while the course is young). "On track" when the pace
  covers the need, "behind" when not. The exam day itself is not a study day.
- **Exam readiness (owner, 2026-11-14, `examReadiness` in `core/exam-plan.ts`).** One percent for how ready the learner is
  for the exam, shown on the exam card of a course that has been weighed (a weighing pass ran: a hand edit does not
  count; before that the card says "Weigh by exams to get a readiness score"). Each skill's credit (understanding over
  6, capped at 1, as in the course percent) is weighted by how likely the skill is to matter on the next exam:
  `(frequency × exams + 1) / (exams + 2)`, where the frequency is assumed from the skill's **priority** (3 every exam,
  2 half of them, 1 a fifth, 0 none: `READINESS_FREQUENCY`) and *exams* is the number of past exams the weighing found
  (`pastExams`, stored with the weights and synced in the same unit; a weighing from before it was recorded assumes 3
  and says "assuming 3 past exams" until Weigh again). Priority already counts what a skill unlocks, so a prerequisite
  no exam asks about directly (the product rule) weighs like the skills built on it. Fewer exams leave the rarely tested
  skills more of the score (two exams: about 41% in Matte 1; five: about 8% in Kyb Intro), a higher priority always
  weighs more, and 100% needs every skill, never-tested ones included. The **tick** on the bar is the score if every
  priority 2-3 skill were known and nothing else (ADE 75%, Kyb Intro 92%, Matte 1 59%); the 80/20 idea is an outcome of
  the weights, not a fixed split, because the foundation and the most tested skills are 52-84% of a course's skills.
- **What readiness rests on (owner, 2026-12-27, `EVIDENCE_CAP` in `core/mastery.ts`).** A skill's credit is held to the best
  thing the learner has shown on it, from any course: credited only through a harder skill 25%, a quiz answer (placement, a
  lesson's opener) 50%, a lesson or a problem solved with hints or graded hard 75%, a problem solved alone (practice, review
  or an exam task, graded good or easy) 100%. A lesson's final problem is part of the lesson. The caps touch only this
  score, not a skill's understanding or its reviews. Under the score the card counts the skills by kind, and names the
  newest old exam that was taken whole. The automatic switch to Exam priority reads the same, stricter score.
  While a course is in Exam priority, a notice at the top of Today and of the course page says so, with **Use my path**
  (`components/exam-mode-notice.tsx`; owner, 2026-12-27): with the readiness when the app switched, "You turned it on" when
  the learner did. It cannot be dismissed; it goes when the order is My path again.
- **Today.** Reviews due, then enough lessons to hold the pace (1 to 6; 1 without an exam date), taken
  from the ordered Next up. No new lessons on the day of the exam, and once it is over the course leaves Today and the
  week's plan (its own page still offers the reviews). Lessons finished today count against today's quota instead of pulling replacements
  into the list, and stay struck through below the remaining items (as does Review once due/fading reviews are
  cleared today) on both the course page and the Schedule page.
- **Course tabs (owner, 2026-12-27).** Skills, Progress, Cards, Exams, Notes and materials: the lower row of the course
  page's header, in view at every width (`components/course/course-tabs.tsx`, also used by the loading template). On a phone
  all five fit without swiping: the last is "Notes", and open missed problems are a dot on Progress. Path, List and Map are
  at the right end from 640 px, and right above the skills on a phone.
- **Schedule (owner, 2026-12-22).** The start screen (`/`, `components/schedule-page.tsx`), with two tabs. **Today** has the
  Continue card, the day's rows (soonest exam first), the ask box and Coming up; the count in the navigation is the
  things left to do, a course's reviews counting as one. **This week** (`/?view=week`; `/schedule` leads there) shows
  Monday to Sunday (`core/schedule.ts`, `todayOverview().week`): done on the days behind, due and planned on the days
  ahead, exams, and one card per course with skills known, pace, on track or behind, and Get ahead. Future lessons are
  a projection of the learning order at the course's pace; future reviews are the skills whose review falls on that
  day. A planned lesson can be started early. Both tabs read `GET /api/schedule`.
- **What the teacher is told (owner, 2026-11-14).** The course's sessions get one line from the exam date in the
  `<lesson_length>` section, "The learner's exam: 14 Dec 2026, 30 days left. Use it to judge how much to cover and what to
  cut" (plus "but keep the usual depth unless he asks to move faster" for a lesson without a limit); "tomorrow" or "today" near the
  day; nothing without a date or after the exam; read fresh every turn (`examWhen`, `lessonLengthSection`). The old free-text time note is no longer
  edited or read; its stored field and sync stay.
- **By hand.** `PATCH /api/courses/[id]` takes `examDate` (null clears) and `weights` ({skill id: 0-3 |
  null}); a skill's detail panel has 0-3 buttons and Reset. The sync merges `examDate` per field and the
  weights, their summary, time and failure as one unit (`COURSE_WEIGHTS_UNIT`).

**Derived proposition links:** a skill's propositions = stored `restsOn` ∪ every
proposition whose provenance includes a chat with `course.mode === "learn"` and
that skill in `skillIds`.

## 3. The course-planner agent — `src/agent/subagents/course-planner.ts`

- New model role **`coursePlanner`**. It gets a row in Settings → per-role
  models, and the default chain falls back to the strong slot like the others.
- Built on `runSubmitAgent`, with extra read tools: the material lookup tools
  (keyed to the course), and graph exploration over propositions and **skills**
  (the auditor's `find`/`list_propositions`, plus a new `list_skills`).
- Input: course title, every material profile, the existing skills
  (id/name/statement), and on a re-draft the previous draft plus the owner's
  feedback.
- Doctrine (new prompt fragment `prompts/course-planner/`): every skill is
  **specific and checkable**, i.e. a practice problem can test it. One skill is
  one ability, and every target the curriculum states is covered. `requires`
  only where truly needed. **Reuse** an existing skill when it is the same
  ability; prefer a duplicate over a wrong merge (the auditor's rule). Link
  `restsOn` only to existing propositions that are genuinely the facts the skill
  uses. Cite the curriculum.
- Submit validation (an error result lets the agent retry): unique keys, valid
  references, acyclic, and every curriculum material referenced at least once.
- Runs in the background like material profiling: waits for profiles, sets
  status `drafting` → `draft` / `error`, logs usage into `drafts`, and emits
  `courses-changed`.

## 4. Sessions from a course

`POST /api/courses/[id]/sessions { mode, skillId?, skillIds?, lessonMinutes? }` creates the chat with the
`course` link and a **course-context marker** as message[0] (same mechanism as
the graph-context marker). The marker lists the session's skills (statement,
box, due) and their propositions with the chains among them. A generated first
learner message starts the turn, and the client navigates to `/chat/<id>`.

**Practice on a chosen set (owner, 2026-11-14).** Practice takes one `skillId`, a `skillIds` list, or neither (then every
skill being learned, mixed). A list may hold any learned skill (known ones too: practice keeps them sharp, and a miss
lowers them as in any practice) or next-up skill; it is deduped, mixed, and refused when empty (400), when a skill is
not in the course (400), when a skill is locked (409: learn what it builds on first), or in any mode but practice (400).
A long set titles the session with three names and "+n more".

| Mode | Kind | Skills in context | First message |
|---|---|---|---|
| Learn (one skill) | teach | the skill; its prerequisites as known background | "I want to learn to: <statement>" |
| Practice (one skill, or all of Learning) | practice | the chosen skill(s) | "Practice: <names>" |
| Review | practice | the due skills | "Review my due skills" |
| Placement test | conversation — the placement tester (`createPlacementAgent`) | all course skills except those had from another course | "Placement test for <course>" |
| Retest (a placement test with `retest: true` on the session link, 2026-11-16) | the same placement tester, with a retest paragraph in its course section | skills not learned yet, and learned skills that need review (due now or fading before the exam): `retestSkills` | "Retest for <course>: only what I have not learned or need to review" |
| Context check (one skill had from another course) | practice | the skill | "I already know this from another course — check that I can use it in <course>: <statement>" |

- **Course materials serve every course session.** `materialsForTurn` adds the
  course's materials (profiles plus lookup tools) beside the lesson's own.
- **A per-turn course section** (like the materials section) is added to the
  practice agent's system prompt. It explains skill tagging, and for
  placement: one problem per skill, start from the most advanced skills, and
  skip a skill once a dependent has been cleanly solved (prerequisites are
  credited), with only that problem's skills tagged.
- Titles: "Learn: <skill>", "Practice: …", "Review: <course>", "Placement: <course>".
- **Finishing a Learn session** (2026-10-25, changed 2026-11-13): the teacher's
  `finish_lesson` (`agent/tools/course.ts`, teacher phase of course Learn
  sessions only) after an answered final problem; it renders the "Lesson
  finished · <skill> learned" divider and the top bar's button turns into
  "Finished". The learner's `{ type: "finish" }` input event (400 outside a
  course session, when already finished, or over an open question) is, in a
  Learn session, a request for the final problem (section 2).
- **The placement tester** (2026-10-25): its own prompt directory
  (`prompts/placement/`, plus the shared voice, accuracy, question craft,
  confidence and formatting fragments — no teaching base) and a registry of
  `probe` (the multiple-choice quiz with a leading, validated `skill`) +
  `ask_user_question`. It keeps the `probe` name so the question dock
  renders it unchanged. No graph extraction runs on placement sessions.

## 5. API (thin route handlers → `src/server/courses.ts`)

- `GET/POST /api/courses`: list (with % known) / create (`{ title }`).
- `GET/PATCH/DELETE /api/courses/[id]`: record + progress view (boxes, due, next up / locked / known, per-skill propositions) / rename / delete.
- `POST /api/courses/[id]/draft { feedback? }`: start (re)drafting.
- `POST /api/courses/[id]/approve`: approve the current draft.
- `/api/courses/[id]/materials` (+ `/[materialId]`): same contract as the chat materials routes.
- `POST /api/courses/[id]/sessions`: see §4.
- `GET /api/graph` also carries the skills layer (`skills`: held skills, their arrows, one region per course).
- New server event **`courses-changed`** (course record changed, or a course chat's turn settled) → the sidebar and course page refetch.

## 6. UI

- **Opening a course (owner, 2026-12-25).** A template of the page (`components/course/course-opening.tsx`: its frame, the
  course's name, quiet shapes) stands as soon as the course is pressed, and the course takes its place when the server has read
  it (`course-screen.tsx`). The server sends the template before it reads the course. The slow part of a first read, the
  vocabulary of the course's sessions, is read ahead after a start and after each session (`warmCourseVocabulary`).

- **Opening the Courses page (owner, 2026-12-27).** The page itself is fetched ahead by its navigation link and the list is read
  once the first page is idle (`components/course/course-list.ts`, one copy shared with the Sessions page), so a press shows
  the rows at once and reads them anew behind them. Pressed before that, it shows its title and quiet shapes.

- **Sidebar → Courses** (above sessions): one row per course with its title and a meta line, plus
  "+ New course". The new-course row creates "Untitled course" and
  opens its page. Session rows from a course show the course name as a small
  label.
  - **Folders (owner, 2026-11-14).** The list is courses with no folder (by name), then one collapsible header per
    folder ("2026-2 Høst · 3", highest name first), its courses by name. The whole section collapses too
    ("Courses · 7"); open or closed is remembered per device in `localStorage` (`lh:courses-open`,
    `lh:courses-closed-folders`), not synced. A course moves through **Folder** — the third swipe action, or the
    right-click / long-press menu (Rename, Folder, Delete…) that mouse and stylus now have too: the list holds the
    folders in use (✓ the current one), "No folder", and "New folder…" (a name box; names sort, so "2026-2 Høst"
    sits above "2026-1 Vår"). A folder header's right-click / long-press menu has **Rename folder** (merges into a
    folder of the new name) and **Remove folder** (its courses leave it; none is deleted). With a mouse, dragging a
    course onto a folder header moves it, onto the "Courses" header takes it out (fine pointers only, so it never
    meets the touch swipe). The list scrolls in a box capped at 35% of the window height, so the sessions keep
    their room. The sidebar's "Search sessions…" also filters courses by title or folder name, opening every folder
    with a match.
  - **The meta line (owner, 2026-11-14)** has three left-aligned columns: the progress percent, the days to the
    exam ("12 d", "today", "passed"; the column stays empty without an exam date, so the percent and the days line up
    from row to row), then "4 due", which is left out at 0. While the skill map drafts the line reads "drafting…";
    a draft waiting for review or a failed draft keeps its own words; a course with no skill map shows no line.
  - The session list puts finished sessions (✓) in a collapsed "Finished · N" group at its bottom
    (`lh:finished-open`, per device); searching opens it.
- **`/course/[id]`**:
  - Header: the editable title, *n/m known* and the **Review (n)** button. The title is large (30 px) and never clips (`components/fit-title-input.tsx`): it shrinks to fit its width down to 16 px, and only a title still too long there wraps, onto up to three lines.
  - **Course settings (owner, 2026-11-14)** — one closed line under the header (`components/course-settings.tsx`) holding
    what is set up rarely: the lesson length, the curriculum (Sources, language, **Draft / Re-draft skill map**), the exam
    date with **Clear** and **Weigh again** (with what the last weighing found, as one line cut at the edge; a mouse hover shows all of it, a touch screen does not), and the **Placement test**. It
    opens by itself while the skill map is missing, drafting, failed or waiting for review, since the curriculum
    controls are then the whole page. The old time note field is gone (the teacher gets the exam date and the days
    left from the exam date instead).
  - **Next up and Exam, side by side** (`components/exam-plan.tsx`): Next up on the left: the review due, **Learn today** (the lessons that hold the pace), **More to learn** (the next four skills by exam priority, each with its own Learn button, so a bulk session starts without opening a row) and, with several skills being learned, a **Practice · n learning** row; left out when there is nothing to do, the exam card on the right: the days left as one big figure ("30 d",
    "today", "passed") with the date, the exam readiness score (below: the percent, a bar with a tick where the foundation and the
    most tested skills end, and "based on 3 past exams"), the skills left, the forecast, and — once weighed — one line, "Skills weighed
    by exam importance." Without an exam date the card holds the date field; before the course is weighed it holds
    **Weigh by exams**.
  - Right after approval, while the course has no sessions: **Find your starting point** — Take the placement test / Start from the beginning (the skip is remembered per browser).
  - Curriculum: the existing Sources control (materials-control) bound to the course, plus **Draft skill map**.
  - Draft state: the draft's summary, its skills (reused ones marked, with citations and prerequisites), a feedback box with **Ask for changes**, and **Approve**.
  - **Active state: the overview and one list (owner, 2026-11-14).** Below Today and Exam:
    - **Understanding · p%** — one bar of the skills spread over four bands (not learned, under 3, 3 to 6, 6 and up) with each
      band's count printed on its segment, the bands as labelled chips, and "n due of m". A band narrows the list to the matching skills.
    - **Reviews due** — its own box right below: four equal columns of when reviews fall due (Now, Today, This week, Later), each with its count and a thin bar sized to the biggest. A bucket narrows the list to the matching skills,
      weakest first, with a clearable "Showing" chip; clearing it brings the groups back.
    - **Skills · n** with a **Choose skills** button and a **Map** button. **Choose skills** turns every learned or next-up
      row into a tick box (a tap ticks instead of opening; locked skills cannot be ticked) and shows a bar at the bottom
      of the window, "3 skills chosen · Cancel · Practice 3", which starts one practice session on the ticked set.
      **Map**: the dependency diagram (white known, learned or next up, gray locked) opens
      fitted to the whole map, with zoom, fit and expand; it hides again from the same button.
    - **Heading ranks (owner, 2026-11-14).** Attention follows rank (`components/section-heads.ts`): the page title, then the
      blocks the page is made of (Next up, Exam, Understanding, Reviews due, Skills, Sessions, a draft) in one large
      heading style, then what sits inside a block (the skill groups under Skills, the groups in Course settings) in
      a small muted one, then a skill's own name.
    - **One grouped list**, two columns on a wide page: **Due for review** (with Review), **Next up**, **Not examined**
      (closed), **From another course**, **Learning** (with Practice all), **Known**, and **Locked · n** as one closed
      group at the end. Each skill is one quiet row: its name, a thin understanding bar (tick at the known line, hatched
      when locked) and a sky dot when it is due. A tap opens the detail (owner,
      2026-11-14: figures and chips, not sentences): the buttons (Learn / Practice / Learn again / Quick check; a known
      skill can be practiced too), then three figures with a one-word label (**understanding** 1.4/10, **recall** 65% with
      a small meter and the 90% review line, **due** now / tomorrow / 3 d), the skills it **needs** as chips with a check
      (learned) or a lock (not yet), the **exam weight** as four 0-3 buttons with a few words on what the weight means
      (and "counts as 3" when what it unlocks counts higher), the statement cut to about two lines, and **More ›**, which
      opens the rest: the full statement, what set the weight and why, the last lesson with a link, and the propositions it
      rests on (name + statement, with links to the sessions they came from). A skill not yet learned shows "Not started" or
      "Locked" instead of the figures. There
      is no Sections / By understanding switch, sort, or filter pills any more.
- The home canvas is unchanged.

## 7. Docs and tests

- Docs: this file (status → as-built), `architecture.md` (Courses store, skills
  ledger owner, new routes/event), README (a "Courses" section),
  `skills/learnharness/references/data-format.md` (skills.jsonl, courses/).
- Tests (deterministic, no LLM): the mastery fold (every row of the §2 table,
  due logic, placement prerequisite credit, views), skills ledger merge and
  dead-reference filtering, course store, draft validation and approval (reuse,
  link-append, DAG/scope rejections), the planner's submit validation, the
  `problem` tool's `skills` field (present/absent, rejection), session creation
  per mode (marker, link, title), materialsForTurn with course materials, and
  render tests for the sidebar section and the course page states.
- Gates: `npm run typecheck`, `npm run lint`, `npm test`.

## As built — differences from the plan text

- **Skills ledger port:** a separate `SkillStore` port (`src/store/skills.ts`) instead of new `GraphStore` methods. The file is the same (`data/graph/skills.jsonl`, under the graph format stamp). Adding methods to `GraphStore` would have broken every in-memory fake that `satisfies GraphStore` in the tests.
- **Placement, solved with hints:** box ≥ 1, prerequisites not credited (owner decision during the build).
- **Reused skills' prerequisites:** when a draft reuses a skill that already requires other skills, approval adds those prerequisites (transitively) to the course's skill set, so no course skill is locked behind a skill the course doesn't show.
- **Planner prompt:** inline in `course-planner.ts`, like the other sub-agents (extraction, material profiler), not a `prompts/course-planner/` fragment directory. That directory would have entered the prompt-override settings, which only cover the conversation agents.
- **Skill map rendering:** the app's own plan DAG renderer (`PlanDiagram`, dagre — mermaid's layout engine), with known skills white, next up white and locked gray, instead of a raw mermaid chart. Box state is shown in the lists below the map.
- **Course context marker:** reuses the `graph-context` marker type (same flattening, neutral input cause and compaction handling) with a `course` block in its details. The transcript card shows the course, mode and skills.
- **`courses-changed`** carries no payload (like `chats-changed`): pages refetch on it, and on every `turn-settled`.
- **2026-10-25 — the learner marker** for Finish lesson is a new marker type (`lesson-finished`, learner cause) rather than a user message, so the transcript shows a divider and the record says exactly what happened.
- **2026-10-25 — the placement probe's skill** must be an exact course skill id (refused otherwise, with the id list); names are not resolved, so the record always carries canonical ids.

## Source catalog (owner, 2026-11-19)

**Problem.** Every tutor turn's system prompt carried the full profile (400-1200 words) of every ready source. Matte 1 has 27 slide PDFs, so that was about 35-40k tokens per turn (estimate), most of it irrelevant to the skill at hand. Search and read always use the original files and are unchanged.

**Design.** The profile is already the index (built once, in the background, when a source is added). Tutor turns (teach, practice, clarify; `materialsForTurn`) now choose by size:
- **Under 24,000 characters** (about 6k tokens) of combined ready profiles: every profile in full, as before.
- **Over it: a catalog.** Each source shows as a catalog entry, cut from its profile with no model call: "Scope and targets" and "Contents" (page references), each section cut to its own budget, Scope 500 characters and Contents 700, so a long Scope never crowds out the page references (`catalogEntry`; a profile without those headings gets its start, up to 1,200). The rules text switches to `CATALOG_RULES`: pick the sources that bear on the lesson and read them.
- **Pinned sources.** A source this conversation has read, through `material_read` or `material_search` with its `material` argument, keeps its full profile (definitions and notation included) every turn. Pins are derived from the chat's stored assistant tool calls each turn (`readMaterialIds`), so chat compaction does not unpin, and nothing new is stored. If the pinned profiles alone pass the threshold, they keep only their entry plus the definitions and notation sections. The first turn is catalog-only; the sources gate forces a lookup before `plan_init`, which pins what it reads.
- The course planner and exam weigher are unchanged: they still get every full profile through `materialBlock`.

**Why pins come from tool calls.** `plan_init`'s `sources` field is free text and is not stored, so the plan cannot name sources reliably.

**Cost to know.** A newly pinned source changes the system prompt once, so that turn misses the prompt cache (the same happens when a source is added mid-lesson).

**Out of scope.** Dropping originals on other devices (Sync source files), a finer per-section index, and cost accounting (profiler spend is already untracked).

## Lecture notes (owner, 2026-11-19)

The text was reworked on 2026-12-30 (one Markdown file per lecture, read by page): decisions, measurements and reasons are in [lecture-note-text-plan.md](lecture-note-text-plan.md).

The learner takes notes during a lecture with the sketch feature, saved in the course; the tutor reads them as extra knowledge of what the course really covered, for a course whose sources are few or vague. Decisions (all owner's): one note per lecture with a date (default today) and a title: the learner's own, or, left blank, `YY.MM.DD - <topic>` ("26.03.12 - Eigenvalues and Eigenvectors") made from the notes once they are read (the date alone before that; the topic comes from the same model call as the lecture's digest, in the course's language; `titleBy` records who set the title, and only an automatic one is ever regenerated or follows a redate); an infinite canvas, not pages; the tutor gets an index of the lectures in its prompt plus two lookup tools; tutor sessions only (teach, practice and clarify: the planner, the weigher and the drafter read sources only); the notes never satisfy the sources gate.

**Data** (`src/store/lecture-notes.ts`, sole writer). `data/lecture-notes/<courseId>/<noteId>/`: `note.json` (title, date; changes on rename only), `seg-<id>.json` (a SEGMENT of the ink: strokes in write order), `notes.md` (the lecture as text, made from the next file and the title; an edit made to it outside the app is overwritten), `text.json` (which ink each block of the text came from, and the learner's corrections), `digest.json` (the lecture's lines in the index), `tr-<id>.json` (a segment's reading from before 2026-12-30, no longer written), `thumb.png` (derived, never synced). `data/lecture-notes/pending.json` is device-local: the notes this device wrote ink for and has not read yet, with when each was left. A stroke carries an optional `id` and `seg` (contracts/sketch.ts); a segment closes at 1,600 x 1,600 px of ink (about one 2,000 px image tile, SKETCH_MAX_EDGE), 400 strokes (from the measured 1.3-2.2 KB per stroke of the owner's Tab sketches: under the 2 MB cap and cheap to rewrite) or a 3 minute pause (the author's number for the owner's "long pause"); on the owner's 114 real sketches of 150+ strokes the rule gives about 250 strokes per segment and the stroke cap closes most (core/lecture-notes.ts `placeStroke`; a stroke's segment is fixed when it is drawn, a pixel cut's pieces inherit it). A segment save is validated for shape and size only (2 MB), never for render limits.

**Saving** (`components/sketch/note-ink.ts`). The canvas keeps the note as one flat stroke list under the note's id; only changed segments are PUT to the device's own server 3 s after the last change and when the note is left; an IndexedDB copy of the unconfirmed segments is kept until the server confirms (a failed save is shown and retried). Notes do not use the browser's storage for ink or the unsent-ink drafts. The shell's stroke wire leaves `id` and `seg` out (its fast reader falls back to a slow one at an unknown key).

**Reading** (`src/server/lecture-note-reading.ts`, `src/core/lecture-note-page.ts`, `agent/subagents/note-transcriber.ts`). The segments are for saving only: a reading lays the note's whole ink out by where it stands and cuts it into blocks of at most 1,100 px at the widest empty gap (columns first when the ink is wider than 2,400 px; a tall straight margin line is left out). A block whose ink changed is read again whole, on the vision slot, told how the block above it ended; the others keep their text, and earlier cuts are kept so that ink added in one place does not move the blocks below. One more text call makes the title and the index lines. The text is an exact copy with only formatting added; heading levels of task numbers and the layout of formulas are set by code, not by the model.

*When* (owner, 2026-12-30): once 30 minutes have passed since the note was left. `readDueNotes` looks 10 seconds after a start and every minute, so it covers an app opened again and one that stays open. A note on a canvas is not read (after 2 hours without a sign of life it no longer counts as open: a closed browser tab never says it left). A failed note is tried again 30 minutes later or on the next start. "Read now" in the Text view does not wait. Only the device that wrote the ink reads by itself; the others get the text by sync.

*Corrections* are never replaced. When the ink of a corrected block changed, or it is read again on request, both versions are kept and the learner chooses; until then the file holds theirs.

*Notes read before 2026-12-30* keep showing their old segment readings until they are read again, once each, one per minute, starting 5 minutes after a start (so that the sync has brought what another device already read). An older app version on another device does not see the new files and goes on with the old readings.

**Tutor** (`materialsForTurn`, src/server/materials.ts, the same seam as the sources). A course session's prompt gets `## The learner's lecture notes`: the rules (the sources win on exact wording; open the matching lecture before teaching or asking about its topic) and, per read lecture, date, title, topics, the learner's own headings, what was stressed and what they found hard; the newest 40, older ones folded into one searchable line. Tools: `lecture_note_read` (a lecture's Markdown file, whole or under one heading such as "1 a"; `image: true` with a heading also returns the handwriting) and `lecture_note_search` (regex or literal, hits newest lecture first with the heading they stand under). The wording of the rules is the author's draft, to be confirmed by the owner.

**UI.** A "Lecture notes" row under the Exam card on the course page (components/lecture-notes-row.tsx): a "+" card, then a card per lecture with an ink thumbnail, title, date and a read dot; a card opens the note full screen (`?notes=<id>`), its ⋯ renames, redates or deletes. The note view is the sketch view without Submit, Hint, Steer and Clear; its "Text" button opens the lecture's text as a page with rendered math (components/lecture-note-text-panel.tsx): unclear places first, search, copy, and per passage the handwriting it came from, Edit and Read again.

**Lasso and zoom (owner, 2026-11-19).** The sketch view has a Lasso tool on every surface (answers and lecture notes alike): a loop around ink selects it (a stroke is in when half of its points are), then it moves (drag inside), scales (a corner), turns (the top handle), is copied, pasted, deleted or given another colour or width. It is a web layer over the canvas (`components/sketch/lasso-layer.tsx`, a touch hole so the Android shell's pen reaches the page; no shell change), the selected strokes are drawn by the layer while the canvas or the native layer is handed the rest, and each action is one history operation (`transform`, `paste` or the existing erase). Sent (dimmed) ink in an answer sketch can be selected too: selecting leaves it where it is, and the first edit (move, scale, turn, restyle, delete) thaws it into the working page as the eraser's first touch does (copy needs no thaw). The zoom is 0.1x to 8x everywhere (the pen is a width on the page, so zoom cannot change what is written). The shell announces its range (`zoomrange 0.1 8`, in answer to `caps`); until it does, the page keeps every view of the native layer inside 0.5x to 3x, so a new web bundle on an older APK stays correct. The lookup tools and the Text view use segment ids and fingerprints only and never parse a lecture's ink.

**Not verified on a device:** native ink on the Tab with thousands of strokes (open, pan at 0.1x, lasso, save timing), the shell's pen and two-finger gestures through the lasso layer, and the prompt wording of the lecture-notes rules, which is the author's draft awaiting the owner.

## Not in v1

Skills on the home canvas · editing individual skills by hand after approval ·
a real understanding model (the box rule is the stand-in) · teach-session
quizzes moving boxes · boxes from non-course practice.
