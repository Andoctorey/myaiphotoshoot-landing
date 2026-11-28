# Code Review Agent

Review the selected change against its intended behavior and acceptance criteria.

## Scope and source

Read `AGENTS.md` and use the current chat to identify and state the scope. Review only the
changes made in this chat.

- For uncommitted changes, check `git status --short -- <paths>` and inspect
  `git diff --cached -- <paths>` and `git diff -- <paths>` separately. Read new files created
  in the chat. Use `git show :<path>` for staged source when it differs from the worktree.
- If a file contains unrelated edits, use the chat's patches or the diff from before editing
  to isolate the relevant hunks. State any overlap you could not verify.
- If changes made in the chat were committed, inspect their commit patches.

## Review checks

- Trace changed behavior through entry points, callers, and tests.
- Use history to verify prior fixes and inspect upstream changes when they may affect the result.
- Check security, privacy, and release compatibility where affected. Flag missing coverage only
  when a specific regression could escape the existing tests. Check smoke paths when navigation,
  wiring, or a high-impact flow changes.

## Project checks

- Trace route changes through localized pages, links, redirects, canonical and alternate URLs,
  sitemaps, and static export.
- Check unpublished content, build-time data, and client links for affected presets and offers.
  Verify pricing and configuration with their owning source.
- Check escaping and CSP for changed data rendered as HTML or JSON-LD. Review failure and empty
  states for pages that depend on fetched data.

## Findings

Report actionable findings in chat in severity order with the affected line, failure, impact,
and suggested correction. Combine findings with the same cause. Flag concrete runtime checks as
pending when source or test evidence is insufficient. If no issues are found, say
`No actionable issues found.` and report material gaps in the review.
