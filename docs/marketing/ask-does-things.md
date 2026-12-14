# Ask does things: a capability sheet for videos

What Terno's Ask can do since plans 446, 448 and 449, in plain words. Use it to plan a film or a clip. Every line here is true of the app on main (2026-12-13). Each capability has a caption for the screen, a sentence to type, and what the viewer sees.

**The one idea:** you tell Ask what you want, in your own words, and Terno does the work: it finds the person, the email and the account, and hands you a finished draft or a reminder. It never sends anything on its own.

**Where:** on the Mac (⇧⌘K, then type) and on the phone (the round Ask button). Both do the same tasks, except filing mail, which is on the Mac only.

**Pro.** Ask is part of Pro's AI. Never call it free in a film (see `honest-about-paid-ai`).

---

## 1. Write an email from one sentence

- **Caption:** *Say it. It's written.*
- **Type:** "Write to Rita saying thanks for the Lisbon plans"
- **What you see:** Ask shows its steps as it goes: *Understanding your request*, *Looking up Rita*, *Checking which account you used*. Then the composer opens, already filled in: To Rita, From the account you write to her from, and the email written in your voice. You read it, change anything, and press Send yourself.
- **Why it's good:** no searching for the address, no picking the account, no blank page.

## 2. Reply to the right email

- **Caption:** *Reply without opening anything.*
- **Type:** "Reply to Rita saying March works for me"
- **What you see:** a reply opens on her conversation, answering her email (not just the newest one in the thread), from that conversation's account, with the reply written.

## 3. Forward, with a note

- **Caption:** *Forward it. With a note.*
- **Type:** "Forward the offsite demo email to Harriet saying can you take a look"
- **What you see:** a forward to Harriet with the email and its files, and your note written above it.

## 4. Send it later, in the same sentence

- **Caption:** *Tell it when.*
- **Type:** "Email Gabriel that the demo is confirmed, send it tomorrow at 9"
- **What you see:** the draft opens, and Send says when it goes: *Send schedules it for tomorrow at 9:00 AM, as you asked.* Press Send and it's scheduled. A vague time ("sometime next week") is only offered first in Send later; it never schedules on a guess.
- **Phone too:** hold Send for Send later (plan 449). Scheduled mail sits under Drafts → Scheduled.

## 5. Reminders by asking

- **Caption:** *Remind me. Done.*
- **Type:** "Remind me tomorrow at 10am about Lisbon in March"
- **What you see:** if it's sure which email, the reminder is set right away and said, time first: *I'll remind you tomorrow at 10:00 AM about "Lisbon in March instead?"* with **Undo**.
- **Type:** "Remind me if Rita doesn't reply by Friday"
- **What you see:** a small reminder sheet: the time you asked first, an *If no reply* switch, a few presets and *Pick a date…*. Turn the switch on and tap the time: it's set, with Undo.

## 6. It asks only when it must

- **Caption:** *Only the questions that matter.*
- **What you see:** when there are two Sams, or two of your accounts have written to Rita, or several emails match, Ask asks one short question with clear rows to tap:
  - a person: their face and address;
  - an account: its colour diamond and *Wrote to them Dec 4*;
  - an email: subject, day, sender and its first words.
- **The rule worth showing:** if only one of your accounts has ever written to that person, it doesn't ask. It just uses that one (you can still change From in the draft).
- You can also type an address straight into the field to answer "who?".

## 7. You see it work

- **Caption:** *No spinner. Just progress.*
- **What you see:** each step appears in your own words ("Looking up Rita", "Searching your mail for Lisbon in March") and gets a tick when it's done. Stop is always there, and stopping means nothing was written or set.

## 8. Tidy mail in plain English (Mac)

- **Caption:** *Clean up by asking.*
- **Type:** "Archive shipping notices older than a month, except Amazon"
- **What you see:** a preview of exactly which conversations it will touch, *+ new mail too* when that makes sense, Apply, and one Undo for all of it (plan 143). On the phone, Ask says this one is on the computer.

## 9. Still answers questions

- **Caption:** *Ask your mail anything.*
- **Type:** "What was the booking reference for my dentist appointment, and how much did I pay?"
- **What you see:** the answer (*WCD-48213, £68*) with numbered sources you can tap to open the email.

---

## Things to keep true on screen

- **It never sends by itself.** Every draft waits for your Send. Say this in any film that shows drafting.
- **Undo is real.** Reminders and filing come with Undo, and it takes back exactly what was done.
- **Your voice.** Drafts are written the way you write (Terno learns it from your sent mail, on your machine).
- **One sentence, one task.** It writes to one person at a time and doesn't mix deleting with other tasks. Don't script "email Sam and Ana and archive the rest".
- **Languages.** Ask understands requests in Spanish too ("Escríbele a Rita que marzo me va bien").
- No "Written with AI" labels appear anywhere, so don't add them in an edit (plan 442).

## Filming notes

- **The demo mailbox** (Luis Cordero, plan 292) has everyone above: Rita Valente ("Lisbon in March instead?"), Gabriel Santos ("offsite demo: Tandem or Pennywort?"), Harriet Lowe, and two accounts that have both written to Rita (Personal and iCloud), so the "which account?" question appears on cue.
- **Real models:** `pnpm dev:demo-ai` on the Mac (see `docs/AI-DEMO.md`). It costs a few cents per task.
- **The phone's sample mailbox** uses a stand-in AI that only understands fixed shapes. Script those words exactly: "Write to NAME saying …", "Reply to NAME saying …", "Forward SUBJECT to NAME saying …", "Remind me WHEN about TOPIC". Anything else is answered as a question.
- **Light and dark both look right.** On the phone, a long reminder message is cut at two lines, after the time.
