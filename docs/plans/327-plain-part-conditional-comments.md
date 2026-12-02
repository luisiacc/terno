# 327: Outlook conditional comments out of a plain part's text

## Request

> this notification has html content in it [screenshot: a notification for Google's "You shared some Google Account data with …" reading "Keep track of your Google Account data lccpacc@… <!--[if !mso]><!--> <!--[if false]><!--> You're receiving this email…"], lets fix that, this was on my local installation

## What exists

A notification's body is the message's snippet (`noticeText`, `packages/core/src/attention.ts`), and the snippet is the first 200 units of the message's text (`makeSnippet`, `prepareBodySnippet`). That text is `messageText(plain, html)` (`packages/mail/src/visible-mail-text.ts`, plan 322), which every provider's MIME parse goes through (`parseRaw`): the plain part when it carries what the HTML shows, else the HTML's visible text.

Some senders build the plain part from their HTML template and leave Outlook's conditional comments in it as text. Google's account mail carries `<!--[if !mso]><!-->` and `<!--[if false]><!-->` on lines of their own (no closers), and one `<!--[if mso]> <v:roundrect …> <![endif]-->` VML button; Amazon's and Google Maps Platform's start with `<!--[if mso]><table …>`. The owner's mailbox had 340 snippets with them. The HTML side never had the problem: parse5 reads comments as comment nodes, which `htmlToText` skips.

## Design

`withoutConditionalComments(text)` in `visible-mail-text.ts`, applied to the plain part at the top of `messageText`, so the stored text (search, filters, AI, agents), the snippet (list rows, notifications) and plan 322's comparison all see the same cleaned part.

- Markers: `<!--[if …]>`, `<!--[if …]><!-->` (or `<!-- -->`), `<!--<![endif]-->`, `<![endif]-->`, `<![if …]>`, `<![endif]>`, any case; a condition is at most 200 units on one line.
- `<!--[if …]>` without `<!-->` opens a block only Outlook renders: everything to its `<![endif]-->` goes (Google's VML button, Amazon's layout table). With no end, only the marker goes.
- Only conditional comments: an ordinary `<!-- … -->` in a plain part (GitHub's markdown source) is the sender's text and stays.
- Linear: a regex test before anything else, then one pass over the markers, Outlook-only openers and closers paired as a stack; an opener with no closer loses only itself.
- Lines a marker stood on alone stay as blank lines: the snippet collapses whitespace, and nothing reads blank lines.

## Tests

`visible-mail-text.test.ts`: Google's shape through `messageText` and the snippet; every marker form and case; an unclosed block; an ordinary comment kept; 20,000 unclosed blocks.

## Perf

One case-insensitive regex scan of the plain part per parse; a walk only when a marker is there. No change to the HTML parse.

## Out of scope

Messages already stored keep their old snippet and text until their body is fetched again: rewriting 340 rows' snippets is data work a migration doesn't do (AGENTS.md), and there are no users yet.

## Revisions after the Codex review

Six findings; four fixed, each with a regression test ("Outlook-only blocks pair with their own closers…").

1. **Fixed.** The end search for an Outlook-only block was a substring search, so it matched the tail of a revealed block's `<!--<![endif]-->` and erased the visible text between (`A<!--[if mso]>Keep<!--[if !mso]><!-->Visible<!--<![endif]-->Z` became `AZ`), and nested blocks leaked the outer tail. Now one tokenizer pass classifies every marker, Outlook-only openers and `<![endif]-->` closers pair as a stack, and an unpaired opener loses only itself.
2. **Not fixed (rare).** A `multipart/mixed` message with separate plain and HTML leaves: PostalMime escapes the plain leaf into the HTML it assembles, so the markers come back as visible HTML text. Cleaning a leaf before PostalMime assembles them needs a hook into the parser; left until a message shows it.
3. **Not fixed (out of scope above).** A refetch only fills an empty snippet, so stored snippets stay as they were.
4. **Fixed.** A plain part that was only markup became empty and, under plan 322's three-word threshold, won over the HTML. Now an emptied plain part reads the HTML as if there were none; an empty part as sent still stands.
5. **Fixed.** `if` needs whitespace after it (`<!--[iffy]>` opens nothing), and the revealed opener `<!--[if !mso]><!-- -->` is recognized.
6. **Fixed.** Kept text is collected as slices and joined once instead of appended a marker at a time (a marker-dense 5.6 MB input: ~110 ms; 8 MB without markers: ~2 ms).
