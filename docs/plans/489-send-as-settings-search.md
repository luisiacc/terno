# 489. Find Gmail Send As in Settings

## Request (verbatim)

> lets also make sure when soneone types similar things in the settings search bar like 'aliases' or 'send as' this is one of the things shown

## Current behavior and design

Plans 203 and 487 give each connected Gmail account a searchable Send mail as row, including before it has any custom addresses. The label already matches “send as”. The English aliases are stored as one space-separated string, so the related-word explanation for “aliases” shows the entire keyword list. Common phrases such as “email aliases” and “send from” miss the row.

Use the existing comma-separated related phrases in both catalogs. Cover common alias, From address and sender terms in English and Spanish. Keep English lookup in Spanish and keep each result scoped to the right Gmail account. Opening it should focus Refresh addresses. Leave matching and ranking, other providers, inbox routing, and Gmail permissions unchanged.

## Tests and performance

Exercise actual search results and their explanations, locale fallback, multiple Gmail accounts and exclusion of IMAP. Use the existing browser flow to open the matching setting by keyboard. Inspect the result in both modes. Run the focused tests, lint and typecheck. The index remains local and built on demand. No new control, mailbox work or network access.

## Revisions after the Codex review

Keep “alias” and “aliases” before longer related phrases so the first matching explanation stays concise. Check that other settings such as Sender name and Default email app retain priority for their own queries. Exercise the second Gmail account in the browser and check focus inside its disclosure.
