# Independent UI and UX rating of a desktop email client's signature import menu

You are an outside senior product designer rating this app. Be honest and specific. Everything you need is in this folder. Stay here and work alone.

## What you're looking at

Terno is a minimalist macOS email client (Electron). In Settings → Signatures, a person can import a signature from a Gmail address. Each connected account can have multiple sending addresses, including addresses also available on another account. The demo has two Gmail accounts with six sources. It uses fictional mail. Rate the **{{DESIGN}}** style.

**Rate only the signature import trigger and the menu for choosing the source**, including how they fit into Signatures. The surrounding app, existing signature, and other actions are context. The demo has no live provider, so actual fetching and editing after selection are outside the task.

The screenshots in `shots/` show the same window in light and dark. Each file has a `-light.png` and `-dark.png` version.

| Files | State |
|---|---|
| `s01-signatures` | Signatures, 1440×900 |
| `s02-import` | The open menu |
| `s03-import-small` | A keyboard choice at 1100×700 |

All are rated under one screen, `signature_import`.

**Look at every screenshot, in both modes, at full resolution** (open each image with your image-viewing tool). If you can't view images, stop and say so in your report: don't score from file names.

## Try it yourself

Static shots can't show flow. `harness.mjs` in this folder launches the real app on a throwaway copy of the same mailbox, behind the owner's windows:

```js
import { launch, shot } from "./harness.mjs";
const { page, close } = await launch({ design: "{{DESIGN_ID}}", dark: false, width: 1440, height: 900 }); // page is a Playwright Page
try {
  await shot(page, "my-probe", "probes");
} finally { await close(); }
```

`capture-example.mjs` shows how each state above was reached (its `signaturesPass`). Put your scripts in this folder, your extra shots in `probes/`, and run them with `node`. Read element test ids off the page, not from any source code. Judge what a flow feels like: focus, position kept or lost, number of steps, what the app tells you. Don't time anything: speed is measured elsewhere.

{{HANDS_ON}}

## Rules

- Write only inside this folder. Only close apps you launched; other processes may belong to someone else.
- Don't read the app's source or documents, and don't look for other ratings.
- Rate only the signature import trigger and the source picker.

## The scale

Benchmark against the best of the category: Apple Mail, Mimestream, Superhuman, Spark, Notion Mail, and for craft, Linear.

- **10** best in class, nothing to take away or add
- **8–9** would stand beside those products; small flaws only
- **7** a solid, shipping product with clear rough edges
- **5–6** works, but looks or feels ordinary, or has real problems
- **3–4** problems a user notices every day
- **1–2** broken

Use the whole range and half points. Give equal scores only where quality really is equal. Every claim must point at something you saw, in a named screenshot or a flow you ran.

**A cell's score is its weakest case:** when a screen differs between light and dark, between window sizes or between its shots, score the worst of them and say which.

## What to score

Score the screen `signature_import` on all 11 facets, plus an overall. Each facet has a score and `improve`: **the specific change that would raise that score**, naming what you saw. If you can't support a specific change, say so there rather than inventing one. Only a 10 may leave `improve` empty.

**UI facets**
- `typography`: typeface, scale, weights, line length, rhythm
- `contrast`: color, legibility and accents, in light and in dark
- `placement`: layout, grid, margins, spacing, alignment to a shared line
- `hierarchy`: what draws the eye first, and whether it should; can you tell how the options relate to one another
- `controls`: icons, buttons, chips, menus and their states
- `density`: how much useful content fits, and how fast it can be scanned

**UX facets**
- `efficiency`: steps and effort for the job on this screen, keyboard flow
- `clarity`: can a new user tell which source they are choosing; is the copy plain
- `feedback`: hover, focus, selection and open states
- `consistency`: the same thing looks and behaves the same across the view, and the view fits the app around it
- `accessibility`: legibility, target size, focus, as far as you can judge

Also give the screen in this style a `ui` score, a `ux` score and an `overall`, each with one or two sentences.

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
    "signature_import": {
      "overall": 0,
      "facets": { "typography": { "score": 0, "improve": "" } }
    }
  },
  "strengths": [{ "title": "", "evidence": "" }],
  "issues": [{ "rank": 1, "severity": "high|medium|low", "facet": "typography", "screen": "signature_import", "title": "", "where": "screenshot or flow", "evidence": "", "fix": "" }]
}
```

Give up to 5 strengths and up to 15 issues, the most damaging first. List only real ones: fewer is fine. Mark anything you saw only in one mode.

2. `report.md`, a short critique: your verdict, how it compares to the benchmarks by name, and what you'd change first.

Your final message is only the word `done`, or the reason you couldn't finish.
