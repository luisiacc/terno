# 501. Calendar test team

> lets save that 8 person team calendar testing as a skill for this project for testing the calendar and use them as testers in the future, so i don't have to repeat how to do it

## Design

The [workflow study](../research/calendar-workflow-study.md) records eight simulated roles and their model assignments. [Plan 500](500-calendar-workflows.md) changed the product since that study. The old runner lived in scratch and copied a particular build. Preserve the assignments and user goals in a project skill. Point to it from AGENTS.md so readers of that file, including Claude, can find it. Give each tester only their job and goals. Compare with old findings after collecting independent evidence.

Reuse the web Playwright configuration and demo fixtures. One command runs a tester's scratch probe in its own seeded session. Allocate a separate port and output directory, build from the current checkout, and clean up only files created by that invocation. Keep the runner outside normal test discovery. Record which tasks were attempted, observed results and limits. Do not substitute providers silently or count a missing run as coverage.

## Cost and verification

No app or database changes. The launcher runs on demand with one Playwright worker per invocation. Validate the skill, smoke-test a synthetic task and check failure cleanup, repository paths and roster coverage. No new eight-agent study, live provider actions, sends, deployments, or automatic fixes in this change.

## Revisions after the Codex review

Use an explicit empty backend with four demo accounts and verify a seeded calendar and event. Run one isolated spec outside regular discovery with fresh build and strict port selection. Keep generated files and temporary databases under owned paths. Disable live feed transport. Require a current model lookup for each alias, preserve the original assignments and report incomplete sessions. Put the trigger in the repository skill and AGENTS.md.

## Revisions after code review and verification

Build the incoming mail worker once before the round. Empty backends now skip the template requirement, so each probe can skip global setup. Set the renderer target explicitly and match the browser’s Mexico City time zone. Reject duplicate capture names to protect the initial evidence. An interruption test exposed a leftover preview process when signalling pnpm. The launcher now starts Playwright directly and asks it to shut down before removing its build.

Checked all eight names and model assignments against the study, the skill metadata, local links, skill validation, Node syntax, typecheck and lint. Ran a draft probe and a synthetic roster subscription. A concurrent duplicate capture failed as intended while the subscription succeeded with conflicting inherited build and time zone settings. Neither run replaced the worker. Interrupting a live probe returned 130 and left no temporary build or backend directories. Normal Playwright discovery excluded the probe, and the regular Calendar scheduling from Mail scenario passed.
