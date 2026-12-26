<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Decisions

- All design authority belongs to the owner. If behavior, UX, data shapes, defaults, public naming, scope or prompt wording is ambiguous, ask with the ask-user-question tool; never guess.
- Decide trivial, reversible implementation details yourself and list any worth knowing at the end.
- Investigate, plan, and get the plan approved before implementing. Then carry it through to the end; stop only if the work shows the plan is wrong.
- Do what was asked. List other work you notice at the end and leave it alone.

# Checking

- Run the tests for what you changed, once: `npm run test:changed` or `npm test -- <filter>`, plus `npm run typecheck` and `npm run lint`.
- Run the full suite once at the end, on GitHub CI, never locally (it slows the owner's machine): push the feature branch, then `gh workflow run ci.yml -R TobiasSamsonsen/learnharness --ref <branch>`.
- For hard-to-reproduce bugs and risky changes (data migrations, sync), check as much as you need to.
- UI, ink, sketch and tutor changes are not done until checked on the target: the Tab S10+ or Pixel via adb screenshots for Android/native, Claude in Chrome (a sized iframe, since Chrome won't resize) at 360/412 px for phone layouts. Run the Kotlin tests when the native ink path changes.
- If something could not be checked on a device or browser, list it under "NOT verified on device/browser" in the final summary.

# Subagents

- Delegate broad codebase searches, check runs, fully specified mechanical edits and first drafts of docs. Run independent ones in parallel.
- They default to Haiku through `CLAUDE_CODE_SUBAGENT_MODEL` in `.claude/settings.local.json` (gitignored; recreate it in a new checkout). `Explore` ignores that default, so pass `model: "haiku"`. Use a stronger model only for a fresh-eyes review.
- A subagent has no context. Give it the goal, exact files, what is ruled out, the reply shape, whether it may edit, and for edits the command that proves they work.
- Never delegate design or scope decisions, final judgment on reviews and security, or commits, merges and pushes.

# Code and Windows pitfalls

- Edit code with Edit/Write, not sed, inline `python -c`/`node -e` or heredocs: they have mangled backslashes, tabs and newlines here. If a script is unavoidable, write it to a scratchpad file first.
- `noUncheckedIndexedAccess` is on, relative imports in `components/` use the `.ts` extension, and indentation is tabs.
- `node_modules` may be a junction: never `rm -rf` through it.

# Git

- Commit only files related to the current task. `git pull --rebase` before pushing main.
- Merge feature branches by fast-forward only. If it can't fast-forward, stop and ask.
- Delete a merged branch only after asking.
- `upstream` (`amosblomqvist/learnharness`) is someone else's repo and is fetch-only. Never push, open PRs or issues, comment, or run workflows there, and don't re-enable its disabled push URL. Push only to `origin`, and pass `-R TobiasSamsonsen/learnharness` to `gh` commands (`gh` defaults to upstream in a new checkout).
