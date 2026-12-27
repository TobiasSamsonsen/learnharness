# Cards

Status: **as built** (2026-12-27, owner decisions in the text).

Flashcards for a course: facts, true or false, multiple choice and small problems solved in the head. They supplement the sessions, and are made for spare minutes on a phone. The upstream plugin `plugins/flashcards` is something else: the app no longer ships it (owner, 2026-12-27), and its source stays as an example for plugin authors. Data it saved on a device is left where it is.

## What the learner sees

- **Cards never change a skill** (owner). They have their own schedule, and no answer reaches understanding, reviews or the plan.
- **Four kinds.** True or false and multiple choice are tapped and marked by the app: right is Good, wrong is Again. Facts and mental problems are thought through, revealed and rated Again, Hard, Good or Easy. Nothing is typed and no model is asked during a round.
- **Several wordings.** A mental problem has about four variants and shows a different one each time. True or false has at least one true and one false version of the same point.
- **A round** is everything due plus up to 20 new cards a day per course (`CARDS_NEW_PER_DAY`). A missed card comes back at the end of the round until it is right. Every answer is saved as it is given, so a round can be left at any time. An answer the app could not take is kept on the device and sent again.
- **Cards on skills not learned wait** (owner). "Study anyway", on a unit or the course, takes them too.
- **Before an exam** a card that would be forgotten by exam day comes earlier, by the rule skills use (`needsFadingReview`). After the exam the course's cards leave Today.
- **Where:** the Cards tab on a course, a row on Today, the time chips (about 4 cards a minute, `CARDS_PER_MINUTE`) and the page that ends a lesson. Not the phone's bottom bar (owner).

## Making them

- After each finished lesson, for its skill, when the skill has none. Settings → "Make cards after each lesson" (`general.cardsAfterLesson`, on).
- By hand for a skill, a unit or the whole course. The unit and course buttons first say how many skills they cover, and skip those that have cards. "Make more" on a skill adds to its cards.
- The writer (`agent/subagents/card-writer.ts`, model role `cardWriter`, cheap slot) gets the skill, its lesson note, its propositions and the course's sources. Its wording is the owner's to change. A card that breaks the rules in `submittedCardProblems` goes back to it, also one with a formula outside `$...$`, which would show as code.
- **A second model** answers a skill's cards blind and then compares. What it finds wrong is dropped. It follows `general.secondModelCheck` and `LH_ANSWER_CHECK=0`, and if it fails the cards are kept.
- Three skills at a time, in the background. A failure is kept on the skill, with "Try again".
- A card can be removed, during a round or on the tab.

## Editing one

Owner, 2026-12-27.

- **Where:** the pencil on the Cards tab opens the editor in the card's place. In a round it is there once the answer is shown, and opens a sheet; the new words are used for the rest of the round.
- **What:** the question and answer of every wording, true or false, the options and which one is right. Not the kind, nor the number of wordings or options: an answer names its wording by its place.
- **The schedule stays**, and so do the answers already given, also when the edit changes which answer is right.
- Only what would break the card is refused (`editedVariants`): no text, too long for a phone, two equal options, a true or false card without both. It is looser than what the writer must keep to. A formula outside `$...$` can be saved; the preview shows how it looks.
- No model checks an edit.

## Code and data

| | |
|---|---|
| `core/cards.ts` | pure: the kinds, the schedule, a round, merging |
| `store/cards.ts` | `cards/<course>/<skill>.json`, `card-reviews/<course>/<YYYY-MM>.json` |
| `server/cards.ts` | making, editing, removing, rounds, answers |
| `server/card-courses.ts` | what Today and the ending page need, free of agent code |
| `app/cards`, `components/card-round.tsx` | a round |
| `components/card-list.tsx` | the tab |
| `components/card-editor.tsx` | editing a card, on the tab and in a round |

- **The schedule is not stored.** It is folded from the answers with the model skills use (`reviewState` in `core/mastery.ts`). Only a card's first answer of a day (local time) moves it.
- Both folders sync ([sync.md](sync.md)). Answers are joined by id, so reviewing on two devices loses nothing. Cards are joined by id, minus those removed on either device. Of a card edited on both, the latest edit is kept (`editedAt`). A version of the app from before editing drops `editedAt` when it writes the file, so all devices should be updated together.
- They are deleted with the course.
