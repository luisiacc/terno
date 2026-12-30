# Plan 582: answering Google's review of the calendar permissions

- **Status:** built (2026-12-29): the page is live, OpenRouter's rule is in 1.1.16, the film is uploaded. The reply is the owner's to send.
- **Builds on:** plan 124 (privacy page, verification), 475 (Calendar), 320/321/348/371 (devices), 540 (phone notifications), 501 (TypeSafe's terms).

## The request

> for google, they sent this

Google's Third Party Data Safety Team answered the submission of 2026-12-23. It asks for:

1. **A new demo video:** every way to sign in, the whole consent screen in English with every permission asked for or already approved, and what each permission does.
2. **Privacy policy:** whom Google user data is shared with, and how it is protected.
3. **AI:** no provider that trains on Google user data, and a list of the providers with the plan used at each. Sent as a reply to its email.

## What exists

- The film of 2026-12-22 shows one of the three ways to sign in on a Mac (Email + Calendar) and the iPhone's. It leaves out **Email** alone and **Connect** in Settings → Calendar, and says of Gmail's permission only that it is approved.
- The policy names whom data goes to inside one long paragraph, and has no section on protection.
- **It is also out of date.** It says our server keeps none of Google's data. Since 1.1.0, an account with Pro on two devices keeps records there, end-to-end encrypted (plan 320): AI answers, choices, settings, categories, filters, the Terno calendar, and messages waiting for Send later (plan 371). The iPhone app, whose Google client is in the same project, isn't mentioned.
- OpenRouter sends a request to services that may train on it unless told otherwise (`data_collection`, [provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)). Terno doesn't tell it.

## Design

1. **Privacy page, en and es.** Two new sections after Google's: **Who Google user data is shared with** (`#sharing`), one point per recipient, and **How we protect your data** (`#security`): in transit, on the computer, between devices, on our server, how long, who can look, and the independent assessment. Google's and Pro's sections say what the server holds. Terno for iPhone is named as in private testing.
2. **What isn't claimed:** Terno doesn't encrypt the mailbox database itself, so the page says so and names disk encryption.
3. **OpenRouter:** every request to it carries `provider: { data_collection: "deny" }`. A model only offered by services that collect data stops working there, with OpenRouter's own reason shown. Settings says why under Service, and asks for a service that doesn't train for the others.
4. **The film** adds the two missing ways to sign in, and what Gmail's permission does.
5. **The reply** lists the providers. It is a draft for the owner to send from the address Google wrote to.

## Tests

- `contract.test.ts`: the OpenRouter request carries the field, and no other server is sent it.
- `render.test.ts`: both sections in both languages, every recipient named, the training statement, no claim that the server keeps nothing.
- `windows-ships.test.ts` holds the swaps' paths, which move by two sections.

## Performance

One constant field in a request; static text on the site.

## Out of scope

Changing what the server holds; the AI tools on the computer (plan 330).

## Revisions after the Codex review

Codex checked the page against the code (12 findings) before anything was published.

1. **The user's own provider can still be one that trains.** Any OpenAI-compatible address is accepted, so Terno can't promise it for them. The page and Settings ask the user to choose one that doesn't, and the reply to Google says so. Refusing such servers for Google accounts was **the owner's decision**: they stay allowed (2026-12-29), with that advice.
2. **OpenRouter by its address too:** the field goes wherever the request goes to openrouter.ai or a regional host, a custom address included, and with its preset whatever the address (a proxy to it). The hint says Terno *asks* OpenRouter.
3. **On-device learning:** "never trains AI" was wrong of the personal categorizer. The page now says general (non-personalized) models, and that what Terno learns from filing stays on the user's devices.
4. **HTTPS** is promised for the services Terno knows by name. A server on the user's own network may be plain `http` (Ollama on another computer), and the page says so; nothing is refused.
5. **Two AI features were missing:** the files someone asks for (plan 434, TypeSafe AI under Pro, no switch of its own) and what Ask is asked to do (plan 446, OpenAI under Pro). Also a category's note (319) and how much Ask reads (369).
6. **Recipients added:** sending services the user adds, Microsoft when an event moves to Outlook, the hosts of an imported signature's pictures.
7. **The page's first sentence** still denied that a server holds anything. Rewritten; the test rejects the old words.
8. **Staff** can see a Pro account's address, subscription and totals. A purchase also sends an address, and a confirmed address is kept without a subscription.
9. **Devices:** everything shared is listed (signatures, pins, reminders, senders), and what the server can see of it. Two switches, not one per kind.
10. **Times** are when things expire, cleared in sweeps; 180 days counts from the last recorded use of Pro, once the subscription has ended.
11. **Google's and Outlook's events** aren't copied to our server, but one moved to a Terno calendar is.
12. **iPhone:** what the server keeps for faster checks (the notification token, mailbox codes, subscription ids, notice codes), and that an iCloud backup can include the mailbox.

**Second look (8 findings, all fixed):** OpenRouter's field also when another provider's address points there, streamed or not; and on the page: Ask's older search reaching the other accounts' providers, automatic forwarding, a TypeSafe key alone reading what files are asked for, how much of earlier answers Ask sends, that deleting the app can leave its data, and how long the phone's notification token stays.
