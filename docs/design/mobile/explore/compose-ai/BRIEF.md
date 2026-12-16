# Phone composer + writing with AI: design proposals

## The owner's request (verbatim)

> we have this on the ui for drafting, i think we need a better experience here, as well as an easier way to write the email with ai.
> i want 5 proposals from fable,neovn,astra on not only the ui, but actual flows of doing this, we want a premium feeling, but also simple and intuitive.

Their screenshot of today's phone composer (a reply, Spanish UI, keyboard up):
`/Users/Luis/.t3/userdata/attachments/d253684b-ff94-4bb0-b2d5-391a90e5abec-091f5cbb-afe0-40d9-b00f-22d27fa8572e.png`
It is the owner's real mail: look at it, never copy its addresses or names into a mock-up.

## What's on screen today (read the code, don't guess)

- `apps/mobile/src/ui/composer.tsx`: a page sheet. Bar: ✕ · title (Reply) · ⋯ (More: Write with AI, attach choices) · Send (round, accent; hold it for Send later). Under the bar a grey line, "Hold Send to send it later." Then To (chips), "Cc/Bcc, From: …" folded into one row, Subject, the body ("Write your reply…"), a "Show quoted message" pill, and a keyboard bar with a Snippets pill (`keyboard-bar.tsx`, `composer-bar.tsx`).
- `apps/mobile/src/ui/write-sheet.tsx`: **Write with AI** today is a second sheet over the composer: a text box "What should it say?", a hint, tone pills (Brief / Warm / Formal) and a Write button. The words stream into the body's place (`FadeWords`); Stop; an Undo snack restores what was there.
- The desktop's AI writing (read these plans for the ideas already decided; the phone doesn't have all of them yet):
  - `docs/plans/163-write-in-the-draft.md` + `164-composer-ai-buttons.md`: you write in the body itself; one subtle AI button reads it: empty → draft the reply from the conversation; an instruction ("say thursday works, ask for the address") → write the email from it; your email with gaps (`[address]`) → fill only the gaps; your own email → suggest a fuller one under it.
  - `docs/plans/339-reply-answers.md`: for a reply that turns on a choice, 1–3 answer pills ("Yes, Thursday works" / "Can't make it" / "Suggest another day") that write the reply in one tap.
  - `docs/plans/144-*` (Reply ready): a reply can already be prepared before you open the composer.
- The phone's design kit: `docs/design/mobile/kit.css`, `kit.js` (icons via `<i data-i="name">`, status bar via `data-status`, keyboard markup), and `docs/design/mobile/screens/05-compose.html` and `14-write-sheet.html` (today's compose and Write sheet as drawn in plan 370). Phone palette in code: `apps/mobile/src/theme.ts`.

## Rules from the owner (decided; don't propose against them)

- Premium, calm, minimal, Apple-Mail-like; hairlines, not boxes; quiet controls; small secondary controls are icon-only.
- **Never a background or tint inside the reply body**, in any state (not even for a note to the AI). A quiet label may mark a state.
- AI text shown as a suggestion sits on the "Whisper" card (`--tint` in light, a faint accent wash in dark; no edge, no border). No "Written with AI" provenance labels anywhere.
- The AI mark is **Quadrant** (in `template.html`), never a sparkle, wand or stars.
- Composing is inline in the page, never a modal over a modal if avoidable. Motion ≤ 100 ms. No new shortcuts.
- AI is Pro only and may be off: every proposal must also make the composer better **without** AI (say what the no-AI composer looks like).
- Reply answers are pills; a timed action is a pill whose border drains (Undo send), never "Sending in Xs" text.
- Proposals must be **different ideas, told apart from across the room**: different structure, flow and place for AI, not tone or size tweaks of one layout.

## The task

Make **5 proposals**. Each is a different idea for the whole drafting experience on the phone: the composer itself (fields, From/Cc, subject, quote, attachments, Send/Send later, the clutter you'd cut) **and** the flow of writing the email with AI (how you start it, steer it, change it, accept or undo it). Think in flows, not one screen.

Each proposal is one HTML file in **your folder** (`docs/design/mobile/explore/compose-ai/<you>/NN-short-name.html`), made from `template.html` (copy it; keep its frame block): a `.flow` of **3 to 5 phones**, one per step, each with a caption, plus the header saying the idea and the flow in a few sentences. Use real iPhone proportions (the kit's `.phone`), the keyboard where it would be up, and this shared data so everyone's screens compare:

- Reply to **Marta Ruiz** (`marta.ruiz@fincas-norte.es`), from `luis@gmail.com`, subject "Re: Handover of Calle Fuencarral 12".
- Her message: "Hi Luis, the landlord can do the handover Thursday at 10 or Saturday morning. Which works for you? Also, could you send the signed lease and a copy of your ID before then? Thanks, Marta"
- A good AI reply: "Hi Marta, Thursday at 10 works for me. I've attached the signed lease and a copy of my ID. See you then, Luis" (vary as your flow needs).
- English UI.

Render and look at every one, light and dark: `node docs/design/mobile/explore/compose-ai/render.mjs <you>` → `<you>/shots/`. Open the PNGs and fix what's off (alignment, overflow, contrast, the keyboard covering things) before you finish.

Don't change any app code, any other folder, or git (no commits). Work only in your folder.

## Your report (your last message)

For each proposal, in this order: the name, the idea in one sentence, the flow in 3–5 short steps, what's better than today, the risk or cost, and the two PNG paths (light, dark). Then say which one you'd build and why, in two sentences.
