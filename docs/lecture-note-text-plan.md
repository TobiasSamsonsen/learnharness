# Lecture notes: rework of the text

Status: **approved and built** (2026-12-30). How it works now: [courses.md, Lecture notes](courses.md#lecture-notes-owner-2026-11-19). The owner approved the wording of the tutor's rules the same day.

## What the owner said (2026-12-30)

- Not working well: the text is wrong, the panel is hard to use, the tutor barely uses it.
- "Since it only reads it after each pause/when you leave the note, and only reads the changes, it doesn't catch what was changed." Suggestion: read the whole page when the note is left, and again each time it is left. Alternatively, read it once it has been left for good, the next time the app is opened.
- Purpose after the rework: **both** a clean version of the lecture to study from and what the tutor reads.

## Why it goes wrong today (from the code; points 1 and 2 confirmed by the comparison below)

1. **The model never sees the page.** Ink is stored in segments by *time* (a new one after a 3 minute pause, 400 strokes or 1,600 px), and `readOneSegment` renders only that segment's strokes. Something added later beside an old formula is read as a picture of its own, without the formula.
2. **The order is the order of writing,** not of the page: a line inserted at the top at the end of the lecture ends up last in the text.
3. **Only changed segments are read again,** so a neighbour whose meaning changed keeps its old text. Text copied from one segment is not checked against another.
4. **"Read again" and "Read all again" overwrite the learner's corrections** without asking (`force` skips the `edited` check), although the panel's rule is that they are kept.
5. **Some ink is dropped silently:** a segment that cannot be rendered is skipped, and the panel only says "Not read yet".
6. **The panel shows the storage, not the lecture:** "Segment 3 · from 10:42", raw LaTeX in small monospace boxes, no rendered math, and the handwriting is hidden behind it on a phone.
7. **The tutor sees one line of at most 200 characters per lecture** and must choose to look up the rest. The wording of its rules was a first draft the owner never confirmed.

## The comparison (step 1, 2026-12-30)

Three real notes, on copies. The stored text against one new reading with the same model (Sonnet 5.5, low thinking) and the same prompt, but with the ink laid out by position and cut at empty gaps. Counted by hand against the ink, on one reading of each note, so the numbers are a guide and not a benchmark.

| | Today | By page |
|---|---|---|
| Pieces read (23 + 42 + 5 segments) | 70 | 16 |
| Cut in the middle of a formula or sentence, two long notes | about 20 | 0 |
| Pieces that are only "a long vertical line" (the margin line) | 7 | 0 |
| One block diagram (PI control, 1f) | in 5 pieces, none complete | 1 description |

- Fixed by it: a lost exponent, a matrix cell read as 2 instead of 2/3, absolute value bars read as "two short vertical lines", subscripts that ended up as loose "rom rom" lines, and side notes torn from their formula.
- **Not fixed: misread handwriting.** The new reading made its own mistakes: in one dense paragraph it wrote a sentence that is not there, it read the heading "4)" as "d)", "raskt" as "ofte" and "mer" as "man" (those two marked unclear), and it changed a term in a Boolean derivation without saying so. It also added remarks of its own that do not belong in an exact text.
- Usage: the longest note (5,925 strokes) took 8 blocks, about 25,000 tokens in and 7,800 out, 65 seconds if read one after the other. All three together: 49,000 in, 14,500 out, about $0.34 at list prices.
- **After the build** (smaller blocks cut at the widest gap, the stricter instructions, the text of the block above): the invented sentence is gone, and "4)", "raskt", "mer" and the Boolean derivation are read right. Single letters are still misread now and then ("vinda" for "vindu"), and one of two readings silently put back a minus sign the learner had left out. More thinking did not help: once it wrote its own remarks into the text. 10 blocks took 58 seconds.
- Not tested in this first comparison: giving each block the text of the one before it (the proposal does; the comparison did not), more thinking, smaller blocks, and how much two readings of the same block differ.

## Proposal

**Reading**
- Storage and sync of the ink stay as they are (time segments keep saves small). Reading stops using them.
- A reading takes the **whole note**: all ink is laid out by position and cut into page-like blocks at empty gaps, top to bottom, each rendered with everything on it. Strokes much taller than a line of writing (a margin line) do not count when looking for gaps; without that, a whole note became one block. Blocks too large for one image are cut into overlapping tiles. Every block is read with the text of the one before it.
- **The result is one Markdown file per lecture** (owner, 2026-12-30), in page order, instead of one text per segment. The panel shows this file and the tutor refers to it.
- Proposed format: title and date on top; the learner's own headings and task numbers (1, a, b) as headings; lists as lists; formulas in LaTeX; diagrams as a described block; marked and unclear places written the same way everywhere. Only the formatting is added: the words and the mathematics stay exactly as written (T4).
- Proposed place: in the note's own folder, so it syncs with the note and can be read on GitHub. Which ink each part came from, and which parts the learner corrected, is kept in a small data file beside it, so the Markdown stays clean.
- A note is read again whenever its ink differs from what was last read; leaving it without a change reads nothing.
- The prompt gets stricter: nothing added, no comments, no corrections of the learner's mathematics, and unclear words marked. Smaller blocks and more thinking are tried on the passages that went wrong in the comparison.
- A block that cannot be read is named in the text and in the panel.

**When** (owner, 2026-12-30): the next time the app is opened, once at least 30 minutes have passed since the note was left. A 15 minute break therefore never causes a reading. Confirmed detail: "opened" includes coming back to the front, and an app that simply stays open reads the note when the 30 minutes are up, because a PC left on is never opened again. The panel's "Read now" still reads at once.

**Corrections:** kept across readings. A corrected passage stays as written while the ink under it is unchanged. If that ink changed, the panel shows both versions and asks. No button overwrites a correction silently.

**The panel**
- Opens as a readable page: rendered math, headings, marked and unclear places shown in place. Edit is one tap away.
- Tapping a passage shows the handwriting it came from: beside it on a wide screen, above it on a phone.
- Unclear places are listed first, so checking takes seconds. Copy and search within the lecture.
- Says plainly which state it is in: waiting (and until when), reading, read at 14:32, changed since, or failed and why.

**The tutor**
- Its index lists each lecture with the headings of its Markdown file, what was stressed and what the learner found hard, instead of one line.
- It opens the Markdown file, whole or one heading at a time. Its rules tell it to do so when a lesson's topic matches a lecture. Nothing is pasted into its prompt automatically; if it still barely uses the notes, that can be added.
- New rules wording, shown to the owner before it is used.
- The notes still never satisfy the sources gate.

## Questions for the owner

| # | Question | Answer |
|---|---|---|
| T1 | When to read | **Decided:** the next time the app is opened, after T2 |
| T2 | How long after leaving | **Decided:** 30 minutes |
| T3 | Re-read everything, or only blocks whose ink changed | **Decided:** only changed blocks, each read whole with everything now on the page. That catches changes. Re-reading unchanged ink is affordable, but can put new mistakes into text that was right |
| T4 | Exact transcription or a tidied version for studying | **Decided:** exact text only; the owner may change this later |
| T5 | Existing notes | **Decided:** read again once, keeping corrections |
| T6 | How the tutor gets the text | **Decided:** it refers to the Markdown file. Proposed detail: it opens the file itself, and no passage is pasted in automatically |

## Steps

1. **Done:** the comparison above.
2. Page layout: blocks and tiles by position (pure functions, unit tests).
3. Whole-note reading, the 30 minute rule, corrections that survive.
4. Data: the Markdown file and its data file beside the old ones; sync and old app versions must cope with both.
5. The panel.
6. The tutor: index with headings, opening the file or one heading, rules wording.
7. Read existing notes again (T5); update courses.md and sync.md.

## Checks

- Unit tests: page order, a late addition beside old ink, erased ink, corrections across readings, reopening within 30 minutes, a block that fails.
- On the Tab S10+ with the pen and on the Pixel: write, leave, return and change something in the middle, leave again; the new text must show the change in the right place.
- The tutor: in a course with notes, a lesson on a noted topic uses what the notes say.
