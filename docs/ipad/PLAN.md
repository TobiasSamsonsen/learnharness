# iPad drawing pad — deferred (recorded 2026-12-18)

Status: **later**. Not started. Recorded so the decisions so far are not lost.

## Problem
A Mac + iPad user does problems in GoodNotes, screenshots them, and AirDrops the screenshots to the Mac to attach them to answers in learnharness. That takes several steps, and a long problem needs more than one screenshot.

## Decisions by the owner
- **Native iPad drawing pad.** The owner rejected a browser canvas in iPad Safari because of the latency. A drawing pad is also cleaner than screenshots: one continuous page, no stitching.
- The problem stays on the Mac (learnharness desktop). The work happens on the iPad. **Send** attaches the drawing to the open answer on the Mac.
- **Build on GitHub Actions macOS runners** (Xcode is available there), so the owner's Windows machine is enough.
- **Leaning toward a free Apple ID + AltStore with AltServer on her Mac.** The iPad cannot run an unsigned app. CI builds an unsigned IPA, and AltStore signs it under her Apple ID. The 7-day re-signing happens in the background when AltServer runs on the Mac and both devices share Wi-Fi. Not final: the alternative is a paid account ($99/yr) with TestFlight.

## Rough scope (to be planned properly before building)
- iPad app: PencilKit canvas, multi-page or tall scrolling page, Send.
- Transport: LAN upload to the Mac's learnharness server, reusing the token gate (`LH_ACCESS_TOKEN`, `LH_ALLOWED_HOSTS`, `proxy.ts`).
- Desktop:
  - an opt-in LAN setting (today `electron/main.cjs:236` pins `HOSTNAME` to 127.0.0.1);
  - an upload endpoint;
  - a push of the incoming image into the open question or practice dock (no such channel exists yet).
- CI: macOS workflow that builds the IPA. Optionally, an AltStore source that points at GitHub releases, so updates are one tap.

## Open questions (ask the owner when this resumes)
- Free/AltStore vs paid/TestFlight (final call).
- How the iPad finds and pairs with the Mac (QR code with the token? Bonjour?).
- What Send produces: an image attached to the answer, or a sketch in the existing sketch format (strokes)?
- Which dock or answer receives it when several are open.

## Zero-dev stopgap
Universal Clipboard: copy in GoodNotes on the iPad, then ⌘V in the answer dock on the Mac. Image paste is already supported (`components/learner-image-clipboard.tsx`).
