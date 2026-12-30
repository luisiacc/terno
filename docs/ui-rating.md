# The UI rating

How Terno's everyday screens are scored, and the bar they have to hold (plan 158); the AI screens are a set of their own (plan 161).

## The rule

**Every score, on every rated screen, in every rated style, from both raters, is at least 9 out of 10, on one commit, in two whole rounds in a row.** The second round confirms the first, so a lucky pass can't count; if it falls short, the commit hasn't passed. A series that changes how a rated screen looks or behaves re-rates the styles it touches before it's done, and all of them before a release.

## The screens and styles

Styles: Lumen, Atelier, macOS, Graphite, Relief and Prism.

Screens: `split_inbox`, `conversation`, `reply_draft`, `new_message`, `list_layout_inbox`, `search`, `command_palette`, `multi_select`, `row_menu`. `scripts/ui-rating/capture.mjs` holds exactly which states are shot, in light and dark, including a 1100x700 window.

Most flows are shared between styles, so raters don't repeat them. Lumen, the default, gets the full hands-on pass. The other styles are rated hands-on only on what they change (where new message lives, the list header, search, the quick filters, the row, category suggestions, the reader's header, the reply controls), with particular care on contrast.

## The AI set (plan 161)

A second set rates the AI features on their own, on Pro's real models: Dev mode's Pro AI on the keys in the owner's `.env` (plan 161, "Real models"). The local stand-in (`scripts/ui-rating/model-stub.mjs`) stays for tests and the smoke, and by name (`--ai stub`). Rounds of this set run only these screens, and raters score only the AI part of each (the brief names the region); the rest of the window is context. What's rated is how the app presents the model's words and lets you act on them; the words themselves only where the app could have shown them better. Real rounds aren't byte-comparable with stub rounds or with each other: `round.json` records the models.

| Screen | Shots | Rated region |
|---|---|---|
| `summary` | `a01-summary` ◆ | the summary card |
| `ai_draft` | `a02-draft-prompt` ◆, `a03-draft-written` ◆ | ⌘J: the instruction typed in the reply's body with its AI mark lit; then the strip and the draft written in its place (plan 163) |
| `ask` | `a04-ask-answer` ◆ | the Ask panel: answer, citations, sources |
| `actions` | `a05-actions-preview` ◆, `a06-actions-undo` | an action's preview, then its undo |
| `today` | `a07-today`, `a08-today-digest` | Today and the newsletter digest |
| `followups_replies` | `a09-followup`, `a10-reply-ready` | the follow-up line with Nudge; Reply ready with Use |
| `ai_settings` | `a11-filter-ai`, `a12-writing-style` | Create a filter with AI; Writing style |

◆ also at 1100x700 (`-small`). `scripts/ui-rating/capture.mjs` (`aiPass`) holds the states; each waits for its real ready state, and a state the app can't reach fails the capture.

Plan 163 changed what `a02` and `a03` shoot, as the owner asked for a new ⌘J (the file names are the same, so rounds before it aren't comparable on `ai_draft`): `a02` was ⌘J's row with the instruction typed in its field; it's now the reply ⌘J opened, the instruction ("friday works for me, ask him to send the address of the flat") typed in its body, and the composer's AI mark lit (`[data-testid=compose-ai][data-ready]`). `a03` is reached by ⌘J again rather than Return, and shows the strip and the draft that replaced the instruction. The instruction reads as one on this machine (it asks him), so neither state waits on the fast model. A gap filled in place isn't a rated state (no `a03b`: adding a shot changes the set every round is gated on); it's in plan 163's gallery.

How it runs:

- `launch({ ai: true })` reads `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `JEV_API_KEY` from `TERNO_RATING_ENV` (default `/Users/Luis/projects/emailclient/.env`) and hands them only to the Electron it starts, with `TERNO_TEST_DEV_AI=1` (Dev mode on the frozen build: the demo mailbox, never packaged). Its first launch turns on Settings → Dev mode → Pro AI, then Summarize new mail, follow-ups, Prepare a reply and the daily digest, and turns sender icons and automatic updates off; the rated launch checks those settings survived. `launch({ ai: "stub" })` sets up the stub instead (Ollama at it, its model, Test). No key is printed or written: output, logs, `round.json` and what leaves a rater's room are redacted, and `close()` fails if the throwaway profile held one.
- The clock: the backend starts at the demo's own instant, 22 October 2026 16:00 UTC, and runs on (`TERNO_TEST_NOW`, honored only in the demo mailbox); the window reads the same fixed instant, in UTC. Every round sees the same days.
- Only the model's own requests leave: the backend logs every network decision (`TERNO_TEST_NET_LOG`, demo mailbox only). On real models the capture fails on any AI request not to a provider in use over https (Anthropic, OpenAI, JEV with its key), anything else off loopback, or any request the window's fence refused; on the stub, on anything off loopback, any AI request not to the stub, or a task the stub doesn't know.
- The demo mailbox is unchanged: every AI screen reaches its state on the mail the everyday set already rates.
- No consent step (2026-11-08, the owner's decision in plan 131): a cloud model asks nothing before mail goes to it, so the capture clicks no Continue anywhere. The summary, ⌘J's draft, Ask's answer and the action's checked preview are reached straight from the ask; the screens, shots and states are the same as before.

```sh
pnpm ui:rate --screens ai --out /tmp/terno-scratch/rating/ai-r04   # the AI set on real models, with brief-ai.md (--ai stub: the stand-in)
pnpm ui:gate /tmp/terno-scratch/rating/ai-r00
node scripts/ui-rating/capture.mjs lumen /tmp/shots --screens ai   # the shots alone
```

Without `--screens`, everything is the everyday set, as before. A round's `round.json` freezes its set, screens, shots and the hashes of its brief, capture, stub and demo; the gate checks reports and evidence against it, never against a report's own list. AI scores compare only with AI scores.

## The Put away set (plan 282)

Put away gets a set of its own, `--screens putaway`: one screen, `put_away`, five states (`p01` the Inbox with its line about mail put away from someone you've written to, `p02` Put away opened from its Review, `p03` a conversation your own rule archived with its reason box, `p04` one Terno filed into a hidden category with its box, `p05` that in 1100x700). No AI: the set rates how the app explains what it moved and lets you undo it.

Every launch, the capture's and a rater's, starts from a seed (`--seed`, default `/tmp/terno-scratch/rating/pa-seed`): the desktop's demo mailbox as its first launch makes it (AI off), plus a week of mail the user's rules and Terno's own filing put away. Its launches read the clock at the AI set's instant (`UI_RATING_CLOCK`, harness `clock`), so that week is always this week. Make the seed once, and again whenever the store's schema changes:

```sh
pnpm --filter @terno/backend-dev exec tsx src/put-away-seed.ts --out /tmp/terno-scratch/rating/pa-seed
pnpm ui:rate --screens putaway --out /tmp/terno-scratch/rating/pa-r01
pnpm ui:gate /tmp/terno-scratch/rating/pa-r01
```

## The council set (plans 433–435)

The composer's guardrails and Send later's condition get a set of their own, `--screens council`: three screens, `before_send` (`c01` the line above Send after Ben replied, `c02` quoted history reaching someone new in Cc, `c03` a file mentioned and none attached), `file_offer` (`c04` the file you sent Ana before, offered on the quote's line beside "Add Bob to Cc") and `send_unless_reply` (`c05` the Send later menu open with "Don't send if they reply", `c06` the reply scheduled with it, in the reader and the drafts strip); `c01`, `c04` and `c05` also in 1100x700 (`-small`). No AI. Each rater hears the rated region of each shot (`brief-council.md`).

Every launch starts from a seed (`--seed`, default `/tmp/terno-scratch/rating/council-seed`): the desktop's demo mailbox as its first launch makes it (the demo edition, AI off), plus four conversations on Acme Studio dated up to the AI set's instant, read on its clock as Put away's are. The demo mailbox gets no mail while it runs, so `c01` is reached on mail already there: the conversation is read on showing, marked unread by hand (⌘⇧U leaves Ben's newest message unread), and Ana's message answered from its own menu. Make the seed again whenever the store's schema changes:

```sh
pnpm --filter @terno/backend-dev exec tsx src/council-seed.ts --out /tmp/terno-scratch/rating/council-seed
pnpm ui:rate --screens council --out /tmp/terno-scratch/rating/council-r01
pnpm ui:gate /tmp/terno-scratch/rating/council-r01
```

## The Ask tasks set (plan 446)

Ask doing a task from a sentence gets a set of its own, `--screens asktask`, on the local stand-in only (`--ai stub`, its default: the states hold a step at the stand-in and pick from the demo's ties, which a real model can't promise). Four screens, eight states, with `brief-asktask.md`:

| Screen | Shots | Rated region |
|---|---|---|
| `task_progress` | `t01-progress` ◆ | Ask while a reply runs: "Searching your mail for sprint planning…" and Stop |
| `task_choice` | `t02-choice-person` ◆, `t03-choice-from`, `t04-choice-source` | the question back and its rows: a misspelled name (Ricardo Flroes: both of Ricardo Flores's addresses), which account (Isla Shah at Acme, written to from three), which email (Isla's two sprint plannings) |
| `task_landing` | `t05-draft-landed` ◆, `t06-reminder-undo`, `t07-ready-row` | the composer a task opened, its Send later time on Send's clock half; the reminder's snack with Undo; a draft that came ready while Ask was closed, as a row |
| `task_declined` | `t08-declined` | a task Ask declines (two people to write to) |

◆ also at 1100x700 (`-small`). `scripts/ui-rating/capture.mjs` (`askTaskPass`) holds the sentences and states. Each waits for its real ready signal and a state the app can't reach fails the capture. The demo mailbox is unchanged: every state is reached on its own people and mail. The progress step is the loop's second turn held at the stand-in (`stub.hold`), the search done; the ready row is the plan's request held while Ask's close button is pressed. The stand-in plans a task the way the offline model does (`packages/ai` `fakePlanTask`, `fakeTaskTurn`), and two names as two people. The network rules are the AI set's on the stub.

```sh
pnpm ui:rate --screens asktask --ai stub --out /tmp/terno-scratch/rating/asktask-r01
pnpm ui:gate /tmp/terno-scratch/rating/asktask-r01
node scripts/ui-rating/capture.mjs lumen /tmp/shots --screens asktask   # the shots alone
```

## The signature import set (plan 488)

The `signatures` set rates the Import from Gmail trigger and source menu in Settings → Signatures. It captures the resting and open states at 1440×900 and a keyboard choice at 1100×700, each in light and dark. Two demo accounts include a shared alias and a long address. There is no Gmail connection. Keep the same seed across rounds. Create it in a new directory.

```sh
pnpm --filter @terno/backend-dev exec tsx src/signatures-seed.ts --out /tmp/terno-scratch/rating/signatures-seed
pnpm ui:rate --screens signatures --out /tmp/terno-scratch/rating/signatures-r01
pnpm ui:gate /tmp/terno-scratch/rating/signatures-r01
```

## The Calendar set (plan 475)

Calendar runs one rater at a time by default. It covers desktop windows only. It gets a set of its own, `--screens calendar`: five screens, eight states, with `brief-calendar.md`. No AI.

| Screen | Shots | State |
|---|---|---|
| `calendar_week` | `k01-week` ◆ | the week of the rating's instant at rest, opened from Mail with ⌘2 |
| `event_inspector` | `k02-event-inspector`, `k03-new-event` | the launch review open in the inspector (three guests, the invitations sent, two answered); a new event made with `c`, its title typed and not yet kept |
| `calendar_day_month` | `k04-day`, `k05-month` | Day and Month by their keys |
| `calendar_list` | `k06-list` | List |
| `calendar_settings` | `k07-settings` | Settings → Calendar |

◆ also at 1100x700 (`-small`). `scripts/ui-rating/capture.mjs` (`calPass`) holds the states. The new event's title is cleared and left after its shot, so nothing is added.

Every launch starts from a seed (`--seed`, default `/tmp/terno-scratch/rating/calendar-seed`): the desktop's demo mailbox as its first launch makes it (the demo edition, AI off), with Calendar on and a month of events around the rating's instant, read on its clock as Put away's are. The demo's two IMAP accounts give the two Terno calendars, in their accounts' colors. The week holds timed and all-day events (one over three days, one repeating yearly), an overlapping pair, the weekday stand-up (a repeating event) and the launch review with guests, its invitations sent through stage 6's own send and two answers read as their REPLYs are. Every event goes through the backend's `CalendarService`, as the app's own calls do. Make the seed again whenever the store's schema changes:

```sh
pnpm --filter @terno/backend-dev exec tsx src/calendar-seed.ts --out /tmp/terno-scratch/rating/calendar-seed
pnpm ui:rate --screens calendar --out /tmp/terno-scratch/rating/calendar-r01
pnpm ui:gate /tmp/terno-scratch/rating/calendar-r01
```

## What's scored

Each screen gets an overall and eleven facets. Each facet has a score and `improve`, the specific change that would raise it, so a low number always says what to do.

| | Facet | What it covers |
|---|---|---|
| UI | `typography` | typeface, scale, weights, line length, rhythm |
| UI | `contrast` | color, legibility and accents, in light and in dark |
| UI | `placement` | layout, grid, margins, spacing, alignment to a shared line |
| UI | `hierarchy` | what draws the eye first, and whether it should |
| UI | `controls` | icons, buttons, chips, menus and their states |
| UI | `density` | how much useful content fits, how fast it scans |
| UX | `efficiency` | steps and effort for the job, keyboard flow |
| UX | `clarity` | can a new user tell what things do; is the copy plain |
| UX | `feedback` | selection, draft, error and undo states |
| UX | `consistency` | same thing looks and behaves the same everywhere |
| UX | `accessibility` | legibility, target size, focus |

The scale is in `scripts/ui-rating/brief.md`: 10 is best in class, 8 to 9 stands beside Apple Mail, Mimestream, Superhuman, Spark, Notion Mail and Linear, 7 is a solid product with clear rough edges. **Don't change the scale or the brief to reach the bar.** A rewording that moves scores makes every earlier number meaningless.

## Running a round

```sh
git commit ...                                     # a score belongs to a commit
pnpm ui:rate --out /tmp/terno-scratch/rating/<id>  # about 30 minutes, four raters at a time
pnpm ui:gate /tmp/terno-scratch/rating/<id>        # writes summary.md; exit 1 below the bar
```

`--designs lumen,macos` and `--raters codex` narrow a round while working. Only whole rounds pass the rule. Styles are rated in their own colors ("Style colors"), even where a new install starts Lumen in plan 98's GitHub palettes.

## Keeping the raters independent

The scores mean something only if the raters can't be led. `rate.mjs` holds this:

- Each rater starts in a new session in an empty, randomly named folder outside the repo, with only a shell's environment: no `AGENTS.md`, no memory, no user settings, hooks or MCP servers, nothing kept afterwards.
- It sees only the brief, that round's screenshots and a harness to run a frozen copy of the build, also outside the repo. It never sees an earlier score, how many rounds there have been, what changed or what the bar is.
- Raters have shell access for the app's sake, so the brief also tells them to stay in their folder. That's an instruction, not a wall.
- Claude and Codex rate at the same time and never see each other's work.

Rules for whoever runs it:

- **Never tell a rater** the target, the last score or what you fixed, and never send it back to reconsider.
- **A new round needs a code change,** apart from the confirming round. Re-rolling an unchanged commit until the numbers land proves nothing. Keep every round, and log it in the plan.
- **Fix the app, not the evidence.** Don't change the demo data or what's captured to flatter a screen, and don't drop a feature to raise a score without the owner's say.
- **Raters can be wrong.** A finding that contradicts a product rule (`AGENTS.md`) goes to the owner rather than into the code. It stays in the numbers until then.
- **Report the numbers as they are,** including what stayed under the bar.

## Sending providers

The `senders` set covers Accounts, a saved login, provider selection, SMTP2GO, Cloudflare and custom SMTP in a smaller window. The demo has public addresses only. No message is submitted.

```sh
pnpm --filter @terno/backend-dev exec tsx src/senders-seed.ts --out /tmp/terno-scratch/rating/senders-seed
pnpm ui:rate --screens senders --out /tmp/terno-scratch/rating/senders-r01
pnpm ui:gate /tmp/terno-scratch/rating/senders-r01
```

## Account settings (plan 492)

Use `--screens accounts` with the fictional mailbox from `senders-seed.ts`. The `account_settings` screen covers the overview, two account pages, sending addresses, mailbox and connection settings in both modes.

```sh
pnpm ui:rate --screens accounts --seed /tmp/terno-scratch/rating/senders-seed --out /tmp/terno-scratch/rating/accounts-r01
pnpm ui:gate /tmp/terno-scratch/rating/accounts-r01
```
