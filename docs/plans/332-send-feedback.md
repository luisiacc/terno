# 332. Send feedback from Settings → About, to Sentry

## The request

> lets create a way for people to leave comments for the app wethere just a comment, request a feature or report something, in settings > about, lets make it very easy to do, and send this to sentry.

## What exists

- **The report pipe (plan 78)**: `@terno/core/diag/envelope` posts one-item envelopes to Sentry's ingest without the SDK. `createReporter` asks an `allow(eventId)` consent boundary per send, keeps one request per event id, honours rate limits as a stored deadline (only the `error`/`default` categories), and times out at 30 s. Desktop main sends through its own `terno-reports` session that can reach only the DSN's envelope URL (`apps/desktop/src/diag/reporter.ts`, `report-fence.ts`); the web build sends from the page (`apps/web/src/lib/diag-report.ts`, key in the URL, no preflight). The DSN is baked into release builds; dev, demo and test builds have none, and a test run may use only a loopback sink (`effectiveDsn`).
- **Where it's decided**: main (`apps/desktop/src/diag/main.ts`, IPC `terno:diag-*`, preload `ternoDesktop.diag`) or, without a shell, the page (`apps/web/src/lib/diag-local.ts`). `apps/web/src/state/diag.ts` picks the host. The view says whether this build has a DSN (`view.reporting.dsn`).
- **Settings → About (plans 190, 294)**: the identity card (mark, version, copy build line, update status), Updates (desktop), Diagnostics, then the links footer (Release Notes, Source Code, License).
- **Ways in**: the Help menu (`apps/desktop/src/menu.ts`: Export Diagnostics…, Show Logs), main→renderer commands (`MENU_COMMANDS`, handled in `lib/keyboard.ts`), the ⌘K palette's actions, Settings' search (`search-index.ts`, `openFound`, as the digest page and What matters' options open a setting).
- **Sentry**: project `luisiaccorg/terno`. Its User Feedback takes an envelope item `{"type":"feedback"}` whose event carries `contexts.feedback = { message, contact_email?, name?, url?, associated_event_id? }`. The message is required, at most 4,096 Unicode code points (rejected, not cut, above that); Relay allows 8,192 bytes for the whole feedback context. The rate-limit category is `feedback`. Feedback without a contact is accepted. Sentry filters spam on its side.

## Design

### What the user sees

A **Feedback** group in About, after Updates and before Diagnostics (on the web, straight after the identity card):

```
Feedback
┌──────────────────────────────────────────────────────────────┐
│ [ Comment | Feature Request | Problem ]                      │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ What's on your mind?                                     │ │
│ │                                                          │ │
│ └──────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────┐                         │
│ │ Email, if you'd like a reply     │              [  Send  ] │
│ └──────────────────────────────────┘                         │
└──────────────────────────────────────────────────────────────┘
Goes to the Terno team with this copy's version and system. Nothing from your mail is included.
```

- **Kind**: the segmented control (`ToggleGroup variant="segmented"`, BoardUI's), one always chosen, Comment by default. It changes the field's placeholder: "What's on your mind?", "What would you like Terno to do?", "What happened, and what did you expect instead?".
- **Message**: the shared `Textarea`, growing with its text (it already has `field-sizing-content`), three lines to start, labelled "Your message" for screen readers. A counter ("120 characters left") shows only in the last 200; the field takes no more beyond the limit.
- **Email**: optional, the shared `Input`, `type="email"`, empty unless the user typed one (never filled from their accounts: an address leaves only when they type it). Checked only on Send: "Enter a full email address, or leave it empty." under the field (the row's error pattern, `aria-invalid`).
- **Send**: the primary button, small, on the email's line, at the card's right edge (the content line every row's control keeps). Disabled while the message is blank. ⌘↩ (Ctrl+Enter off macOS) in either field sends. While sending: the button's `loading`, both fields read-only.
- **Sent**: the form gives way, in place, to a calm confirmation in a `role="status"` region: a check, "Thanks for your feedback", and "We read every message." (with an email: "We'll write to {email} if we have questions."), and a **Send More** outline button that brings back an empty form (kind kept, email kept). Focus moves to the confirmation's text, then to the new message field on Send More.
- **Not sent**: the text stays exactly as it was, and an error under the form says what happened and what to do (`role="alert"`):
  - failed or timed out: "Couldn't send your feedback. Check your connection and try again."
  - rate-limited: "Feedback can't be sent right now. Try again in a few minutes."
- **No DSN** (dev, demo, test builds, a fork that turned it off): no form that can't work. One row: "This copy of Terno can't send feedback" / "It isn't an official release. You can open an issue on GitHub instead." with an **Open an Issue** button (the repository's new-issue page, through `openLink`, in `terno-links.ts`).
- **Never lost**: the kind, message and email are a draft (`state/feedback.ts`), kept in `localStorage` (`terno:feedback:draft`, guarded: a store that throws keeps it in memory) as the user types, so closing Settings, switching sections, a reload or a quit come back to it. A send clears the message, keeps the email and kind.

### Ways in ("very easy")

- **Help → Send Feedback…**, the Help menu's first item on macOS (after Check for Updates… elsewhere). Main sends the renderer `feedback.open` (a new entry in `MENU_COMMANDS`; the preload already drops anything else).
- **⌘K → Send Feedback** (an action; words: feedback, comment, idea, feature, request, bug, problem, report).
- **Settings' search**: `about.feedback` (same words).
- All three call `openFeedback()` (`state/feedback.ts`): Settings → About, then `openFound({ id: "about.feedback", tab: "about", … })`, which scrolls to the message field, marks it for a moment and focuses it (the `data-setting` sits on the field itself, a single control). With no DSN it lands on the Open an Issue row instead.

### What is sent

`packages/core/src/diag/feedback.ts`, pure and shared by both hosts:

- `FEEDBACK_KINDS = ["comment", "feature", "problem"]`, `FeedbackInput = { kind, message, email? }`.
- `validateFeedback(raw: unknown): FeedbackInput | null`: kind in the list; message trimmed, non-empty, at most `FEEDBACK_MAX_CHARS` (4,000) code points and, with the email, within 7,500 UTF-8 bytes (Relay's 8,192 for the context, with room for the rest); email empty or one plausible address (`x@y.z`, ≤ 254, no spaces); anything else dropped. Main validates what the renderer hands it (IPC is a boundary); the page validates before it builds.
- `feedbackRoom(message, email)`: how many characters are left (the smaller of the two limits), for the counter.
- `buildFeedback(input, ctx)`: the event, by allowlist, with nothing else:
  - `event_id` (new), `timestamp`, `platform: "javascript"`, `level: "info"`, `release` (`terno@<version>+<sha>`, as reports), `environment` (the channel);
  - `tags: { type: <kind>, channel, locale? }` (Sentry's issue search filters on them);
  - `contexts.app { app_version, build }`, `contexts.os { name, version? }`, `contexts.feedback { message, contact_email?, source: "settings" }`.
  - No install id, no user, no breadcrumbs, no account counts, no records: feedback isn't tied to this copy's anonymous error reports. (Main fills the OS version as it does for reports.)

### The pipe

`envelope.ts` learns a second item type rather than gaining a second pipe:

- `EnvelopeItem = { type: "event"; event: ReportEvent } | { type: "feedback"; event: FeedbackEvent }`. `serializeEnvelope(item, ingest)` writes the item header `{"type":<type>,"length":…}`. `Reporter.send(item)`.
- `allow(eventId, type)`: the host decides per type. Rate limits are kept per type, from the categories Sentry names: `error`/`default` for events, `feedback` for feedback (an item with no categories covers both). An error-report limit never blocks feedback, nor the reverse.
- **Consent**: the Send click is the consent for that one message, as an approved report is. Main and the page add the id to `approved` just before sending it, and `allow(id, "feedback")` is `approved.has(id)` (and a DSN). The error-reports setting ("never" included) doesn't decide feedback: it is about automatic reports; feedback is something the user writes and sends. Local mode decides nothing (plan 97).
- **Desktop**: `ternoDesktop.diag.feedback(input)` → IPC `terno:diag-feedback` (trusted senders only) → `mainDiag.sendFeedback(raw)`: validate, build (with main's OS version), approve, send through the same `terno-reports` session. One in flight per window at a time. Answers `{ status: "sent" | "failed" | "rate" | "invalid" | "unavailable" }`. Logs `feedback.sent` / `feedback.dropped { reason }` (codes, no text).
- **Web**: `localDiag.sendFeedback(input)`, the same over the page's reporter.
- `state/feedback.ts` picks the host as `state/diag.ts` does.

### Copy (en + es)

| Key | English | Spanish |
| --- | --- | --- |
| group title | Feedback | Comentarios |
| kinds | Comment · Feature Request · Problem | Comentario · Sugerencia · Problema |
| placeholders | What's on your mind? · What would you like Terno to do? · What happened, and what did you expect instead? | ¿Qué nos quieres contar? · ¿Qué te gustaría que hiciera Terno? · ¿Qué pasó y qué esperabas que pasara? |
| message label | Your message | Tu mensaje |
| email placeholder / label | Email, if you'd like a reply | Tu correo, si quieres respuesta |
| footer | Goes to the Terno team with this copy's version and system. Nothing from your mail is included. | Llega al equipo de Terno con la versión y el sistema de esta copia. No incluye nada de tu correo. |
| send | Send | Enviar |
| counter | {count} characters left | Quedan {count} caracteres |
| sent | Thanks for your feedback · We read every message. · We'll write to {email} if we have questions. | Gracias por tus comentarios · Leemos todos los mensajes. · Te escribiremos a {email} si tenemos preguntas. |
| send more | Send More | Enviar otro |
| errors | (above) | No se pudieron enviar tus comentarios. Revisa tu conexión y vuelve a intentarlo. · Ahora no se pueden enviar comentarios. Vuelve a intentarlo en unos minutos. · Escribe un correo completo o déjalo vacío. |
| no DSN | This copy of Terno can't send feedback · It isn't an official release. You can open an issue on GitHub instead. · Open an Issue | Esta copia de Terno no puede enviar comentarios · No es una versión oficial. Puedes abrir una incidencia en GitHub. · Abrir incidencia |
| menu / palette | Send Feedback… / Send Feedback | Enviar comentarios… / Enviar comentarios |

### Privacy

AGENTS.md's list of what may use the internet gains "feedback the user sends (332)". What leaves is what the user typed, plus version, build, channel, OS and locale, and only on Send.

## Tests

- **Unit, core** (`feedback.test.ts`): `validateFeedback` (each kind, an unknown kind, blank and whitespace, 4,000 code points of emoji accepted by count but refused by bytes, one past the limit, emails good and bad, extra fields dropped, non-object input); `feedbackRoom`; `buildFeedback`'s exact event (no `user`, no breadcrumbs, no install id; email omitted when empty).
- **Unit, envelope** (`envelope.test.ts`): a feedback item's header and payload; `allow` receives the type; a `feedback` rate limit refuses the next feedback without a request and lets an error report through, and the reverse; a limit with no categories stops both.
- **Unit, desktop**: the Help menu's first item is Send Feedback… and sends `feedback.open` (`menu.test.ts`); `MENU_COMMANDS` holds it.
- **Component** (`feedback-group.test.tsx`, jsdom, the host mocked): Send disabled when blank; ⌘↩ sends; sent → the confirmation, the message cleared, email and kind kept, Send More brings the form back focused; failed and rate → the text kept and the right error; a bad email → the field error, nothing sent; no DSN → the GitHub row; the draft survives an unmount and remount; the counter appears near the limit.
- **E2E, web build** (`diagnostics.web.spec.ts`, its routed DSN, the page shared): ⌘K → Send Feedback lands on the field; a Problem with an email → one envelope whose item is `feedback` with exactly the message, kind tag and contact; a 503 → the error, the text still there, Send again goes.
- **E2E, desktop renderer** (`diagnostics.spec.ts`, no DSN): About shows the Open an Issue row; axe on About in light and dark (the existing About axe run covers the group).
- **Packaged smoke** (`diagnostics.smoke.ts`, the loopback sink): with error reports set to Never, feedback sent from About arrives as one `feedback` envelope; the sink counts no other envelope.
- **Real check**: one feedback from a release-configured build reaches `luisiaccorg/terno`'s User Feedback (seen with the `sentry` CLI).

## Perf and resources

Nothing at idle: the group is static markup; the draft is written to `localStorage` as the user types (a few KB). One request per Send, none otherwise. Plain imports.

## Out of scope

- A screenshot or diagnostics attached to a problem report (Sentry takes attachments in the same envelope; it needs its own consent and preview).
- Linking a problem report to this copy's error reports (`associated_event_id` or the install id): it would tie anonymous reports to an email.
- Replying inside the app.

## Revisions after the Codex review

The critique (12 points) is in the session scratchpad (`plan-critique.txt`). What changed:

1. **The footer doesn't over-promise.** What the user types is theirs to send, so the footer says what goes and asks them to keep mail out: "Your message, and your email if you add one, go to the Terno team with this copy's version and system. Leave out anything private from your mail." The real check confirms what Sentry keeps, including whether the project's sensitive-field scrubbing (plan 78 lists `email`) hides `contact_email`.
2. **Consent stays with the click, and main bounds it.** The renderer is the consent surface for a report's Send already (plan 78); feedback follows it rather than adding a main-owned dialog to every message. Main caps what any renderer can push: at most 10 feedback sends an hour (a list of times, no timer), then `rate`.
3. **HTTPS only in production.** `effectiveDsn` takes a production DSN only when it parses and is `https:`; plain HTTP stays for the loopback test sink. Unit-tested per channel, malformed and remote HTTP included. This covers reports as well.
4. **Rate limits are read whole.** Every response updates per-category deadlines (`error`/`default` → events, `feedback` → feedback, none named → both), whichever item it answered; a 429 without the header stops both (Sentry's rule); retry-after keeps its fraction. Tests: a 200 to an error report that limits only feedback.
5. **Over the limit, nothing is cut.** The text stays whole; the counter says "{count} characters over" and Send waits until it fits. The budget is the serialized feedback context's UTF-8 bytes (JSON escaping included) and the message's code points; the email counts too.
6. **One way to send.** The form's submit (`noValidate`, the shared validator, the inline error) is the only path; ⌘↩ calls `requestSubmit()`, never while an IME is composing. Every answer (`invalid`, `unavailable`, a rejected IPC call) lands in a state the user can act on, and busy always ends.
7. **The draft has one truth across windows.** The store follows the `storage` event (another window or tab typing), and a send clears the message only if it still says what was sent. The send's state lives in the store, so leaving About mid-send loses nothing.
8. **A lost response may mean a duplicate**: rare, and a second copy of a message is harmless; not handled (recorded as a decision).
9. **One entry point.** `openFeedback()`: Settings open → `openFound` (which guards leaving Writing style before switching); closed → `openSettings("about")`, then `openFound` on the next frame (the digest page's pattern). The palette action is `takesFocus`.
10. **Help works with no window open.** Help → Send Feedback… goes through main's `openInWindow` (a window comes back, is brought forward, and gets it once its page listens): a new `OpenTarget` kind, `{ kind: "feedback" }`, validated in the preload and handled beside notifications' clicks. Not a menu command.
11. **A stable anchor.** `about.feedback` marks whichever primary control the group shows (the message field, Send More, Open an Issue); the group is `busy` until the diagnostics view says whether there is a DSN, so a search waits for it.
12. **Axe where the form is.** The DSN-backed web e2e runs axe on About in light and dark with the form showing, and checks focus after a refused email, a send, and Send More.

## What the Codex code review changed (4720daff4..)

The review (7 findings) is in the session scratchpad (`code-review.txt`). Each fix has a regression test that fails without it.

1. **A plain Enter in the address sent the message** (the browser's implicit submit). Only Send and ⌘↩ send now.
2. **A failed send could later write an old draft over another window's newer one** (the window stopped following the shared draft while it sent). Every answer, not only a success, catches up with the shared draft first.
3. **Overlapping sends all passed the hourly cap** (a slot was counted only once a send succeeded). A slot is taken before the request and given back only if it didn't go; one send at a time across windows.
4. **A malformed DSN override could throw at startup** (`decodeURIComponent` in `parseDsn`), and the web build showed a form for any non-empty DSN. `parseDsn` returns null instead; the web offers the form only for a DSN that parses, over HTTPS.
5. **A slow send could take focus back** from wherever the user had gone, and a second ⌘↩ meanwhile lost the hand-off. The thank-you takes focus only when the form it replaced had it; a repeat submit while sending does nothing.
6. **The counter overstated what to cut** for wide text (bytes counted as characters: 2,000 emoji read "534 too many"). Bytes over are turned into characters at the text's own width (134).
7. The web e2e uses `ControlOrMeta`, so it runs off macOS too.

## Verified

- **Packaged smoke** (`diagnostics.smoke.ts`, 11 of 11): with error reports on Never and every window closed, Help → Send Feedback… brought a window back with the message field focused; one `feedback` envelope reached the loopback sink with the kind, the message and main's OS version, and no other counter moved.
- **Sentry, for real (2026-12-02)**: one feedback through `createReporter`/`buildFeedback` to the production DSN became feedback issue TERNO-A in `luisiaccorg/terno`: message, `contact_email` (not scrubbed by the project's sensitive-field rule; Sentry also shows it as the user's email), tags `type`, `channel`, `locale`, OS and release kept; no IP and no geo. Sentry's spam detection (an AI check, `spamDetectionEnabled: true`) marked that test message as spam and archived it, so real feedback can land in the Spam box: the project's User Feedback settings decide whether it runs.
- Pre-existing failures seen while testing, not from this series: `diagnostics.web.spec.ts` "Always: an ordinary error…" (the web e2e build has no `__terno` test hooks) and `design-axe.spec.ts` "Today, the digest, an AI rule and Writing style" (it waits for an archived digest row, which plan 312 removes).
