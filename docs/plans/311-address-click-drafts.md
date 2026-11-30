# Plan 311: A click on an address in mail starts a draft to it

- **Status:** built.

## The request (verbatim)

> lets also make sure when clicking an address, it would be like starting a draft for that person, like what happens when i right click and do 'new message to x'

## What exists

- **A link's click in mail** (`components/mail-body.tsx`, the frame's `onClick`): every link goes to `openLink` (`lib/open-link.ts`), which hands http(s) and `mailto:` to the system (desktop: `openExternal`, so the system's mail app) or a new tab (web). Plan 37's rule: a link in mail never navigates Terno.
- **New message to {address}** (plan 284, `LinkItems` in `components/message-menu.tsx`): a right-click on a `mailto:` link with one valid address opens a new draft to it from the conversation's account, with the link's subject: `composeLanding("new", null, 0, prefill, accountId)`. Which links are an address is `menuLink` / `linkAt` (`lib/menu-link.ts`), as the mail wrote the `href`.
- **The frames:** `HtmlBody` serves the reader (`reader.tsx`), the full message view (`full-message.tsx`, sections) and a held message (`held-message.tsx`); each passes the message's `accountId`. Plain-text mail links only http(s) (`URL_RE`), so it has no address links.

## Design

1. **One way to write to a link's address.** `lib/write-to.ts`: `writeTo(link, accountId)` opens the new draft (to the address, the link's subject when it gives one, from `accountId`) and resolves to its landing. `LinkItems`' New message to calls it inside the menu's focus hand-off (`compose`), as now.
2. **The click.** The frame's `onClick` finds the clicked anchor once and reads it as the menu does (`linkAt(anchor)`, the `href` as written); an address (`kind: "mail"`) calls `writeTo(link, accountId)` with the message's account (kept in a ref, as the frame's other callbacks are: the document's listeners are set up once per document). Anything else goes to `openLink` with the anchor's resolved `href`, as before. Enter on a focused link is a click, so the keyboard gets it too.
3. **A middle click** on an address is the same draft (an `auxclick` with button 1; a draft has no "new tab"); on anything else it stays as it was. The side buttons stay Back and Forward (plan 24). A ⌘-click is a click.
4. **What stays with the system.** A `mailto:` Terno can't make one draft from (several recipients, a `to=` field, a broken one) still goes to `openLink`, as today: rare, and nothing is lost. A one-address `mailto:` that also carries a body, cc or bcc is a Terno draft without them, as the menu's New message to has been since plan 284: such links are rare in mail, and the draft keeps the composer's own body (signature, rich text).
5. **Web and desktop alike**: the draft is Terno's in both.

Not changed: the composer's link bubble (Open on a `mailto:` in your own draft) and `openLink` itself, which other callers (unsubscribe pages, About links) use.

## Tests

- **e2e** (`link-menu.spec.ts`, the same page, `window.open` recorded): a click on an address's link (on a span inside it) opens a new draft to it from the message's account (the mail is in the second account) with the link's subject, focus in its body and typing landing there, and nothing opened outside; Enter on a focused address link and a middle click on a picture inside one do the same, and a link with no subject gives none; a `mailto:` to two people and a page's link go to `window.open` as written, with no draft.
- `menuLink` / `linkAt` are unchanged and keep their unit tests.

## Perf

None: one `closest` and a parse per click.

## Out of scope

- A `mailto:` to several people as one draft (`mailtoLink` takes one address, as plan 284 decided).
- Bare addresses in plain-text mail (not linked; plan 284's out of scope).

## Revisions after the Codex review

Codex's critique of the plan (10 points), and what changed:

1. **Focus** (point 1): the e2e asserts focus lands in the new draft's body and typed text reaches it.
2. **A refused open** (point 2): nothing happens and focus stays in the mail where the click left it; it never falls back to the system's mail app. No code: the click moves no focus of its own.
3. **The full message view** (point 3) and **an inline reply already open** (point 5): a new draft replaces the reader as ⌘N and the menu's New message to already do there (the full view's sections have the conversation's menu); the reply autosaves and stays the conversation's. Not tested again here.
4. **A held send's frame** (point 4): the same draft, from the send's account; the held send carries on in the dock as it does under ⌘N. Not tested here (a link in one's own just-sent mail).
5. **One account** (point 6): the menu passes the conversation's account and the click the message's; a message's account is its conversation's. If that account has gone, `composeLanding` falls back as it does for every new message.
6. **mailto's body, cc and bcc** (point 7): dropped, as the menu has since plan 284 (Design 4).
7. **Middle click** (point 8): handled for an address (Design 3); side buttons untouched.
8. **The anchor once** (point 9): the click finds it once, classifies its written `href` and opens its resolved one; the e2e clicks inside nested elements.
9. **Dispatch outside** (point 10): the e2e records `window.open` (web): an address calls nothing, a two-person `mailto:` and a page call it as before. The desktop bridge is the same `openLink`; no packaged smoke.

## What the Codex code review changed

No bugs found; three test gaps:

1. **Cancelled in the mail** (finding 1): a draft opening and the system's mail app launching too would have passed. The e2e now asserts the click, Enter's click and the middle click on an address are cancelled in the frame; it fails without the middle click's `preventDefault`.
2. **Not changed:** a packaged smoke recording the shell for page links and other `mailto:` links on the desktop (finding 2: the same `openLink` the click always called, and Electron's popup handler is untouched), and full-view or held-send runs of the click (finding 3: both frames are `HtmlBody` with the message's `accountId`, the same listener).
