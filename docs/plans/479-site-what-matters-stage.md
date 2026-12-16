# 479 · Site: “What matters” on a stage, three lines in front of the 43

## The request (the owner, verbatim)

> this part looks kind of flat and not so good and premium because of the screenshot, what can be done here to make this part more impactful, maybe improving the screenshot, zooming in, so it looks with more quality, maybe other things.
> get opinion from neon,astra,fable

After the three proposals (Neon, Astra and Fable, mock-ups in `/tmp/terno-scratch/site-wm-hero/`):

> yeah lets do fable option, see which other pictures and screenshots in the marketing app could benefit from this treatmetn as well

## What exists

- The live home page is Horizon (`SITE_DESIGN = "letter"`, `designs/letter.tsx` + `horizon.css`). Its “What matters” part
  (`#what-matters`, title “43 unread. Only 3 need you.”) shows `CALM_WM.shot` = `ai-what-matters` in `AppWindow`: the
  whole 1440 × 900 app window (sidebar + What matters) at 940 px. Lumen (a preview) shows the same picture the same way.
- That picture is a real AI run (`shots:ai`) with six rows (“1 missed. 5 waiting on you.”, Inbox 14), so it disagrees
  with the title; its list fills about a sixth of the frame, and its 14 px lines render at about 9 px (3 px on a phone).
- `shots/hero.ts` already captures the two pieces Fable's direction needs, from the showcase mailbox: the Inbox with
  43 unread (its rows veiled but the three that matter) and What matters' sheet with three lines (written into the page
  in the real AI's words: the owner's call of 2026-12-10, stated in its header). It composes them into `hero` (Lumen's
  hero) or, with `--film`, into the Horizon hero film's frames.
- Midnight (a preview) has its own “What matters” section (`WM_SHOT`, `copy.whatMatters`), and the blog posts use
  `ai-what-matters`: both stay as they are.

## Design (Fable's direction)

**The picture.** A stage the section's full measure wide (1160 × 780 at its widest; first drawn 1160 × 640, see the code
review below) (the follow-ups panel's width and 28 px radius), sky-tinted
(`#dfeaf9 → #eaf2fc → #f3f7fc`, 1 px inset ring), no ridges (the hero and the follow-ups already have them). On it, two
real captures:

- **Behind:** the Inbox's list pane alone (no sidebar, no window chrome) at about its real size, top left, running off
  the stage's foot: “Inbox · All/Unread · 43 unread”, every row veiled but the three that matter.
- **In front:** What matters' sheet (“3 waiting on you.”, the three lines, “21 automated messages”, Earlier) at 70 % of
  the stage (about 1.1× the app's size on a 1160 px stage), one Inbox row lower than the list so its header shows whole,
  with a layered shadow falling on the Inbox. Positions and shadows in `cqw`, so it's one picture at every width.
- **Phone (< 640 px):** the sheet alone and whole on the stage; the Inbox layer isn't shown (and, lazy, isn't fetched).

The title, body and AI note stay as they are; the picture now shows both of the title's numbers.

**Captures.** `hero.ts --stage` (`pnpm --filter @terno/site shots:stage`): the film's state (Lisbon opened, a veiled row,
so the three stay unread; Esc doesn't close the reader in the Split layout), then two small pages rendered at 3×:

- `wm-sheet-{light,dark}`: the sheet's content with 48 px on every side (the hero composition's crop), at 1:1.
- `wm-inbox-{light,dark}`: the list pane's own box (its painted card) to the window's foot, the veil baked in.

Written through `encode(…, { only: ["wm-sheet", "wm-inbox"], scale: 3 })`, so 1×, 2×, 3× and `shots.json` with `x3`.

**Code.**

- `parts/stage.tsx`: `ShotStage({ copy, back, front, sizes })`, a `<figure data-stage>` holding two `Shot`s (back first,
  then front), generic so another part can take the same treatment. The front is the one with tools; the back's are
  hidden. `client.ts`: a stage's front `modechange` sets the back to the same mode, so the light/dark switch turns the
  whole picture.
- `styles.css`: `.shot-stage` layout (cqw positions, the two shadows, the phone rule), the sky as `--stage-sky` with a
  dark value for a dark picture (`:has([data-show=dark])`, or the system's dark on a preview that follows it).
  `horizon.css` and `lumen.css` set their own sky/ring tokens.
- `parts/calm.ts`: `CALM_WM = { front: "wm-sheet", back: "wm-inbox" }`; `letter.tsx` and `lumen.tsx` render
  `ShotStage` in place of `AppWindow`.
- `copy/en.ts` + `copy/es.ts`: alt text for both layers.

## Tests

- `render.test.ts`: the section's picture is a stage with the Inbox behind and the sheet in front, each light and dark,
  each with its alt; after the AI note; once on the page; both files have a 3× file; the old window's checks follow
  `CALM_WM.front`; the “no 3× file” check moves to another picture.
- `e2e/site.spec.ts` (the phone checks): every shown picture whole at its proportions at 390 and 320 px still passes;
  add: at 390 px the stage's Inbox layer isn't shown and the sheet fits the stage; on a desk both show, the sheet in front.
- Visual: screenshots of the section at 1440 and 390 px (Horizon, and Lumen's preview light and dark), looked at.

## Performance

Two images instead of one; together smaller than the 1440 × 900 window they replace (737 × ~410 and ~357 × 900 at 1×).
Both lazy as every picture; the Inbox layer is `display: none` on a phone, so it isn't fetched there. No script beyond
mirroring the mode on a click.

## Other pictures that could take the treatment (surveyed on the live page, 1440 px)

1. **People** (“Every conversation. In context.”): the same problem in full, a 1280 × 800 window with the sidebar shown
   at 940 px, text at about 9 px. The same stage fits: the People list behind, Isabella's page in front. Needs its own
   capture split (`ai-shots.ts`). The strongest next candidate.
2. **Replies and Ask** (the two recordings): already cropped near reading size, but bare white cards on a white page,
   the flatness the follow-ups panel avoids. The stage alone (no back layer) would lift them.
3. Hero film, follow-ups, themes, agents: already composed or framed; no change.

Out of scope here (the owner chooses next): People and the recordings, Midnight's section, the blog's picture.

## Revisions after the Codex review (of the plan)

1. Esc doesn't close the reader in the Split layout (`keyboard.ts`), so the stage keeps the film's state: Lisbon open,
   its row under the veil, the three unread (asserted).
2. The dark sky matched any stage, since each shot's buttons carry `data-show`: scoped to
   `.shot-stage-front > .site-shot[data-show=…]`.
3. Horizon capped its wide figures at 940 px: `.horizon-wide > .shot-stage` takes the full measure (the follow-ups'
   panel's), asserted in e2e.
4. The switch e2e follows `wm-sheet` in Letter and Lumen (Midnight keeps `ai-what-matters`) and checks the back turns too.
5. The phone slot test allows the stage's hidden back; the cut test allows the back running off the stage's foot.
6. The back is scenery: `pointer-events: none` (no mouse-only lightbox), its tools hidden; the front keeps the switch
   and Enlarge.
7. `modechange` doesn't bubble: the listener is on the front shot itself.
8. e2e records a phone's requests from the start: no `wm-inbox`, no dark file, the sheet's light file fetched.
9. Sizes per design (`width: { max, vw }`: Horizon 1160/88vw, Lumen 1024/92vw). Bytes, honestly: at 2× the two
   layers' 2× files are 30 + 74 KB against the old window's 98 KB; a 2× screen showing the sheet at 812 px takes its
   3× file (52 KB), sharper on purpose.
10. Render tests: the AI-placement check includes `wm-*`; a new test covers the stage's layers, alts, 3× and `sizes`.
11. The sheet's alt names the three lines on its own (it's alone on a phone and in the lightbox); `ai-what-matters`
    stays for Midnight and the blog.
12. `.shots-raw-stage/` is ignored.

## What the Codex code review changed

1. **The third row was cut off.** At 1160 × 640 with the Inbox at its real size, Theo's row (the lowest of the three)
   fell under the stage's foot, so the picture showed two of the three. The stage is now 1160 × 780, the Inbox at 0.88
   and the sheet centred. The composition lives once in `parts/stage-geometry.ts` (`STAGE`): the capture fails if a row
   of the three ends below the foot at that scale, and `render.test.ts` checks the cqw in styles.css against it.
2. The stacking e2e couldn't fail (`elementFromPoint` skips a `pointer-events: none` layer): it turns the back's hit
   testing on to check, and a real click on the back leaves the lightbox closed while one on the sheet opens it.
3. Every 1×/2×/3× file of both layers and modes is read and its width checked against the manifest.
4. `sizes` follow each design's real widths (`StageWidths`): Horizon's 720 px tablet cap no longer asks for a 3× file a
   2× one covers.

Not changed: on a phone the Enlarge button is hidden over a part's picture (a tap on it still enlarges), as every other
part's picture on the site (`site-tools-none`); a keyboard way to enlarge there is a site-wide follow-up, not this
section's.

## Test results

- `render.test.ts`: 185 pass; 4 fail on HEAD too (the theme counts: the app has 26 themes since the Christmas ones, the
  site's tests expect 24).
- `e2e/site.spec.ts`: 102 pass; 9 fail on HEAD too (at 320 px the page is 337 px wide). The two picture-slot tests
  failed once in a crowded full run and passed alone and in the next full run (load, not this change).
