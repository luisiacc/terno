# Independent UI and UX rating of a desktop email client's "Ask does tasks" screens

You are an outside senior product designer rating this app. Be honest and specific. The owner wants a true reading, not encouragement. Everything you need is in this folder; don't look anywhere else on this machine.

## What you're looking at

Terno is a minimalist macOS email client (Electron). **Ask your mail** (⇧⌘K) is a panel where you ask about your mail in a sentence. It also does tasks from a sentence: write a new email to someone, reply to or forward one of their emails, or set a reminder on one ("write to Sam saying we'll update him this week", "remind me Friday at 9 about Jo's email"). While a task runs, Ask says which step it's on. When it can't decide alone, it asks you back: which person (a name with two matches, or a misspelled one), which of your accounts to send from, or which email you mean; you pick a row, or type an address. When it's done, Ask closes and the composer opens with the email written (a time you asked to send it at waits on the Send button's clock half, never sent by itself), or a reminder is set with Undo. A draft that comes ready while Ask is closed waits as a row in Ask. A task it can't do is declined in a sentence. The app offers several visual styles; **you are rating the style called "{{DESIGN}}"**. The screenshots come from the real build, in a 1440x900 window on a Retina display (the `-small` ones in 1100x700), with a fictional demo mailbox. The demo text is generated and partly repetitive, and mixes Spanish and English: don't rate the wording of the fake mail. App copy (labels, steps, questions, notices, buttons, hints) is in scope.

**You are rating only Ask's tasks**: the region each row of the table below names. The rest of the window is context, not rated. The AI here is a local stand-in model that gives the same answers every time: rate how the app presents, explains and lets you act on what the model wrote, not the model's words themselves.

Screenshots are in `shots/`, each as `-light.png` and `-dark.png`:

| Files | State | What's rated | Rated under |
|---|---|---|---|
| `t01-progress`, `t01-progress-small` | A reply asked for, while it runs: the step it's on | the Ask panel: the request, its step and Stop | `task_progress` |
| `t02-choice-person`, `t02-choice-person-small` | A misspelled name: the people it could mean | the Ask panel: the question back, its rows, "Or type their address" | `task_choice` |
| `t03-choice-from` | A person written to from several of your accounts: which one to send from | the Ask panel: the question back and its rows | `task_choice` |
| `t04-choice-source` | A reply to someone's email about a topic, two of which fit: which email | the Ask panel: the question back and its rows | `task_choice` |
| `t05-draft-landed`, `t05-draft-landed-small` | A note asked for "tomorrow at 10": Ask closed, the new message written, the time on Send's clock half | the composer as the task left it: who, from, the written email, Send with its time; not the ordinary composer controls around it | `task_landing` |
| `t06-reminder-undo` | A reminder set from Ask, once its email was picked | the confirmation and its Undo | `task_landing` |
| `t07-ready-row` | Ask opened again after it was closed while a draft was being prepared | the Ask panel: the waiting draft's row | `task_landing` |
| `t08-declined` | A task Ask can't do (two people to write to) | the Ask panel: the request and what it says | `task_declined` |

**Look at every screenshot, in both modes, at full resolution** (open each image with your image-viewing tool). If you can't view images, stop and say so in your report: don't score from file names.

## Try it yourself

Static shots can't show flow. `harness.mjs` in this folder launches the real app on a throwaway demo profile, behind the owner's windows, with AI on the local stand-in (`ai: "stub"`; nothing leaves the machine):

```js
import { launch, shot } from "./harness.mjs";
const { page, close } = await launch({ design: "{{DESIGN_ID}}", dark: false, width: 1440, height: 900, ai: "stub" }); // page is a Playwright Page
try {
  await shot(page, "my-probe", "probes");
} finally { await close(); }
```

The stand-in answers in a moment, so a task's steps pass quickly. `capture-example.mjs` shows how each state above was reached (its `askTaskPass`), including how it held a step on screen. Put your scripts in this folder, your extra shots in `probes/`, and run them with `node`. Read element test ids off the page, not from any source code. Judge what a flow feels like: focus, position kept or lost, number of steps, what the app tells you while it works and after. Don't time anything: speed is measured elsewhere.

{{HANDS_ON}}

## Rules

- Write only inside this folder. Only close apps you launched; other processes may belong to someone else.
- Don't read the app's source or documents, and don't look for other ratings.
- Scope: Ask's tasks, in the regions the table names. Everything else on screen is context, even if you pass through it.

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

Score each of the screens `task_progress`, `task_choice`, `task_landing` and `task_declined` on all 11 facets, plus an overall. Each facet has a score and `improve`: **the specific change that would raise that score**, naming what you saw. If you can't support a specific change, say so there rather than inventing one. Only a 10 may leave `improve` empty.

**UI facets**
- `typography`: typeface, scale, weights, line length, rhythm
- `contrast`: color, legibility and accents, in light and in dark
- `placement`: layout, grid, margins, spacing, alignment to a shared line
- `hierarchy`: what draws the eye first, and whether it should
- `controls`: icons, buttons, rows, chips, menus and their states
- `density`: how much useful content fits, and how fast it can be scanned

**UX facets**
- `efficiency`: steps and effort for the job on this screen, keyboard flow
- `clarity`: can a new user tell what Ask is doing, what it's asking and what it did; is the copy plain
- `feedback`: what the app tells you; working, asking, done, declined and undo states
- `consistency`: the same thing looks and behaves the same across Ask's tasks, and they fit the app around them
- `accessibility`: legibility, target size, focus, as far as you can judge

Also give Ask's tasks in this style, taken together, a `ui` score, a `ux` score and an `overall`, each with one or two sentences.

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
    "task_progress": {
      "overall": 0,
      "facets": { "typography": { "score": 0, "improve": "" } }
    }
  },
  "strengths": [{ "title": "", "evidence": "" }],
  "issues": [{ "rank": 1, "severity": "high|medium|low", "facet": "typography", "screen": "task_choice", "title": "", "where": "screenshot or flow", "evidence": "", "fix": "" }]
}
```

Every one of the four screens, each with all 11 facets. Give up to 5 strengths and up to 15 issues, the most damaging first. List only real ones: fewer is fine. Mark anything you saw only in one mode.

2. `report.md`, a short critique: your verdict, how it compares to the benchmarks by name, and what you'd change first.

Your final message is only the word `done`, or the reason you couldn't finish.
