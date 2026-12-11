# From the Inbox to What matters

> ok in the hero section instead of what we currently have lets have a video of the full email inbox shown, then some mind of animation selecting some of the unread ones and selects 3 and converts them to the what matters 3 items, with a nice animations and transitions(use hyperframes if needed)

Replace Horizon’s illustration. Keep Lumen’s Thread (377) and Horizon’s mountain landscape (398). Use the same local showcase capture as 377, with 43 unread and all three featured conversations unread. Show the full app, lift those rows in sequence, then carry them in reading order to the corresponding real What matters rows. The three example summaries are the approved site demo, not a live model run. Use the actual app UI and measured geometry, deterministic frame rendering and silent H.264 in both modes. Keep a responsive high-resolution poster, zoom, theme switch, replay and static alternatives for reduced motion and no script. No app or main checkout changes.

Inspect start, selection, transfer and finish in both themes. Check counts and unread state at capture time. Run site typecheck, lint, build, render and browser tests including playback, zoom, mobile, Spanish and accessibility. Keep short, play once in view and avoid loading both clips.

## Revisions after the Codex review

Open Jonah’s conversation instead of reading one of the three. Verify unread flags and order, capture complete target rows in the same order, and keep the whole reader in the opening frame. Pause and resume on visibility changes. Use the local capture pipeline and FFmpeg (HyperFrames reports no remaining usage).

## Code review and verification

Review found the zoom player lost the playhead, reduced motion could leave it playing and original subjects showed through during lift. Move the same player into the dialog and back, close and pause on reduced motion, and cover the original rows with opaque moving slices before gathering. Browser tests check player identity, playback and changing motion preferences in zoom. Inspected both rendered movies at the first lift, gather and final frame, plus desktop and phone layouts.

Site build, typecheck and lint passed. 192 unit tests passed. The targeted browser run passed 27 with one inactive waitlist test skipped. Rechecked playback after revisions, centering the midpoint explicitly for the short-window demo test.
