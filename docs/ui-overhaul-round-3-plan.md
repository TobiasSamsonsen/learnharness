# UI overhaul, round 3: Schedule and the connected tablet

Status: **approved** (2026-12-22); steps 1 to 6 are built. Left: the check on the Tab S10+ with a paired computer, and the other checks below that say so. Brings PR #5 (weekly schedule, live PC and tablet sync) into the new design.

## The owner's answers

| # | Question | Answer |
|---|---|---|
| G1 | Where the week view lives | The start screen is renamed **Schedule**, with the tabs Today and This week |
| G2 | What This week shows | Everything from the PR, restyled |
| G3 | Where pairing starts | Settings → Sync; an icon in the navigation bar only while pairing is on or a tablet is connected |
| G4 | Drawing from the computer | **Draw on tablet** replaces Sketch while a tablet is connected (since 2026-12-26 the tablet's **Sketch \| Lesson** switch, [guide](connect-a-tablet.md)) |
| G5 | What the computer shows while you draw | A small live preview; tap to enlarge; Check sends both |
| G6 | Tablet status | An icon in the top bar (navigation bar outside lessons); tap for name, Following, Disconnect |
| G7 | Check on the tablet | Sends the computer's typed lines and the drawing together |

## Smaller choices (approve or change)

| # | Choice |
|---|---|
| H1 | Schedule stays at `/`. `/today` and `/schedule` lead there; `/schedule` opens This week. The navigation says Schedule, with the same calendar icon and count. |
| H2 | The date line, the Continue card, the day's rows, the ask box and Coming up stay as they are, under the Today tab. The page always opens on Today. |
| H3 | This week: the seven days as large buttons, the chosen day's work as the same rows as Today, then one card per course with progress, pace, on track or behind, exam, and Get ahead. No text below 12 px (the PR has 10 and 11 px). On a phone the cards stack and the strip keeps all seven days visible. |
| H4 | In the question or problem box, **Open the page** stays for problems, because it also opens the typed page. Draw on tablet is added beside it. On questions, Draw on tablet replaces Open in sketch. On the full page it replaces Sketch in the top bar. |
| H5 | Draw on tablet brings the tablet to the problem even when Following is paused, because you asked for it. Following stays paused afterwards. |
| H6 | The preview sits in the bottom right corner of the typed page. On phone widths it is a row above the Check button. It appears with the first stroke. |
| H7 | If a tablet disconnects, Sketch comes back at once and the drawing stays on the page. |
| H8 | The pairing dialog keeps its content (QR code, address, PIN, New PIN, Stop, firewall note) and uses the app's own dialog, so Escape, focus and the phone layout behave as elsewhere. It is called **Connect a tablet**; on the tablet, **Connect to your computer**. |
| H9 | Texts say "computer", not "PC", "laptop" or "host". |

## Faults in the PR to fix on the way

1. **Lost strokes.** After a send from the computer, the tablet clears its whole page, including strokes drawn after the send. It should clear only what was sent.
2. **Sent twice.** If new strokes arrive while the computer is sending, the computer no longer recognises the sent ones and keeps them as unsent.
3. **Edits not seen.** Changing strokes that were already sent is never passed on, so the computer would send the old drawing.

Each gets a test that fails on the PR's code first.

## How Check on the tablet works (G7)

The tablet saves its last strokes, then asks the server. The server passes the question to the computer and waits up to 1.5 seconds. If the computer has that problem open, it claims the check, fetches the drawing and sends everything. If nobody claims it, the tablet sends its drawing alone and says: "Your computer has another page open, so only the drawing was sent." A claim that comes too late is refused, so nothing is sent twice.

## Steps

1. Merge `origin/main` into `ui-overhaul` and resolve the six conflicts (`app/today/page.tsx`, `practice-dock`, `sidebar`, `today-page`, `today-section`, `src/server/courses.ts`). The new design wins in the interface; the PR wins in the week's data. Commit once CI is green.
2. Schedule: the tabs, the week, the rename (H1–H3). The PR's `schedule-page.tsx` goes; its tests move to the new page.
3. The three faults, with tests.
4. Connected tablet, the shell: pairing dialog, navigation icon, tablet status in the top bar, Following (G3, G6, H5, H8, H9).
5. Connected tablet, the problem page: Draw on tablet, the live preview, the joint check (G4, G5, G7, H4, H6, H7).
6. Docs: README, `docs/courses.md`, `docs/architecture.md`, and a short guide to connecting a tablet.

Every step ends with targeted tests, typecheck and lint, a commit, and CI on the fork.

## Checks

- Chrome with fake data at 360, 412, 820 and 1440 px, dark and light: both tabs, the dialog, the preview.
- Two browser windows on this computer, one paired as the tablet, for following, drawing, sending from either side, and disconnecting mid-drawing. Pairing opens a port on the local network, on fake data only, and is stopped afterwards.
- The desktop app with fake data.
- The new prompts from round 2 on the real model, with throwaway data. This uses a little of the plan's quota.
- **Once, at the end:** the Tab S10+ over wireless debugging, fake data only: the pen, the pull-out panel, pairing by QR code, drawing with the native ink while the computer shows it. This also covers the check left over from round 2. A test build on the Tab needs its own yes first.

## Not in this round

Two people on one lesson, more than one tablet, pairing over the internet, and drawing on the computer and the tablet at the same time.
