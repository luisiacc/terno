# Plan 378: the site's AI tools part shows an answer, in Claude, then ChatGPT, then Gemini

## The request (owner, 2026-12-11, verbatim)

> you and neon come up with 5 propositions for this graphic here so it looks better

Then, choosing among the five:

> lets do n5 Ask, instead of Claude code just say Claude, and also have an interval where its substituted with an
> animation after X seconds with a chatgpt dot, then gemini, make that animation smooth

## What exists

- The home page's "Stop pasting emails into your AI tools." part (`CALM_EARLY`, `id: "agents"`) draws
  `parts/agents-art.tsx`: three cards joined by hairlines (Claude Code, Codex, Claude Desktop, then Terno at Read only,
  then the accounts), "Only while Terno is running" under them. Letter shows it in the column, Lumen in its stage
  (`bare`).
- The blog uses the same drawing (`agents-art` blocks and heroes), and its captions describe that diagram ("Claude Code,
  Codex, and Claude Desktop connect locally over MCP…"), so the blog keeps it.
- `client.ts` is the site's only script (plan 97); the page is complete HTML without it.
- The CSP refuses inline `style` attributes (render test).
- Terno's MCP server is local stdio (`packages/mcp/src/serve.ts`); its search tool is `search_emails`.

## Design

### The picture
A new drawn part, `parts/agents-ask.tsx` (`AgentsAsk`), replaces `AgentsArt` in that home-page part only. It shows the
result rather than the wiring:

- **A window:** one window, the design's paper, hairline and soft lift. Its title bar has three quiet dots and the AI
  app's mark and name: **Claude**, then **ChatGPT**, then **Gemini**.
- **The conversation:** a question you typed (`›`), then the tool call as a chip (Terno's logo · `search_emails`), then
  Read only with the shield. Below that, the answer: a hairline on its left, a bold name leading each line, and the
  accounts each line came from as account diamonds.
- **The foot:** the laptop icon with "On this computer, only while Terno is running" on one side, and on the other the
  three apps' marks in small tiles. The one on screen is full strength and the others are faint.

### The three conversations
Each is honest to the demo mailbox (`shots/showcase.ts`), the same people the page's pictures show.

1. **Claude.** "What did Marta and Priya ask me for this week?"
   - Marta: whether dinner with Alex on Saturday still works (Personal).
   - Priya: the headline wrapped after "made" and the third photo swapped for the workshop shot (Studio).
2. **ChatGPT.** "Has Isabella paid the invoice yet?"
   - Half is on its way: she sent it by bank transfer, due to arrive by Friday; the rest follows when the product
     pages go live (Studio, across two conversations).
3. **Gemini.** "What's due by Friday?"
   - Theo: comments on the Q4 roadmap draft by Friday (Northwind).
   - Nadia: the onboarding screens before Thursday's design review (Northwind).

Names (Claude, ChatGPT, Gemini, `search_emails`) aren't translated. The questions and answers are in `en` and `es`.

### Is it true for every app shown?
- **Claude:** Claude Desktop and Claude Code connect today (one click).
- **ChatGPT:** ChatGPT's desktop app runs local stdio MCP servers through its Codex settings (it shares Codex's
  configuration), and Codex is one click in Terno.
- **Gemini:** Gemini CLI runs local stdio servers from `mcpServers` in its `settings.json` (its docs), so it connects the
  way the agents copy already promises ("or another app on your computer that runs local MCP servers").

### The motion
- **Without the script:** the page shows Claude's conversation and nothing moves.
- **With the script:** `client.ts` steps `data-ask` on the figure 0 → 1 → 2 → 0 every 6 s.
- **The crossfade:** CSS fades it. Each of the three conversations, and each title-bar identity, sits in one grid cell,
  so the window's height is the tallest of the three and never jumps.
  - The outgoing one fades and rises 4 px in 220 ms.
  - The incoming one fades in and settles from 6 px below in 520 ms (`cubic-bezier(.2,.7,.2,1)`), in a cascade: the
    title first, then the question (+70 ms), the tool call (+140 ms) and the answer (+210 ms).
  - The foot's tile for the app shown brightens in step.
- **When it stops:** it moves only while the figure is on screen (`IntersectionObserver`) and the tab is visible
  (`visibilitychange`). It doesn't move at all when the reader asks for reduced motion: the site's rule already turns off
  transitions, and the script doesn't start the cycle.
- **Inactive conversations:** they get `visibility: hidden` once faded, so they can't be selected or found with ⌘F.

### Assistive technology
The figure stays one picture (`role="img"`) with one sentence that covers all three apps. What changes inside it is
hidden from assistive technology, so nothing is announced every 6 s.

### Marks
`agent-marks.tsx` gains `GeminiMark`. Its path is simple-icons' `googlegemini` (CC0), the same source as the other two.
It is filled with Gemini's blue-to-violet gradient, which takes a unique id per instance (`useId`).

## Tests

- **Render test** (`render.test.ts`), in every language and calm design:
  - The part draws `[data-illustration=agents-ask]`, one picture with its label.
  - It names Claude, ChatGPT and Gemini, with marks in the order claude, openai, gemini (title bar, then foot).
  - It shows the three questions, the Read only word (still the app's own), `search_emails`, and the foot's words.
  - It has no inline style.
  - Without the script, Claude's conversation is the one shown (`data-ask="0"`).
  - The blog still draws the old connector.
- **e2e** (`site.spec.ts`):
  - On `/`, with motion allowed, `data-ask` moves to 1 within about 7 s, and the conversation on screen is the visible
    one.
  - With reduced motion it stays at 0.
  - On a phone the window fits inside the screen.

## Perf and resources

- One `setTimeout` chain that runs only while the figure is visible and the tab is shown, and stops otherwise.
- The animation moves only opacity and transform. No new requests and no images.

## Out of scope

- The blog's connector drawing and its captions.
- The section's words: "Add Terno to Claude Code, Codex or Claude Desktop in one click" stays true, since one-click
  setup is for those three.
- Midnight's design, which has its own agents part.

## Revisions after the Codex review

The plan's critique (12 points) changed:

- **The answers say only what the mail says** (3). Isabella *sent* the first half ("Half is on its way", not "Half of
  it"); the question is "What's due *by* Friday?", and the Spanish says *para el viernes* for Theo's deadline.
- **"Read only" is the default, not a promise** (2). The sentence for assistive technology says "read only unless you
  allow more" (tested). The foot's "On this computer, only while Terno is running" is the connector's, as before.
- **A reader's way to stop it** (4, WCAG 2.2.2). The foot's marks are buttons outside the picture, named by their app,
  `aria-pressed` on the one shown, in a group named "Example shown". One shows its app's conversation and stops the
  cycle for good; they're disabled in the HTML and enabled by client.ts, so without the script there's no button that
  does nothing. With reduced motion they still switch, with no motion.
- **The sentence for assistive technology carries the substance** (5): the three questions, in a stable sentence that's
  never re-announced.
- **No gap, no sinking** (6). The one leaving (`data-ask-out` for 400 ms) fades and lifts 4 px in 180 ms; the one
  arriving rises from 6 px below in 480 ms, starting at 140 ms (title), 180, 230 and 280 ms, so they don't overlap and
  don't leave the window empty for long. The durations stay above the app's 100 ms cap: the owner asked for a smooth
  animation on the site, which isn't the app's UI.
- **Every tick checks again** (7): on screen (at least half, `threshold: 0.5`), tab shown, motion allowed, not stopped by
  a pick. One timeout pending at most.
- **Geometry tested** (8): the drawing's box and the footer's hold through 0 → 1 → 2 → 0 (e2e).
- **Phone and Lumen fit** (9). The phone test checks that every part of the drawing, of every conversation, is inside
  it and the screen, at 390 and 320 px, on `/`, `/es/` and each design.
- **Keyed by app** (10). `agentsAsk.chats` is `{ claude, chatgpt, gemini }`, so a language can't reorder or drop one
  without a type error.
- **The CSP while it moves** (11). The cycle's e2e runs with motion and fails on any console error; both Gemini marks
  fill from their own gradient id (render test).
- **Deterministic tests** (12). Playwright's clock for the cycle (off screen it stays; a hidden tab stays; a pick stops
  it), a browser without JavaScript for Claude's whole conversation and disabled marks, and the settled visibility of
  the content itself rather than its wrapper. The old connector's assertions moved to a blog page that still draws it.

Not changed:

- **The names stay "ChatGPT" and "Gemini"** (1). That's the owner's call, and both connect to a local stdio server
  (ChatGPT's desktop app through its Codex settings, Gemini CLI by its `mcpServers`). The section's words keep naming the
  three one-click apps.

Found while testing:

- **No transitions on the first style.** Chrome animated the drawing on load: all three conversations faded from shown
  to hidden, inside the container query's container. So transitions apply only once the drawing has moved
  (`data-ask-live`, set on the first change).
- **The fit check skips boxless elements.** A Gemini mark's gradient has no box of its own.

## What the Codex code review changed

Nine findings; eight fixed, each with a test:

- **Most of it on screen** (1). The observer asked only whether it intersected; it now needs half of it on screen
  (`intersectionRatio >= 0.5`, thresholds 0 and 0.5). e2e: with a sliver at the screen's foot it waits.
- **Focus rings at full strength** (2). Only the mark inside a button of an app not shown is faint, never the button
  and its focus ring.
- **The conversations as text** (3). A list only assistive technology reads, outside the picture: each app, its
  question, each line and its account. It's still, so nothing is announced as the picture moves (render test).
- **Focus holds it** (4). While a mark has keyboard focus the cycle waits, so a mark's pressed state never changes
  under the reader. e2e: focused, it stays; Enter picks.
- **Fewer timeouts** (6). Under reduced motion a pick leaves no cleanup timeout.
- **Each line's account** (7). The copy gives each answer line its own `from`, drawn after the line in its colour (the
  render test checks each line against its account).
- **Settled styles in the tests** (8). The tests check opacity 1 as well as visibility. A pick under reduced motion is
  checked at once, with no waiting.
- **Text inside the window** (9). The phone test checks every line of text against the window that would clip it, not
  only element boxes. The text for assistive technology isn't drawn, so the fit check skips it.

Not changed:

- **Picking the outgoing app again within 180–400 ms** (5) makes it settle downward instead of rising. That's rare and
  harmless (the round cap).

Found while testing:

- **No dollar figure.** "No price before pricing" caught "$4,200" in Isabella's answer. The answer now says only that
  she sent it, since a dollar figure above pricing reads as Terno's price.
