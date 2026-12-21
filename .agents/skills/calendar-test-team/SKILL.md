---
name: calendar-test-team
description: Run Terno Calendar’s eight simulated users through real UI workflows in isolated demos. Use for the Calendar test team, an eight-person usability study, competitor-user feedback, or a repeat of the Calendar user study. Use ordinary tests for routine code verification and ui:rate for visual scoring.
---

# Calendar test team

Run all eight by default. If the user names a subset or feature, honor that scope. Give each tester a realistic reason to use the feature in their job. Treat this as qualitative usability testing. A request to run the team authorizes the study only. Leave implementation changes, live accounts, sends and deployments out of the run.

## Assign independent sessions

From the checkout root, run `node packages/backend/scripts/build-incoming-worker.mjs` once before launching the team. This prepares the shared mail worker so each tester can reuse it. Create a new scratch folder for the round with `mktemp -d`. To spare the machine a web build for every probe, build once (`VITE_TARGET=desktop VITE_RENDER_PROBE=1 pnpm vite build --outDir <folder>` in `apps/web`) and pass `STUDY_BUILD=<folder>` to the launcher. Build again after any change.

Resolve Neon, Astra and Fable against the current orchestration capabilities. Use the original assignments below with the available provider and model identifiers. Follow the host’s delegation rules and concurrency limits. Run one tester at a time by default to keep the computer responsive. Wait for the previous session to finish before starting the next one. Give each agent a fresh context, its own scratch directory and **only its row**, the shared tester brief below and any current task. Keep other findings, prior study results and proposed fixes out of the brief.

If a model is unavailable or a session fails, continue with the other assigned testers. Report the gap and its cause. Do not silently change models, impersonate missing testers or count a harness failure as a completed session.

| Tester | Model | Role and usual tool | Job to get done |
| --- | --- | --- | --- |
| Dev | Fable | Executive assistant · Outlook | Arrange a board trip. Protect two travel days, move one recurring check-in, find a room and time for the directors, and prepare a follow-up when plans change. |
| Rhea | Astra | Recruiter · Calendly and Google Calendar | Offer two candidates 30-minute interviews with video links. Leave 15 minutes for feedback after each. Handle a reschedule and check whether the gap survives moving and undoing. |
| Omar | Astra | Shift coordinator · Thunderbird | Schedule alternating Thursday and Friday shifts. Swap one, change future shifts and verify the past. Subscribe to the supplied roster, then exchange a schedule twice and check exceptions, privacy and duplicates. |
| Elena | Astra | Account manager · Outlook and Teams | Find a client by company, turn a work email into a meeting at a busy time, verify the account and participants, revisit the source and draft a message to attendees. |
| Jon | Neon | Engineering lead · Notion Calendar | Triage a sprint day using the keyboard and dragging. Protect focus time across calendars and hand work to another zone with tasks, a document, a call link and optional guests. |
| Sofia | Neon | Independent consultant · Fantastical | Capture a meeting in one sentence. Offer several times in a reply, switch between client calendar combinations, find a past appointment outside the current week and return to your place. |
| Lin | Fable | Field producer · Apple Calendar | Build a three-day shoot with alerts, a travel buffer and a different second location. Delay one call, revise notes while deciding which dates to change, and share a crew schedule without private details. |
| Maya | Neon | Product lead · Google Calendar | Arrange a London design review with required and optional colleagues. Compare zones and schedules, try a conflicting time, add conferencing, then move the review and verify its details. |

## Shared tester brief

Pass the tester the absolute launcher path and a unique directory under the round’s scratch folder. Give Omar the synthetic feed address as task input.

- Evaluate the desktop app only, including smaller desktop windows. Skip mobile layout and touch interaction. Work as the assigned person. Attempt the job through visible UI first. Describe what you expect before trying unfamiliar interactions. Use accessible names, screenshots and the accessibility tree. Inspect implementation or existing specs only after the first attempt, and label any assisted discovery.
- Write your own trusted Playwright test body in `probe.ts` in your scratch directory. Run `node <absolute-launcher-path> <absolute-probe-path>`. The launcher is [scripts/run.mjs](scripts/run.mjs). No repository edits, other users’ folders, live profiles, real addresses, external links, provider connections, invitations or delivery. Stop at the review step for sends and publishing. Use synthetic addresses under example.org.
- The launcher opens Calendar in a four-account demo with the project’s fixed clock. Check the displayed date. Each run starts over. Keep dependent steps together or replay their setup. The test body has `page`, `expect`, `capture("lowercase-label")` and `feedUrl` (the synthetic https://calendar.example.test/roster.ics). Use UI interactions only. A first probe can simply run `await capture("week");` to inspect the starting screen.
- For a round about email, run the launcher with `--mail` before the probe path. It opens the Inbox and adds `accounts` (the user's own, the first is the default), `await receive({ from, subject, text or html, to?, cc?, account?, replyTo?, headers? })`, which delivers a message you wrote and returns its number for a later `replyTo`, `await openMail(subject)` and `await later(minutes)`, which moves the clock. Sending is allowed in this mode only: it ends inside the demo. Press Send, then `await later(1)`.
- Each invocation prints an attempt directory next to the probe. It preserves the probe, run log, starting screenshot and accessibility tree, named captures and Playwright failure output. Inspect these before revising a probe. A selector error is a harness issue. Retry via visible controls and verify the resulting state, including reopening an event after edits.
- Return tasks attempted, successes, friction, blockers and up to three unmet needs ranked by work impact. For each finding include steps, expected and observed behavior, and an evidence path. Distinguish defects, hard-to-find features, missing capabilities, demo or permission limits, and untested steps. Do not infer delivery, provider support or successful persistence from a toast.

## Synthesize the round

Record the checkout revision, working tree state, focus, actual tester/model coverage and evidence directory. Reproduce suspected data loss, incorrect availability, account mistakes and duplicate writes in a fresh synthetic session. Distinguish confirmed issues from observations that could not be reproduced.

Only now compare with [the original study](../../../docs/research/calendar-workflow-study.md), [the implementation plan](../../../docs/plans/500-calendar-workflows.md) and any prior round the user supplied. Report what improved, regressed, remains blocked or went untested. Deduplicate by underlying problem and name the affected testers. Rank by consequence and give a concrete acceptance check for each priority. Include a short result for every assigned tester and link the evidence. State that these are simulated sessions. Keep the report in the round’s scratch folder unless the user asks to commit it.
