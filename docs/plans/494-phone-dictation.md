# 494 · Phone dictation in drafts

> on the phone, when on draft mode and clicking the microphone, we need a better experience, it just says 'escuchando' we need to sow a nice soundwave bars tehre like aps like codex and claude do.
>
> also for the quality of the audio and the transcription, i know claude does something that improves it, see waht we can do to improve the accuracy of it

## What exists

Plan 462 §3 keeps speech in memory on the phone. Both recognizers already send levels up to 15 times a second. Each changed level redraws the composer for a small change to the mic's border. Equal samples disappear, so a quiet room cannot advance a history. The status says Listening even during permission and finalization.

The phone passes formatting defaults (es-MX and en-US) ahead of the phone's region. iOS minimizes system audio processing with measurement mode. It already asks for dictation and punctuation. Android takes the first free-form candidate. Neither knows how a recipient's name is spelled.

## Design

- Give the space between the active mic and Done to a short history of rounded, centered bars in the accent. Show actual samples, newest on the right. Silence settles to dots. Keep Listening as one accessible status and as visible text when motion is reduced or levels have yet to arrive. Keep both ways to stop, the keyboard bar's geometry and the existing ghost and save behavior. Distinguish starting and finishing.
- Give samples their own subscription outside the composer's snapshot. One bounded strip, driven directly by native events, with no per-sample React renders or independent loop. Dispose with the session.
- For availability and start, use the phone's regional tag when it matches Terno's language, otherwise the catalog default. Keep same-language installed model fallback. Use the normal recording mode on iOS to allow the system's microphone processing. Ask Android 13+ for quality formatting with punctuation, keeping a raw fallback.
- Give on-device recognition a small bounded vocabulary of valid To recipient display names at the tap, on every phrase. Exclude addresses, hidden recipients, body and subject. Never rewrite the user's words after recognition. Keep both platforms strictly on device. No new permissions, files, provider or network access.

## Tests and performance

Cover level ordering and repeated silence, stale sessions, cleanup, render counts, accessible controls, motion settings, locale selection, vocabulary limits and native configuration. Typecheck and lint, build the touched native code and inspect the bar in light and dark with synthetic audio levels. Real-device accuracy requires paired trials with the same speech in quiet and noisy rooms.

## Out of scope

Desktop, cloud speech, model downloads, automatic AI rewrites, a second audio capture path and changes to the draft editor.

## Revisions after the Codex review

- Start the pending state at the tap. Guard repeated starts and settle Send during permission or startup. Android waits for readiness or evidence of speech. Give the native 2.5 second final deadline room before falling back to ghost text. Test delayed formatted results, Stop and stale callbacks.
- The iOS SDK excludes duckOthers from record. Use default recording without that option. Both platforms can prioritize the device region inside the existing native language selection and keep the catalog region as fallback.
- Take only short, deduplicated names from valid To addresses. Reuse them through replacement requests, never during Android's capability check. Ask for both formatted and raw results, taking the first nonblank one.
- Keep the localized status available throughout listening. A single path carries the bars. Missing or stalled Android levels fall back to text with one cancellable deadline. Verify render counts, cleanup, Spanish and reduced motion. A physical phone is needed to compare word and name errors, punctuation and final latency.
