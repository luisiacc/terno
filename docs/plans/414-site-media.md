# Site media delivery

> can you check that our images and videos are the most optimized they can be without loosing quality
>
> ok do those, then push and deploy it

Plans 97, 403 and 405 serve local static media. The audit found early gallery downloads, ignored byte ranges and one-day caching even on versioned media. Use native deferred image loading for gallery images, recompress the six lossless posters and seven press PNGs with decoded pixel checks, and extend caching on explicitly versioned successful media. Support single byte ranges on the small MP4 assets when the binding ignores them. Keep normal requests streaming and preserve validators. No changes to video encodes, resolutions or layout.

Test the Worker, browser playback, gallery and cold requests. Compare pixels and sizes, run site lint, typecheck and build and verify production headers and actual range bytes.

## Revisions after the Codex review

Promote visible cloned images on interaction so detached decode can finish. Scope cache policy to published versions and bump the flow posters. Keep the lossless encoder in the generator. Limit range fallback to the ten known films, test a 4 MiB ceiling, validators, offsets and actual served playback.

## Code review and verification

Review found a revalidated 304 response could lose the extended cache policy. Reproduced with a failing regression test and applied the same cache policy to unchanged representations. All 13 decoded RGBA hashes matched. Saved 108,794 bytes across six posters and 32,238 across seven press files. Video files are unchanged. The Worker may read the entire local clip for a partial response if static assets ignore Range. A unit check bounds each film below 4 MiB.

Site tests passed (249 passed, one skipped), plus 18 targeted browser checks, typecheck, lint and build. Rechecked Worker tests after the cache fix. Verified gallery screenshots and a cold selection on desktop and phone, including a dark system preference. Phone tests wait for visible windows and accept unloaded hidden slots.
