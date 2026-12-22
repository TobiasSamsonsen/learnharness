# Motion: how the app moves

Status: **built** (2026-12-22, branch `ui-overhaul`; what was checked is at the end). The owner's brief: "Proper smooth in and out animations that follow Material 3 language. They should make sense, not be too much, but also not just a quick fade."

## The owner's answers

| # | Question | Answer |
|---|---|---|
| J1 | Between Schedule, Courses, Sessions and Graph | **Fade through**: the old page fades away, then the new one appears and grows the last bit into place |
| J2 | Opening a session or a problem | **Grows from the card** that was pressed, and shrinks back into it; without a card (a link, a reload) it slides forward |
| J3 | How larger movements end | **Soft landing**, never past their place; buttons keep their small bounce |

## Today

Menus, dialogs and sheets already move both in and out. Everything else changes at once: pages, tabs, the problem page and its panels, settings pages, folders, notices. Some things move in and then vanish (the problem panel, the tutor's answer). Tooltips have animation classes that do nothing.

## Rules

1. Everything that comes in also goes out. Going out takes about half the time.
2. A movement says where something came from or where it went. Nothing moves for decoration.
3. Going out never makes anyone wait: what is leaving stops taking touches at once.
4. One movement at a time. Lists do not come in row by row.
5. The device's "reduce motion" setting turns all of it off.

| Name | Curve | Time | For |
|---|---|---|---|
| enter | `cubic-bezier(0.05, 0.7, 0.1, 1)` | 400 ms large, 300 ms small | something arrives |
| exit | `cubic-bezier(0.3, 0, 0.8, 0.15)` | 200 ms large, 130 ms small | something leaves |
| move | `cubic-bezier(0.2, 0, 0, 1)` | 300 ms | something on screen changes place or size |
| fade through | out 90 ms, then in 210 ms | 300 ms | one content takes another's place |

These become variables in `app/globals.css`; the hard-coded copies go. The springs stay for buttons and switches.

## What moves

| # | Where | In | Out |
|---|---|---|---|
| K1 | Main places | Fade through; the navigation stays still and its pill grows from the icon | the same |
| K2 | A session or course from a card or row | The card becomes the page; the navigation slides away | Shrinks into the card if it is still on screen, else slides back |
| K3 | The problem page from the problem box | The box becomes the page | Shrinks into the box |
| K4 | Result page and Lesson finished page | Slide up over the lesson | Slide down |
| K5 | Problem panel | Slides in from the left edge, the typed page moves along with it | Slides out; its tab slides in |
| K6 | Tutor's answer, large and small | Grows out of the small tab | Shrinks into the tab |
| K7 | "How sure are you?", pen and paper panels, attach menu | Grows from the button that opened it | Shrinks back, faster |
| K8 | Part a to part b | The highlight moves from the finished part to the next one (all parts stay readable, E6, so nothing folds); the typed lines come in anew | the same |
| K9 | Today / This week, course tabs, Path / Map, another day | Fade through; the pill slides to the chosen tab | the same |
| K10 | Settings on a phone | A category slides forward over the list | Slides back |
| K11 | Folders, course units, thinking, details, the problem on a phone | Unfold in height | Fold together |
| K12 | Small live drawing to large | Grows from the small one | Shrinks into it |
| K13 | Notices | Slide up from the bottom | Slide down |
| K14 | Camera, delete course, figure made large, tooltips | Like the other dialogs and menus | the same |
| K15 | Multiple choice result, Continue | Fade through in the box, which changes height | the same |
| K16 | Progress bars | Move to their new value when it changes; no movement at page load | |

**What stays still:** text while the tutor writes, chat messages, anything while you type or draw, the choice of pen or colour, menu highlights, the right-hand panel (it already moves when you show or hide it), the app's start.

## How it is built

- **Pages (K1 to K4, K12):** the browser's own view transitions, through React's `<ViewTransition>`, which Next 16.4 includes without a new library. The browser animates a picture of the old page, so the new one is usable at once. Tried on 2026-12-22 with Schedule and Courses: it works in Chrome and in the app on the Tab S10+. On the Tab, with the development server, about 100 frames a second after one hitch of up to 65 ms at the start.
- **Panels (K5 to K11, K13 to K15):** a small helper of our own (`components/motion/leave.tsx`) keeps a panel until its way out is done. (The plan named `@radix-ui/react-presence`; that one jumps when a movement is turned around halfway.) It works inside the problem page, where the existing way (a copy placed on the page body) is invisible under the native pen layer.
- **Dialogs, sheets and menus** keep what they have and take the new curves.
- **Back button on Android and in the browser:** a small helper remembers whether you went in or out, because the browser does not say.

### Limits

- The native pen layer lies under the page and is told the position of the paper only when it changes. So the paper itself never slides: panels move over it, and a leaving panel lets the pen through from its first moment.
- The problem page grows on the tablet too. While it moves it is a picture of the web page alone, without the ink: it carries its own paper colour, and when it stands the paper fades to clear and the ink comes into view (`globals.css`, `--lh-paper`). On the way out the ink is gone from the first moment.
- The question box measures its own height with care against flicker (`chat.tsx`, `dock-morph.ts`). K15 changes what is inside it, not how it measures.
- Today keeps a half-typed question while This week is shown: it is hidden after its way out, never removed.

## Order of work

| Step | Content |
|---|---|
| 1 | The variables, the presence helper, reduced motion everywhere it is missing, K14 |
| 2 | K1, K2 |
| 3 | K3, K4, K12 |
| 4 | The problem page: K5 to K8 |
| 5 | K9, K10, K11 |
| 6 | K13, K15, K16 |
| 7 | All checks below, then the documents |

Each step is its own commit with its tests.

## Checks

- On the Tab S10+ in the test app, with a production build: no frame longer than 34 ms after the start of a movement, and the pen writes at once after the problem page opens and after a panel closes.
- In Chrome at 360, 412 and 1280 px: in and out for every row above, pressed again halfway, and Back in the middle of a movement.
- With "reduce motion" on: nothing moves and nothing is left behind.
- Dark and one light theme. CI.

## What was checked (2026-12-22)

| Where | Result |
|---|---|
| Tab S10+, test app, production build | 20 movements measured, about 120 frames a second. Frames longer than 34 ms only among the first five of a movement: mostly 35 ms, the longest 49 to 75 ms where a whole page or list is drawn at that moment |
| Tab S10+, pen (simulated) | Strokes 0.05 s and more after Hide and after opening the page are all drawn, also where the panel stood. A stroke in the same instant as the press (under about a tenth of a second) is lost or starts in the wrong place, because the pen layer has not heard of the new layout yet |
| Chrome, 1280 or 412 px, some rows at both | K1 to K16 in and out, apart from the parts listed below; panel and tabs turned around halfway; Back in the middle of a movement |
| Chrome 360 px | Schedule, settings, course and problem fit the width; tabs turned around halfway |
| Reduce motion | Nothing moves and nothing is left behind |
| Light theme (Ivory) | Schedule, problem panel, problem page shrinking |

**Only covered by tests or not seen moving:** folders and the archive in the course list, finished sessions on a course page, "Why" and thinking in a conversation, the attach menu (desktop app only).

**Not checked:** a real hand and pen on the tablet, the app on a real phone, the packaged Windows app, the live drawing (K12) with a real tablet connected, the notice of a new Android version sliding in.
