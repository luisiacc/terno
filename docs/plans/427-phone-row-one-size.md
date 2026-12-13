# Plan 427: the phone's rows at one size, the sender above or below

## The request

The owner looked at fifteen layouts for the phone's Inbox (three models, five each) and picked Neon's Subject First, then asked for it "with the title and sender name being the same size, not too big, just 1px bigger than current preview text size, the change to differentiate them will be color and contrast", in two orders. Of the two drawn (subject first, sender above), they chose:

> ok lets implement it with the same size text and the sender on top, remove the dividers between emails
>
> lets also have in settings a way for people to out the sender on the bottom and we need a live preview of that so users can immediatly see it

The mock-ups (light and dark, the demo mailbox): the "Your pick" section of the review page, version "Sender above, one size".

## What exists

- The row (`apps/mobile/src/ui/thread-row.tsx`, `ThreadRowView`): an 8 pt unread dot in the gutter, a 40 pt tinted face, then sender 17/22 (semibold unread) with a grey count pill and a 15 pt date, subject 15/20 (500 unread), preview 15/20 in `ink2`, as many lines as `phonePreviewLines` says (plan 423). `ThreadRow` reads the setting from the live bootstrap; `ThreadRowStill` draws the row as a picture (onboarding's Inbox preview, plan 386).
- Hairlines: `RowSurface` and `RowStill` draw one above a row unless it's `first`. `ThreadList` passes `first={!lines || index === 0}`; the Inbox passes `lines={false}` (owner, 2026-12-12), every other list keeps them: a mailbox, Search's results, Follow-ups and a person's conversations.
- The phone's own settings: `phonePreviewLines` (plan 423) is in the general settings, `DEVICE_ONLY` (never synced), left out of an export and refused from an import, in the patch schema. Settings → General has a Preview section of three check rows.

## Design

1. **One row, one size** (`ThreadRowView`):
   - **Sender line**: a 20 pt tinted face, the name at 15/20 (−0.24, as iOS's subhead) in the sender's tone (medium weight when unread, regular when read), then the count as a bare number (13 pt, no pill), a 12 pt paperclip when `hasAttachments`, and the date at 13 pt (tabular figures) at the end, all in the sender's tone.
   - **Subject**: 15/20 like the sender, in full ink, semibold when unread, regular `inkRead` when read; the star stays before it in `star`.
   - **Preview**: 14/19 (−0.12) in the preview tone, as many lines as `phonePreviewLines` says (None draws nothing).
   - **Unread**: a 7 pt dot in the gutter, centred on the first line, so every text edge stays on the 20 pt margin. The 40 pt face column goes: the text runs the full width.
   - Spacing: 11 pt above, 12 below; 4 pt between the first two lines, 2 before the preview.
   - Two new palette tokens, every pair AA on the row and on its pressed fill: `byline` (light `#5e5b53`, 6.8:1 / 6.1:1; dark `#bdbdbd`, 9.5 / 7.5) and `snippet` (light `#706d64`, 5.2 / 4.6; dark `#959595`, 6.0 / 4.7).
2. **No dividers between conversations, in every list of them**: the Inbox, a mailbox, Search's results, Follow-ups and a person's page. The row is one design everywhere, drawn without hairlines; space separates rows. `ThreadRow` and `ThreadRowStill` lose `first`, `ThreadList` loses `lines`. Other rows (settings, What matters, drafts) keep theirs.
3. **The sender above or below, the phone's own**: `phoneSenderLine: "above" | "below"` in the general settings, default `"above"`, `DEVICE_ONLY`, out of an export and refused from an import exactly as `phonePreviewLines`, in the patch schema (an enum). Below: subject, preview, then the sender line, 7 pt above it (the mock-up's "Subject first, one size"). The dot stays on the first line, the subject's.
4. **Settings → General → List, with a live preview**: a section titled "List" before the Preview section, holding two rows from the sample mailbox (an unread conversation and a read one), drawn by `ThreadRowStill` with the current choices, so a tap on any choice below redraws them at once (the bootstrap's change is optimistic). Then "Sender" with two check rows, "On top" and "At the bottom", then Preview's three rows as now. The preview is a picture, hidden from VoiceOver; the choices are its words.
5. **VoiceOver**: the row's name keeps its order (sender, unread, subject, preview…) whatever the setting; one control per row as now.

## Tests

- Backend (`settings.test.ts`): default `"above"`, both values taken, anything else refused, apart from `phonePreviewLines`.
- Export and sync: left out of an export, an import can't set it, the receiver keeps its own (as plan 423's tests, each receiver holding a non-default first).
- Row (`thread-row.test.tsx`): above draws the sender line first, below last; the count is a bare number; a single message shows none; the paperclip only with attachments; unread semibold subject, read regular; no hairline (the row never passes `first`).
- Settings page (`general-settings.test.tsx`): the two sender rows tick the current choice and a press saves it; the preview draws two sample rows with the current sender place and preview lines.

## Perf

The row draws fewer views than today (no 40 pt face column, no pill) and reads one more setting from the bootstrap it already reads. The settings preview is two still rows. No perf gate covers the phone's row; FlashList measures rows, so the new height needs nothing.

## Out of scope

- The desktop's rows.
- A choice of face size or no face.
- What matters, Drafts and the person card's own rows.

## Revisions after the Neon critique

Neon (gemini-4-neon) raised 11 points against the plan and the first cut:

- The unread dot sits at `start: −(gutter + 7) / 2`, centred in the gutter, not on its edge.
- An empty or whitespace-only snippet draws no preview line (it left a blank 19 pt line).
- The settings preview has no padding of its own: the rows bring the gutter, and padding showed the card's colour around them in dark mode.
- The count and date never wrap or shrink (`numberOfLines={1}`, `flexShrink: 0`); a long name gives way instead.
- Negative tracking only on iOS (Android's Roboto is already tight).
- The star uses the palette's `star` token, not a literal colour.
- With the paperclip and the star no longer spelled out, VoiceOver says "starred" after the count and "has attachments" after the date (`threadLabel`).
- Already in the first cut: the call sites stripped of `first`/`lines`, the sender line centred on its face, the count beside the name, an unread and a read sample row.
- Copy: "On top" / "At the bottom" rather than "Above/Below the subject", shorter and true in both layouts.

Checked on the simulator (iPhone 17 Pro Max, light and dark): the 8 pt initials on the 20 pt face read; the preview redraws the moment a choice is tapped and the Inbox follows.

## Codex's code review

Astra (gpt-6.3-astra) found three things; each fix has a test that fails without it (3 is itself a test):

1. **Dynamic Type could squeeze the name out**: the name was the only thing on the sender line that gave way, so at the accessibility sizes on a narrow phone a long date, a count and the paperclip could leave it nothing. From a font scale of 1.5 (past xxxLarge, 1.35; AX1 is ~1.65) the paperclip and date take a line of their own under the name, on its edge past the face; the count stays by the name (under it, "6 Dec 10" read as a date, seen on the simulator at AX Large).
2. **VoiceOver said nothing for no subject**: the row showed "No subject" but the label got the empty string. `threadRowText` now resolves the subject (blank or spaces → "No subject") and the preview (blank → none) once, for both the look and the label.
3. **The dot test counted dots anywhere**: it now checks each block, top to bottom, that the one dot sits in the first, in both places and with Preview None.

Checked: the new tokens hold AA on the row and its pressed fill in light and dark; nothing of the setting leaks through sync, export or import; no call site still passes `first` or `lines`.

## After the owner's look (2026-12-13)

> on hte phone, lets add dividers to the email list inbox, but very light.

The dividers come back, fainter than any other hairline, in every list of conversations (the row is still one design):

- A new palette token, `rowHair`: the ink at 7 % in light (`#1d1c1a12`), white at 8 % in dark (`#ffffff14`); `hair`, the other lists' hairline, is 12 % and 11 %.
- It starts at the gutter, where the sender, subject and preview start, and runs to the screen's edge (iOS Mail's inset). Other rows' hairlines still start past a list face (`metrics.hairInset`).
- `RowSurface` and `RowStill` take the hairline's look (`hair: "face" | "text"`, `face` by default); `ContextRow` passes it on. `ThreadRow` and `ThreadRowStill` take `first` again: the lists pass `index === 0` (`ThreadList`, Follow-ups, a person's page) and so do the onboarding's and Settings' previews, so the preview shows the line between its two rows as the Inbox does.
- Tests: `row-surface.test.tsx` (none over the first row; a conversation's from the gutter in `rowHair`, others past the face in `hair`), `thread-row.test.tsx` (the row hands its surface `first` and `hair="text"`).
- Codex's code review (2026-12-13) found no regressions; it asked for one test, added: `thread-list.test.tsx` checks that new mail on top takes the top row's place without a line and the row it pushed down draws one again.
- Seen on the simulator (iPhone 17 Pro, iOS 26.1, Release build), light and dark: the line is there between every two rows and never pulls the eye; the onboarding's preview shows it too.

> i don't think the sender name should be kind of faded, i think it should be the same color as the subject

- The sender's name is in the subject's ink: `ink` on an unread row, `inkRead` on a read one. Weight still tells them apart on an unread row (name medium, subject semibold). The count, paperclip and date keep `byline`, a step quieter. Test: `thread-row.test.tsx` checks the name's ink against the subject's, unread and read.
