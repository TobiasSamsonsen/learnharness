# Lecture notes: rework of the text

Status: **draft, not approved** (2026-12-30). Nothing here is built. The open questions at the end are the owner's to decide first. How it works today: [courses.md, Lecture notes](courses.md#lecture-notes-owner-2026-11-19).

## What the owner said (2026-12-30)

- Not working well: the text is wrong, the panel is hard to use, the tutor barely uses it.
- "Since it only reads it after each pause/when you leave the note, and only reads the changes, it doesn't catch what was changed." Suggestion: read the whole page when the note is left, and again each time it is left. Alternatively, read it once it has been left for good, the next time the app is opened.
- Purpose after the rework: **both** a clean version of the lecture to study from and what the tutor reads.

## Why it goes wrong today (from the code, not yet measured)

1. **The model never sees the page.** Ink is stored in segments by *time* (a new one after a 3 minute pause, 400 strokes or 1,600 px), and `readOneSegment` renders only that segment's strokes. Something added later beside an old formula is read as a picture of its own, without the formula.
2. **The order is the order of writing,** not of the page: a line inserted at the top at the end of the lecture ends up last in the text.
3. **Only changed segments are read again,** so a neighbour whose meaning changed keeps its old text. Text copied from one segment is not checked against another.
4. **"Read again" and "Read all again" overwrite the learner's corrections** without asking (`force` skips the `edited` check), although the panel's rule is that they are kept.
5. **Some ink is dropped silently:** a segment that cannot be rendered is skipped, and the panel only says "Not read yet".
6. **The panel shows the storage, not the lecture:** "Segment 3 · from 10:42", raw LaTeX in small monospace boxes, no rendered math, and the handwriting is hidden behind it on a phone.
7. **The tutor sees one line of at most 200 characters per lecture** and must choose to look up the rest. The wording of its rules was a first draft the owner never confirmed.

## Proposal

**Reading**
- Storage and sync of the ink stay as they are (time segments keep saves small). Reading stops using them.
- A reading takes the **whole note**: all ink is laid out by position and cut into page-like blocks at empty gaps, top to bottom, each rendered with everything on it. Blocks too large for one image are cut into overlapping tiles. Every block is read with the text of the one before it.
- One text per lecture, in page order, with headings where the learner made them, instead of one text per segment.
- A note is read again whenever its ink differs from what was last read; leaving it without a change reads nothing.
- A block that cannot be read is named in the text and in the panel.

**When** (joins the owner's two suggestions): leaving a note starts a short wait. Opening it again cancels the wait. If the app closes first, the note is read the next time it is opened. So a quick look out and back costs nothing, and the text is normally ready soon after the lecture.

**Corrections:** kept across readings. A corrected passage stays as written while the ink under it is unchanged. If that ink changed, the panel shows both versions and asks. No button overwrites a correction silently.

**The panel**
- Opens as a readable page: rendered math, headings, marked and unclear places shown in place. Edit is one tap away.
- Tapping a passage shows the handwriting it came from: beside it on a wide screen, above it on a phone.
- Unclear places are listed first, so checking takes seconds. Copy and search within the lecture.
- Says plainly which state it is in: waiting, reading, read at 14:32, changed since, or failed and why.

**The tutor**
- Each lecture in its index gets more than one line: topics, what was stressed, what the learner found hard.
- When a lesson's skill matches a lecture, the matching passage is put in front of the tutor instead of leaving it to look it up.
- New rules wording, shown to the owner before it is used.
- The notes still never satisfy the sources gate.

## Questions for the owner

| # | Question | Proposed |
|---|---|---|
| T1 | When to read | A short wait after leaving, cancelled by reopening, else at the next start |
| T2 | How long the wait is | 2 minutes |
| T3 | Re-read everything, or only blocks whose picture changed | Everything, as the owner suggested; it costs more of the plan's usage per reading, so measure first (step 1) |
| T4 | Exact transcription or a tidied version for studying | Exact text for the tutor; whether a tidied version is wanted as well is open |
| T5 | Existing notes | Read again once, one at a time, keeping corrections |
| T6 | The matching passage in the tutor's prompt | On, with a size limit |

## Steps

1. **Measure first.** On copies of a few real notes: today's text against a whole-note reading, with the errors counted, and time and usage per reading. Decide T3 on the result. Real app data is only read, never changed.
2. Page layout: blocks and tiles by position (pure functions, unit tests).
3. Whole-note reading, the wait, catch-up at start, corrections that survive.
4. Data: the new text file beside the old ones; sync and old app versions must cope with both.
5. The panel.
6. The tutor: index, matching passage, tools, rules wording.
7. Read existing notes again (T5); update courses.md and sync.md.

## Checks

- Unit tests: page order, a late addition beside old ink, erased ink, corrections across readings, the wait being cancelled, a block that fails.
- On the Tab S10+ with the pen and on the Pixel: write, leave, return and change something in the middle, leave again; the new text must show the change in the right place.
- The tutor: in a course with notes, a lesson on a noted topic uses what the notes say.
