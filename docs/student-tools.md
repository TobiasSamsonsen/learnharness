# Student tools

Status: **as built** (2026-12-25). Seven features asked for by the owner after an audit of the app for university students. The owner gave the design decisions to Claude for this work ("figure out the rest yourself"), so every decision below is **open for review**; the ones most worth a look are marked ▸.

## 1. Old exams on the clock

A course has an **Exams** tab. A source that looks like an exam or an exercise sheet is offered there with the solution that seems to be its own; any other source can be added by hand. A model splits it into its tasks with their points, and the learner takes all of it or a part that fits their time.

Code: `core/exam-paper.ts` (pure), `agent/subagents/paper.ts` (four one-call agents: split, read the solutions, solve, grade), `store/papers.ts`, `server/exam-papers.ts`, `components/exam-*.tsx`. Data: `papers/<course>/<paper>.json`, `paper-attempts/<course>/<attempt>.json`; handwriting is under `sketches/<attempt>/` until it is graded.

- **While it runs an attempt is not a chat**: nobody answers, there are no hints and the solutions are not sent to the page. Pen, typing and photos work as on any problem, and every task is saved on its own as it is worked on.
- **The setup page** (owner, 2026-12-25; `core/exam-setup.ts`) comes before the start: the tasks, a suggested time that can be changed (5 to 720 minutes) or no clock at all, and whether the result counts toward the skills (on). One setup for every course, in `exam-setup.json`; an attempt keeps the rules it started with.
- **One problem at a time** (owner, 2026-12-25) is the other way to take it: each problem is handed in and graded by itself, its points and solution are shown, and it is closed. The next one in order is offered, any other can be picked. The clock starts with the first problem and is stopped from a hand-in until the next problem is opened; what is left is hidden meanwhile. "Finish now" hands in the rest as it is, by the same rule for blank tasks. Skills and reviews change at the end, as for a whole exam. In the attempt: `handed`, `current`, `betweenMs` (`openTask` and `handInTask` in `server/exam-papers.ts`).
- **Pauses** are off unless they are switched on. The tasks are hidden and take no answers while the clock is stopped, and the result says how long it was paused.
- **When the time is up** the learner can go on, and the result says how far over time it was; or, if they chose so, it is handed in by itself. If the app is closed then, that happens the next time the exam is opened, and it counts as handed in when the time was up.
- **Grades** are only a name for the percent, so the scale can be changed after the grading. Norwegian A–F and 1–6, English/American A–F, pass or fail, German 1.0–5.0, American GPA, and one's own; every limit can be changed. ▸ The standard limits are in `STANDARD_SCALES`.
- **An exam that does not count** becomes a session whose tasks have no skills, so nothing reaches skills or reviews.
- **Grading**: each task by itself against the course's solution, points in halves. Without an official solution a model writes one, once, and it is marked as such. A blank task gets 0 without asking a model. An attempt where everything is blank cannot be handed in, so one started by mistake costs nothing.
- **A graded attempt becomes an ordinary practice session** with one concluded problem per task. Skills, reviews, sync, "I disagree with this grade" and the session list therefore work without special cases.
- ▸ Losing more than 10% of a task's points is a miss, and comes back in the reviews. **A blank task is a miss only if there was time left** (owner, 2026-12-25): blank when the time ran out (less than a minute left) gives no points and says nothing about the skill. Without a clock a blank task is always a miss.
- A paper without points counts its tasks evenly. An exam without a stated time gets four hours, a sheet 15 minutes a task. Longest paper: 40 pages.
- One open attempt per paper. Removing a paper keeps the graded sessions.
- **A made-up exam** (owner, 2026-12-25; `core/exam-make.ts`, `agent/subagents/exam-writer.ts`): "Make a new exam" on the Exams tab writes one after the course's old exams, all of them or those left ticked. Sheets and earlier made-up exams are not models. It becomes a paper like any other, "Practice exam 1", with `made.from`.
  - Length: the middle one of the old exams' working time, points, number of tasks and words (`examShape`). The code measures it, and a wrong length goes back to the writer. Topics get the share of the points they have on the old exams.
  - New problems: a task that repeats an old one, or one of an earlier made-up exam, word for word or with only its numbers changed (`repeats`), is written again.
  - Every task is solved by the checker model without its solution (`solution-checker.ts`), also when `general.secondModelCheck` is off. A disagreement is written again, at most twice, and then left out, which the page says; so is a task the writer cannot make new enough; the time shrinks with it. When more than half would go, making it fails.
  - No drawings. The app never makes one by itself, and the last week before an exam offers the real ones first.
- **Practice** beside a task opens a session with exactly that task posed, with the tutor and hints.
- For spare minutes without pen and paper there are cards: [cards.md](cards.md).
- Handing in closes the answers and stops the clock. Grading that fails keeps the attempt and says why; "Grade the rest" goes on with what is missing.

## 2. "How long do you have?"

Time chips on Today (10 minutes to 1 h 30 min) answer with what fits, best first, and start it (`fitNow` in `core/study-plan.ts`). A session started this way knows its time and tells the tutor.

- **Nothing is stored about time.** It is measured from the session's own timestamps (`core/study-time.ts`): a gap counts up to 20 minutes before the learner's message and 5 before the tutor's. An exam counts by its clock, up to one and a half times what it was given.
- How long this learner's problems take is used after five of them, and their lessons after three. Before that the standard lengths are used.
- **A lesson has a length, not a pace** (owner, 2026-12-27, `core/lesson-length.ts`): 25, 45 or 60 minutes, or no limit; 45 is the default. A crash course took as long as an efficient lesson on the owner's own lessons (68 and 62 minutes, 8 to 9 questions each), since it only changed the wording. The tutor now gets a number of questions: the length over the minutes one question takes this learner (`perQuestion`, 7 until three lessons are finished), the final problem included.
  - It is a target for the plan, never a cut-off: a lesson that runs over goes on to its final problem, and a wrong answer is still repaired.
  - A lesson is measured with pauses up to 10 minutes (`measureLesson`). Lessons that got a length say how far this learner runs over it (`overrun`), and the plan and the time chips count with that.
  - A pace saved before is still read: crash 25, efficient 45, thorough no limit. It is only cleared together with a course's length. Update every device together: an older build does not know lengths.
  - Less time than the course's length gets the longest lesson that fits.
- An open problem has **Make it shorter** and **I know this**. Both put the problem aside, which counts for nothing, and send the wish as the learner's message.

## 3. The plan over all courses

The **Plan** tab of the schedule: study days with a length for each weekday, exams and deadlines, calendars, reminders.

- **Without study days the app plans as it did before.** With them, `planStudy` fills each day across all courses. The plan is worked out from today every time it is read, so a missed day spreads itself over the days that are left.
- Order of a day: reviews that are due (at most half the day while there is something to learn), then the last week's work, then hand-ins and lessons, for the course that is furthest behind first. Courses with an exam go before courses without a date. From the second week on 15% of each day is kept free for the reviews that new lessons bring. A hand-in goes first on a day when the days after it no longer hold what is left of it.
- When not everything fits, Today says so and **Catch up** offers what would help: more time a day, or shorter lessons.
- ▸ **Calendars** are read, never written: the calendar's iCal address (Google, Outlook, Apple, a university timetable) or an .ics file. Study time is put between the events. Whole-day events take no time, and gaps under 20 minutes are not used.
- **A calendar's address opens a private calendar.** It stays on the device it was entered on, does not sync, and is never sent back to the page. Only https addresses on the public internet are read.
- The plan can be exported as an .ics file, with an alarm 10 minutes before each session.
- ▸ Reminders show only while the app is open, and are set per device. For a reminder on a closed app, import the exported file into the phone's calendar.

## 4. The last week

In the seven days before an exam (`finalDay`), with or without study days: every other day an old paper (those of section 1 that are not taken), mixed problems on the others, and only important lessons until four days before.

- The day before: 30 minutes, nothing new.
- Someone who has learned less than half goes on learning until two days before.
- The paper is opened with the part that fits the day.

## 5. Open the source

A citation of a page opens that page in a panel that comes in from the right, with the chat beside it on the left. On a phone it covers the screen. PDFs, pictures and text sources open; the other sources can be chosen in the panel. Code: `server/source-pages.ts`, `components/source-viewer.tsx`, `/api/sources/…`.

A source whose original is on another device says so (see [sync](sync.md)).

## 6. Answers you can trust

- **Before a problem is posed** the tutor can prove its solution with a short Python program. The problem is refused unless the program agrees. Without a program, a second model solves the problem without seeing the solution, in the background. Settings can switch the second model off (`general.secondModelCheck`, on by default, per device).
- When the two disagree the tutor is told, and the card at the end says that the solution is disputed. The end waits at most 8 seconds for the check. A check that fails to run stops nothing.
- **I disagree with this grade**: the learner says why, and another model than the first grader's looks again. Once per problem, and it never lowers a grade.
- `LH_ANSWER_CHECK=0` turns this check off, together with the one for quiz questions.

Code: `core/solution-check.ts`, `server/solution-check.ts`, `components/grade-appeal.tsx`.

## 7. Maths on a keyboard

Maths typed plainly (`x^2/3`, `sqrt(2)`, `int_0^1 x^2 dx`) is shown as maths under the line while it is typed (`core/plain-math.ts`). What is sent is what was typed.

## Not verified

At the time of writing none of this has run on the Tab or the phone, in the desktop app, with real models, or with a real calendar address. It was checked with the fake model in a browser at 1440 and 412 px.
