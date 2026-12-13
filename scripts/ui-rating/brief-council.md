# Independent UI and UX rating of a desktop email client's reply guardrails and Send later option

You are an outside senior product designer rating this app. Be honest and specific. The owner wants a true reading, not encouragement. Everything you need is in this folder; don't look anywhere else on this machine.

## What you're looking at

Terno is a minimalist macOS email client (Electron). This rating covers three quiet helpers in its reply composer, which opens inline in the reader under the conversation:

- **A line above Send** when something is almost certainly wrong with a reply, naming what and offering one fix, with a × to dismiss it for this draft. It starts with a small icon for its kind, on the same column as the "Show quoted text" chevron above it. It checks three things, with no AI: someone in the conversation replied after the message you're answering and you haven't read it ("Ben replied 3 minutes ago · Read it", which shows that message and keeps your draft); someone you added wasn't on the message being quoted ("Cy will see the earlier messages quoted in this reply · Remove quoted text"); you mention an attachment but nothing is attached ("You mention an attachment, but nothing is attached · Attach a file"). Otherwise nothing shows, and Send is never blocked.
- **The file you sent before**: when the message you're answering asks you to send a file again, a row of its own under the reply's text, above the "Show quoted text" line, offers the file you sent that person before: the file as a chip (a click opens it), who asked for it and when you sent it ("Ana asked for this · sent Oct 15"), Attach, and a ×. A different offer, "Add … to Cc", for people the message had in Cc that a plain Reply leaves out, sits at the far end of the "Show quoted text" line.
- **Don't send if they reply**: in a reply's Send later menu (the clock beside Send), a switch at the top, above the times, with one line under it saying what happens. A reply scheduled with it on isn't sent if someone answers the conversation first; the draft comes back instead. The reader's line for a scheduled reply says "· unless they reply"; its row in the drafts strip (the line of drafts above the message list's rows), where room is short, says "· if no reply". The scheduled reply's own menu, opened from that line, has the same switch, which turns the condition on or off for that reply without closing the menu.

The app offers several visual styles; **you are rating the style called "{{DESIGN}}"**. The screenshots come from the real build, in a 1440x900 window on a Retina display (`-small`: 1100x700), with a fictional demo mailbox. The demo text is generated and partly repetitive, and mixes Spanish and English: don't rate the wording of the fake mail. App copy (labels, headings, buttons, hints) is in scope.

**You are rating only these three helpers**: the line above Send with its icon, action and ×; the offered file's row above the quoted-text line (with the Cc offer on that line below it); the Send later menus' switch row, and the scheduled reply's line in the reader and its drafts-strip row. The rest of the composer, the reader, the list and the sidebar are context, not rated.

Screenshots are in `shots/`, each as `-light.png` and `-dark.png`:

| Files | State | Screen | Rated region |
|---|---|---|---|
| `c01-replied`, `c01-replied-small` | a reply to Ana's message being written, after Ben answered it (the conversation was marked unread by hand) | `before_send` | the line above Send: its icon, "Ben replied … · Read it" and its × |
| `c02-quote` | a reply with someone new added in Cc while the quoted history stays | `before_send` | the line above Send: its icon, "Cy will see the earlier messages quoted in this reply · Remove quoted text" and its × |
| `c03-attachment` | a reply that says it attached notes, with nothing attached | `before_send` | the line above Send: its icon, "You mention an attachment, but nothing is attached · Attach a file" and its × |
| `c04-file-offer`, `c04-file-offer-small` | a reply to Ana, who asks for the proposal again | `file_offer` | the row under the reply's text: the file's chip, "Ana asked for this · sent Oct 15", Attach and ×; and "Add Bob to Cc" at the far end of the "Show quoted text" line below it |
| `c05-send-later`, `c05-send-later-small` | a follow-up reply with the Send later menu open | `send_unless_reply` | the menu's "Don't send if they reply" row and its switch, and how it sits with the times above it |
| `c06-scheduled` | that reply scheduled for tomorrow with the switch on | `send_unless_reply` | the reader's "Reply scheduled · … · unless they reply" line and the drafts strip's row for it |
| `c07-scheduled-menu` | that scheduled reply's own menu, opened from the reader's line | `send_unless_reply` | the menu's header ("Sends … unless they reply") and its "Don't send if they reply" row with the switch on, at the top above the times |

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

`capture-example.mjs` shows how each state above was reached (its `councilPass`). The mailbox gets no new mail while it runs, so the "replied" line is reached on mail already there, as the capture does. Nothing you send or schedule leaves the machine. Put your scripts in this folder, your extra shots in `probes/`, and run them with `node`. Read element test ids off the page, not from any source code. Judge what a flow feels like: focus, position kept or lost, number of steps, what the app tells you. Don't time anything: speed is measured elsewhere.

{{HANDS_ON}}

## Rules

- Write only inside this folder. Only close apps you launched; other processes may belong to someone else.
- Don't read the app's source or documents, and don't look for other ratings.
- Scope: the line above Send, the offered file's row, the Send later switch (in a reply's menu and a scheduled reply's) and the scheduled reply's line and strip row. Everything else on screen is context, even if you pass through it.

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

Score each of the screens `before_send`, `file_offer` and `send_unless_reply` on all 11 facets, plus an overall. Each facet has a score and `improve`: **the specific change that would raise that score**, naming what you saw. If you can't support a specific change, say so there rather than inventing one. Only a 10 may leave `improve` empty.

**UI facets**
- `typography`: typeface, scale, weights, line length, rhythm
- `contrast`: color, legibility and accents, in light and in dark
- `placement`: layout, grid, margins, spacing, alignment to a shared line
- `hierarchy`: what draws the eye first, and whether it should; does the helper get noticed when it matters without pulling the eye from the message being written
- `controls`: icons, buttons, chips, menus and their states
- `density`: how much useful content fits, and how fast it can be scanned

**UX facets**
- `efficiency`: steps and effort for the job on this screen, keyboard flow
- `clarity`: can a new user tell what each helper is telling them, why it's there and what each action and the × will do; is the copy plain
- `feedback`: hover, focus, on and off states; what the app shows after each action (Read it, Remove quoted text, Attach, ×, scheduling, the switch turned on a scheduled reply); undo
- `consistency`: the same thing looks and behaves the same across the three helpers, and they fit the composer and the app around them
- `accessibility`: legibility, target size, focus, as far as you can judge

Also give these helpers in this style a `ui` score, a `ux` score and an `overall`, each with one or two sentences.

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
    "before_send": {
      "overall": 0,
      "facets": { "typography": { "score": 0, "improve": "" } }
    }
  },
  "strengths": [{ "title": "", "evidence": "" }],
  "issues": [{ "rank": 1, "severity": "high|medium|low", "facet": "typography", "screen": "before_send", "title": "", "where": "screenshot or flow", "evidence": "", "fix": "" }]
}
```

Every one of the three screens, each with all 11 facets. Give up to 5 strengths and up to 15 issues, the most damaging first. List only real ones: fewer is fine. Mark anything you saw only in one mode.

2. `report.md`, a short critique: your verdict, how it compares to the benchmarks by name, and what you'd change first.

Your final message is only the word `done`, or the reason you couldn't finish.
