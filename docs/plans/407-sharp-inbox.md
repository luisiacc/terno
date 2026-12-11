# Sharper opening Inbox

> the video in the hero section needs to be higher quality , specially the initial photo of the email app, needs to be higher quality

Plan 403 has 4320×2700 real app captures, lossy WebP posters and a 1920×1200 canvas saved as JPEG before video compression. The opening softens when playback starts on a Retina display. Keep the 3× source, render lossless intermediate frames, downsample once with Lanczos, and encode higher quality H.264 for both modes. Use a 3456×2160 rendition on high-density screens with the smaller version for phones and standard density. Make the responsive opening posters lossless WebP, keep the Inbox sharp longer before defocusing. Preserve zoom, replay, the existing timings and reduced motion. No other demos or app changes.

Compare the decoded first frame to the source at display size, verify sizes and single-rendition requests, inspect both palettes and run site typecheck, lint, build, unit and targeted browser tests.

## Revisions after the Codex review

Render both sizes directly from the 4320×2700 PNG sequence. Choose once on play by physical display width. Keep the moving rows opaque and clear their slots as they leave, with the background defocusing before the gather.
