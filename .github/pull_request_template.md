Plane: <!-- Add one OPEND work item key here, or leave blank. -->

## Why

Describe the user problem, goal, or issue this PR addresses.

## What changed

Summarize the key code, config, or UX changes reviewers should inspect.

## Validation

List the checks actually run and their results (mark unrun checks explicitly; attach screenshots for UI changes):

- [ ] `npm run typecheck`
- [ ] `npm run build`
- [ ] `npm run lint:ui` for UI changes
- [ ] `npm run storage:check` and `npm run templates:check` for media or template changes
- [ ] Offline unit / integration tests (`node --experimental-strip-types --test ...`)
- [ ] Desktop checks (`npm --prefix desktop run typecheck && npm --prefix desktop run test:updates && npm --prefix desktop run test:tools`) — if `desktop/` changed

## Tracking & Docs

- [ ] No analytics/tracking changes, **or** updated `docs/TRACKING.md` and `tests/tracert-tracking.test.ts` per `AGENTS.md`.
- [ ] Verified no API keys, tokens, emails, or local absolute paths are committed.

## Review follow-up

- [ ] Every review thread has an addressed outcome or a clearly reported blocker.
- [ ] Required CI checks are green and merge conflicts are resolved on the latest commit.
