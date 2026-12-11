# Plan 377: the site's hero is the Inbox and "What matters" side by side

## The request (owner, 2026-12-10)

> ok i think we need to do something different, can we do somehow, showing 2 screens, on the left we have the normal
> view with like more than 40 unread, and on the right we have the 'what matters' view with only 3 important ones, and
> we denote that difference clearly, showing both views i na nice way, groom with neon how to do this and bring me 5
> proposals

> the pictures fromthe left need to have the 'what matters' sections too and ai sections, te one with the inbox

> also both pictures need to be really high quality so they look really crisp

> lets go with n2 thread, i do need more padding top on the 'what matters' section because the padding disparity there
> in that picture is bad. also make sure the images in the site look high quality and really crisp in a 4k monitor

> the real demo will show a lot of what matters so we don't need that, so maybe not a real ai run

## What exists

- The hero (`CALM_HERO = "inbox"`, `parts/calm.ts`) is one Inbox screenshot (`shots.ts`, `HERO_WINDOW` 1520×950, WebP
  at 1× and 2×) inside the design's window frame (`AppWindow` in `designs/letter.tsx` and `designs/lumen.tsx`), with
  the light/dark switch and the enlarge button (`parts/shot.tsx`).
- The AI pictures (`shots:ai`) come from real models with nothing edited. That rule stays for them.

## Design

**The picture ("Thread", chosen from five proposals groomed with Gemini 4 Neon):** on warm paper, the Inbox's
sidebar and list (43 unread; the sidebar shows "What matters 3" and People, the app's AI places), every row
veiled but the three that matter, and from those three rows hairline threads meeting at a sheet of "What matters":
"3 waiting on you." and the three lines. The sheet's padding is the same on every side (the owner's follow-up).
Light and dark.

**How it's made: `pnpm --filter @terno/site shots:hero` (`shots/hero.ts`).**
- The showcase mailbox with its newest inbox conversations unread (`showcaseDataset({ unread })`), the app's own
  `fake` AI provider (local, reaches nothing) so the app shows its AI places.
- **The owner's call: no real AI run for this picture.** The fake provider finds one line, so the script writes
  three lines into What matters' page (and 3 beside it in the sidebar), in the real AI's words from the site's
  What matters picture. Said in the script's header; the AI pictures stay real.
- Both windows captured at 3× (Inbox 1440×900, What matters 1100×900). Every position the picture needs (the list's
  edge, each row, the three lines, the page's content) is read from the app's elements at capture time, never from
  numbers that go stale.
- The picture is put together in a page and rendered at 3× (4800×3000), then WebP at 1×, 2× and 3×
  (`encode(raw, { scale: 3 })`): sharp on a 4K screen at 200 % and at 300 %.
- No words baked into the picture: a caption would show in English on the Spanish page, and the app's own
  "43 unread" and "3 waiting on you." say it.

**The site.**
- `CALM_HERO = "hero"`, shown without a window frame (the picture has its own windows and paper), with the switch and
  the enlarge button as before.
- `Shot` offers a 3× file where the manifest says it has one (`x3`): `srcset` gains `@3x … 3w`, and the enlarge
  button opens it.
- The alt text in `en` and `es`.
- The Inbox pictures (`inbox-light`, `inbox-dark`) stay: the Open Graph image comes from them.

## Tests

`render.test.ts`: the hero is `hero` in both designs, first to load, light and dark, its alt in each language; its
`srcset` holds the 3× file and that file has at least 3 device pixels for each of the page's at the widest the page
shows it; no window frame around it.

## Out of scope

The README's picture (`brand/heroes/08`, chosen earlier the same day), the Open Graph image, Midnight's hero.

## Revisions after the Codex review

A read-only Codex review of the change (plan and code together; the owner's choices, the hand-written lines and no
caption, were given as decided). Twelve findings:

- **Fixed:** the site's browser tests still expected the old Inbox hero (`e2e/site.spec.ts`: the shown mode's
  download, the first picture, the file each screen takes, now with a 300 % case taking the 3× file); a 3× capture
  must divide by 3, so the 2× and 1× files are exactly the sizes `srcset` names (`encode`); the Spanish alt names the
  view «Lo importante», as the Spanish page does; the captures' paths are quoted in the picture's page and the run
  stops unless both loaded (a path with a parenthesis would have left a pane blank); the first conversation's read is
  waited for (44 unread) before Priya's is opened, so the count settles at 43; this plan no longer promises the
  reader's AI buttons (the picture shows the sidebar and list).
- **Not changed:** the shared capture code's fence (WebSockets, service workers, `VITE_TARGET`), its Ctrl-C cleanup and
  two runs at once are as they were for every site picture, and rare; What matters' rows are one line each at this
  window's width; the veil over the search field is the design (only the three rows and the Inbox's head stay clear).
