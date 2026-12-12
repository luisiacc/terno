# Plan 424: the phone's clear sky

## The request

> we need our nice looking sun like we do on desktop in here when nothing needs me, centered in the middle of the screen

(with a screenshot of the phone's What matters saying "Hoy no hay nada que te necesite." over the newsletters' row and the Earlier and coming-up pills, and nothing else).

## What exists

- The desktop's clear What matters (plan 222): `ClearSky` (`apps/web/src/components/what-matters/clear-sky.tsx`) draws the horizon (an SVG: a hairline, the sun's dotted arc, the sun in the palette's `star` with a soft glow, placed by the hour; resting half-hidden at the arc's feet before 6:00 and after 18:00), the sentence of what you're free until (`freeUntil(nextUp(moments, now))`), and "Clear day No. n" counted in `localStorage`. Its logic, `apps/web/src/lib/clear.ts` (`momentsOfList`, `nextUp`, `nextChange`, `sunPlace`, `ARC`, `countClearDay`), imports nothing of the app; `freeUntil` is already in `@terno/client/when` (plan 375).
- The phone's What matters (`app/(tabs)/(matters)/index.tsx`): with `todayBadge(counts) === 0` its lead says `today.empty` at the top, the rows (if any), the newsletters' row and the pills under it. `react-native-svg` is in the app. The phone's palette has no `star`.

## Design

1. **One sky's logic:** `clear.ts` moves to `@terno/client/clear` (with its tests); the web's `~/lib/clear` re-exports it, as `~/lib/when` does. `countClearDay`'s storage is a two-method interface (no DOM `Storage` type in the shared package); with no `localStorage` (the phone) it counts nothing.
2. **The phone's `ClearSky`** (`ui/clear-sky.tsx`): the desktop's horizon drawn with `react-native-svg` in the same 440 × 120 box (never wider than the desktop's), and the same sentence under it (the desktop's text-lg semibold: 20 pt, 600, the ink). The horizon is hidden from VoiceOver; the sentence is the screen's summary. The clock is read when the screen is shown (`useShown`: in front, the app active) and again at `nextChange` while it is; hidden, nothing waits. No clear-day number: the phone keeps no small per-device store to count in (out of scope).
3. **Where:** a clear What matters draws the sky in the lead's place. With no item rows drawn under it (only the newsletters' row and the pills, as in the owner's screenshot), the sky and what follows sit in the middle of the screen: the list's content grows to the screen, and its header (the sky at its foot) and an empty footer share the space above and below. With rows drawn (uncounted ones ahead, Earlier or Coming up opened), it heads the list as the lead did, and scrolls with it.
4. **The sun's colour:** the palette gains `star`, Atelier's (kit.css `--star`: oklch(0.588 0.119 47) light → `#b56439`, oklch(0.82 0.14 80) dark → `#f3b94c`).

## Tests

- `packages/client/src/clear.test.ts` (moved): unchanged.
- `ui/clear-sky.test.tsx`: the sentence is `freeUntil`'s for the moments; nothing ahead says "Nothing on the horizon." with the sun at the arc's top at noon; the horizon is hidden from VoiceOver; the words change when the moment passes (one timer to `nextChange`); a hidden screen arms nothing.
- Seen on the simulator in light and dark: clear with rows under the sky, and clear with only the newsletters' row and the pills (centred).

## Perf and resources

One SVG of five shapes. One timer, only while the screen is shown, to a known moment; no polling.

## Out of scope

- The clear-day number on the phone.
- The desktop's clear sky (unchanged).

## Codex's code review

1. The centred group sits about 60 pt above the screen's middle (the list keeps 120 pt for the tab bar), and a refresh failure's Retry line moves it up by half its height: kept. The tab bar floats over the bottom of the screen, so the group is centred in the space you see, between the title and the bar; the simulator's screenshots look right. A failed refresh keeps the last answer and says so under it, as the list always has.
2. On Android the notification shade blurs the window while the app stays active, so the one wait can run under it: kept, rare; it's one wait to a known moment, never a poll.
3. The clock's test couldn't tell a minute's poll from the one wait, nor a screen hidden while mounted: it now checks the one wait is to the moment itself, and that hiding the screen clears it. Both fail with the old code changed back.
4. The noon and VoiceOver checks were thin: the sun's height at noon (the arc's peak) is checked, and the horizon's hiding on both platforms and the sentence's summary role.
