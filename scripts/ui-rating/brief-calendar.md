# Independent UI and UX rating of a desktop email client's Calendar

You are an outside senior product designer rating this app. Be honest and specific. The owner wants a true reading, not encouragement. Everything you need is in this folder; don't look anywhere else on this machine.

## What you're looking at

Terno is a minimalist macOS email client (Electron). **Calendar** is a second surface beside Mail, off until the user turns it on in Settings → Calendar. Once it's on, a Mail · Calendar switch sits at the top of the sidebar (⌘1 and ⌘2 go between them), and Mail stays exactly where it was left.

- **Views:** Week (the default), Day, Month and List, from the toolbar or the keys `w`, `d`, `m`, `l`; `t` is today, `j` and `k` (or the arrows) the next and previous stretch. The sidebar has a month to pick a day from and the calendars, each with a check to show or hide it.
- **Events:** an event opens in an inspector on the right, beside the grid rather than in a dialog, and every change is saved as it's made (a text field when it's left or Return is pressed). A repeating event asks there which occurrences a change reaches. ⌘Z undoes a change exactly. A new event is made by pressing `c`, the + in the toolbar, or dragging a span on the grid; it's kept once it has a title. Events can be dragged to move and their foot dragged to resize, snapped to 15 minutes.
- **Guests:** an event in one of the user's email accounts' calendars can have guests. Saving tells nobody: Send invitations (or Send update, after a change they'd see) sends them from that account, and each guest's answer shows once they reply.
- **Calendars:** this mailbox has two of Terno's own calendars, kept on this Mac, one for each of two email accounts, each in its account's color.

The app offers several visual styles; **you are rating the style called "{{DESIGN}}"**. The screenshots come from the real build, in a 1440x900 window on a Retina display (`-small`: 1100x700), with a fictional demo mailbox and calendar. The clock is fixed at Thursday 22 October 2026, 4 PM. The demo's names and places are invented: don't rate them. App copy (labels, headings, buttons, hints) is in scope.

**You are rating Calendar**: its sidebar (the switch, the month, the calendars), its toolbar, the Week, Day, Month and List views, the inspector, and Settings → Calendar. Mail, and the rest of Settings, are context, not rated.

Screenshots are in `shots/`, each as `-light.png` and `-dark.png`:

| Files | State | Screen |
|---|---|---|
| `k01-week`, `k01-week-small` | the week at rest, opened from Mail with ⌘2 | `calendar_week` |
| `k02-event-inspector` | an event with three guests open in the inspector: the invitations were sent, two guests answered | `event_inspector` |
| `k03-new-event` | a new event made with `c`, its title typed and not yet kept | `event_inspector` |
| `k04-day` | Day | `calendar_day_month` |
| `k05-month` | Month | `calendar_day_month` |
| `k06-list` | List | `calendar_list` |
| `k07-settings` | Settings → Calendar | `calendar_settings` |

**Look at every screenshot, in both modes, at full resolution** (open each image with your image-viewing tool). If you can't view images, stop and say so in your report: don't score from file names.

## Try it yourself

Static shots can't show flow. `harness.mjs` in this folder launches the real app on a throwaway copy of the same mailbox and calendar, behind the owner's windows:

```js
import { launch, shot } from "./harness.mjs";
const { page, close } = await launch({ design: "{{DESIGN_ID}}", dark: false, width: 1440, height: 900 }); // page is a Playwright Page
try {
  await page.keyboard.press("Meta+2"); // Calendar
  await shot(page, "my-probe", "probes");
} finally { await close(); }
```

`capture-example.mjs` shows how each state above was reached (its `calPass`). Nothing you send leaves the machine. Put your scripts in this folder, your extra shots in `probes/`, and run them with `node`. Read element test ids off the page, not from any source code. Judge what a flow feels like: focus, position kept or lost, number of steps, what the app tells you. Don't time anything: speed is measured elsewhere.

{{HANDS_ON}}

## Rules

- Write only inside this folder. Only close apps you launched; other processes may belong to someone else.
- Don't read the app's source or documents, and don't look for other ratings.
- Scope: Calendar's sidebar, toolbar, views and inspector, and Settings → Calendar. Everything else on screen is context, even if you pass through it.

## The scale

Benchmark against the best of the category: Apple Calendar, Fantastical, Notion Calendar, Google Calendar, Mimestream and Superhuman, and for craft, Linear.

- **10** best in class, nothing to take away or add
- **8–9** would stand beside those products; small flaws only
- **7** a solid, shipping product with clear rough edges
- **5–6** works, but looks or feels ordinary, or has real problems
- **3–4** problems a user notices every day
- **1–2** broken

Use the whole range and half points. Give equal scores only where quality really is equal. Every claim must point at something you saw, in a named screenshot or a flow you ran.

**A cell's score is its weakest case:** when a screen differs between light and dark, between window sizes or between its shots, score the worst of them and say which.

## What to score

Score each of the screens `calendar_week`, `event_inspector`, `calendar_day_month`, `calendar_list` and `calendar_settings` on all 11 facets, plus an overall. Each facet has a score and `improve`: **the specific change that would raise that score**, naming what you saw. If you can't support a specific change, say so there rather than inventing one. Only a 10 may leave `improve` empty.

**UI facets**
- `typography`: typeface, scale, weights, line length, rhythm
- `contrast`: color, legibility and accents, in light and in dark
- `placement`: layout, grid, margins, spacing, alignment to a shared line
- `hierarchy`: what draws the eye first, and whether it should
- `controls`: icons, buttons, toggles, fields, menus and their states
- `density`: how much useful content fits, and how fast it can be scanned

**UX facets**
- `efficiency`: steps and effort for the job on this screen, keyboard flow
- `clarity`: can a new user tell what things are and what each control will do; is the copy plain
- `feedback`: selection, hover, focus, saving, undo, and what the app shows after each action
- `consistency`: the same thing looks and behaves the same across the views, and Calendar fits the app around it
- `accessibility`: legibility, target size, focus, as far as you can judge

Also give Calendar in this style a `ui` score, a `ux` score and an `overall`, each with one or two sentences.

## Deliverables

Write both files in this folder:

1. `report.json`, valid JSON, exactly this shape:

```json
{
  "viewed_all_images": true,
  "hands_on": ["what you actually tried, one line each"],
  "overall": { "score": 0, "why": "" },
  "ui": { "score": 0, "why": "" },
  "ux": { "score": 0, "why": "" },
  "screens": {
    "calendar_week": {
      "overall": 0,
      "facets": { "typography": { "score": 0, "improve": "" } }
    }
  },
  "strengths": [{ "title": "", "evidence": "" }],
  "issues": [{ "rank": 1, "severity": "high|medium|low", "facet": "typography", "screen": "calendar_week", "title": "", "where": "screenshot or flow", "evidence": "", "fix": "" }]
}
```

Every one of the five screens, each with all 11 facets. Give up to 5 strengths and up to 15 issues, the most damaging first. List only real ones: fewer is fine. Mark anything you saw only in one mode.

2. `report.md`, a short critique: your verdict, how it compares to the benchmarks by name, and what you'd change first.

Your final message is only the word `done`, or the reason you couldn't finish.
