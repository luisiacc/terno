# Plan 502: the phone crashed whenever iOS woke it

## The request (owner, 2026-12-19, verbatim)

> i've filed some failiure reports from terno on mobile , how do we look into those

> yes fix the crash, also investigate other possibilities of similar failiures, fix them all, and prepare a new
> testflight build

## What the reports say

TestFlight has eight crash reports (App Store Connect: `betaFeedbackCrashSubmissions`), from builds 202612141914 to
202612182302. All eight are one crash, on the main thread:

    Swift runtime failure: Unexpectedly found nil while implicitly unwrapping an Optional value
    startReactHeadless() (HeadlessStart.swift:15)
    LifecycleCenter.wakeJS()

`startReactHeadless` (plan 381) passed `RCTDevMenuConfiguration.default()`. A Release build has no dev menu, so React
Native's `defaultConfiguration` returns nil there (`RCTDevMenu.mm`, the `#else` of `RCT_DEV_MENU`), though its header
promises a value. Swift trusts the header and ends the app. In a Debug build there is a value.

`wakeJS` runs for an app refresh, a silent push, and a notification's tap or action. The argument is worked out before
the call, so it crashed with React Native already running too. Plan 381 had verified the headless start only by building it.

## Design

- **The host starts from Objective-C** (`HeadlessHost.mm`), where nil is handed on, as React Native's own start with a
  window hands it on. `HeadlessStart.swift` keeps finding the factory and calls it.
- **Dictation's microphone** (`terno-speech`'s `Microphone.m`): `AVAudioEngine`'s `installTap`, `prepare` and `inputNode`
  answer a state they refuse with an Objective-C exception (measured on a Mac: `com.apple.coreaudio.avfaudio`, the process
  ends). Objective-C sets the engine up and stops it, catches what it raises and undoes what was set up; the composer gets
  the `audio` failure it already words.

## The audit

Every Swift, Objective-C++ and C++ file of the phone's modules, read for what ends an app: a promised value that is nil,
a forced unwrap or cast, a continuation resumed twice, a completion called twice, an Objective-C exception, a wrong thread.

| Where | Looked at | Result |
|---|---|---|
| `terno-lifecycle` | the headless start | the crash: fixed |
| `terno-lifecycle` | push, refresh and response completions | each is taken out under the lock before it's called: once |
| `terno-speech` | the microphone's set-up and stop | could end the app: fixed |
| `terno-speech` | a cancel in mid-phrase | ended the request twice, with the microphone still on it: fixed |
| `terno-speech` | `run.feeding!` | set on the line before, under the same lock |
| `terno-socket` | continuations | one answer each (`settleTrust`, `hold`, `Once`) |
| `terno-socket` | a task made on an invalidated session, a bad port or host | measured: no exception |
| `terno-feedback` | `MainActor.assumeIsolated` | only on the main queue |
| `terno-iap`, `terno-image` | unwraps, buffer sizes | guarded |
| `terno-sqlite`, `terno-text` | exceptions through SQLite's frames, views outside their buffer | held and rethrown; checked |

## Tests

- `src/native-modules.test.ts`: no Swift of ours asks for `RCTDevMenuConfiguration`'s default, or touches the
  microphone's engine past `TernoMicrophone`.

  Both fail on the Swift from before this plan.
- By hand, with Release builds in an iOS 26.1 simulator, before and after the fix:

| Check | Before | After |
|---|---|---|
| `[RCTDevMenuConfiguration defaultConfiguration]`, asked in lldb | nil | nil |
| a notification tapped with the app behind | the process ends at `HeadlessStart.swift:15`, as in the reports | the app opens, same process |
| the headless start called after launch, before a scene connects | trap (`EXC_BREAKPOINT`) | it returns; the scene then draws on that host, and no second one starts |

  A Debug build hides this crash: check a wake in Release. A silent push to a simulator doesn't test it: iOS hands it over
  as a background fetch and connects a scene, so `startReactHeadless` never runs (breakpoints). A tapped notification does.
- `Microphone.m` on a Mac, with an engine that raises at each step in turn: a failure comes back, nothing is left running or
  tapped. With a real engine (manual rendering): it starts, stops and starts again.
- Not measured: a real silent push or app refresh on a phone, and the microphone changing while dictation starts.

## Out of scope

Android's modules (not shipped).

## Revisions after the Codex review

1. An exception after the tap was installed left the tap and the engine as they were, and unwound through Swift: the engine's
   set-up moved from Swift inside `EXUtilities.catchException` to `Microphone.m`, which undoes it.
2. `teardown` ended the phrase's request while the microphone still fed it, then ended it again: the microphone lets go
   first, and each request ends once.

The headless start had no findings (`RCTRootViewFactory` keeps a host that exists).
