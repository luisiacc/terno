# Plan 328: photos from the Mac's Contacts

## Request

> can we have actual avatars for the contacts of people, i think that would make it look bette,r also maybe some from another brand like stripe or other apps

The owner chose, from three options (2026-12-01): "lets do 1 and 3". Option 1 was a local Contacts-photos feature, so a person's avatar can show a real photo, followed by retaking the site's pictures. Option 3 is plan 329: real brands in the demo mailbox.

## What exists

- **Sender pictures (plan 22, 252):** `SenderAvatar` (`apps/web/src/components/sender-avatar.tsx`) draws initials, and over them a website icon (`SenderIcon`, `useSenderIcon`), only when `icon && !person`.
- **The icon service** (`packages/backend/src/icons/service.ts`) answers `icons.lookup` from memory and fetches what's missing in the background, per registrable domain, when `senderIcons` is on. Its `IconCache` (`cache.ts`) holds the bytes (32 MB, 4,000 entries, LRU). `IconRef` is `{ id, v, px, full }`.
- **Plan 258 removed "Photos from Google"**, after Google's verification rejected the contacts scopes. It also removed `IconRef.kind`, the people map, the `p:` photo keys and the renderer's photo branches. A person's avatar has looked nothing up since then.
- **The only native code we ship** is the agents' bridge `native/terno-mcp.c` (plan 293). It is compiled by the packagers into `Contents/Resources/bin/terno-mcp` (`scripts/mcp-bridge.mjs`, `package-stage.mjs`), and dev builds compile it under `dist/native/`.
- **The demo** seeds the written mailbox (plan 292). Its 98 people are fictional, and none of them has a picture.

## Design

### 1. A Contacts reader on macOS: `terno-contacts`

- A small Swift command, `native/terno-contacts.swift`. It is built the same way as `terno-mcp`: by the packagers into `Contents/Resources/bin/terno-contacts` (universal, signed with the app), and by the dev build into `dist/native/` with `swiftc`. It is macOS only. Linux and the web don't have it, and the setting doesn't show there.
- It uses `CNContactStore` only:
  - `status` prints the authorization (`notDetermined`, `denied`, `restricted`, `authorized`).
  - `request` asks for access, which shows macOS's prompt for Terno, and prints the result.
  - `list` prints one JSON line per contact that has both an email address and a thumbnail: `{ "emails": [...], "image": "<base64 PNG/JPEG thumbnail>" }`. It reads only `CNContactEmailAddressesKey` and `CNContactThumbnailImageDataKey`, never names, phones or notes.
  - `watch` stays running and prints a line on each `CNContactStoreDidChange`, so a change in Contacts reaches Terno as an event, with no polling (principle 5).
- **Permission.** macOS asks once, attributed to Terno because the helper runs from inside the app bundle. Two additions:
  - `Info.plist` gets `NSContactsUsageDescription`, in English with a Spanish `InfoPlist.strings`: "Terno shows your contacts' photos beside their mail. They stay on this Mac."
  - The entitlements get `com.apple.security.personal-information.addressbook`, which the hardened runtime needs.

### 2. The backend: a photo source beside website icons

- **A `ContactPhotos` port** with `status()`, `request()`, `list()` and `watch(onChange)`. There are two implementations:
  - `MacContactPhotos` spawns the helper by its path, which main passes to the backend as it does the bridge's.
  - `DemoContactPhotos` reads the written demo mailbox's `faces/` folder, with the file name as the address. It is used only where the demo mailbox is seeded (a dev build with `TERNO_DEMO_CORPUS`), so the pictures go through the same path as a real Mac's.
- **The icon service** gains a people map, address → photo bytes, rebuilt from `list()` when the setting turns on, at start while it's on, and on each `watch` change:
  - The bytes go into `IconCache` under `c:<address>` keys.
  - `IconRef` gains `photo?: true`, so the renderer draws it edge to edge in the circle.
  - A lookup answers a contact's photo first. For anyone else it answers as today: a website icon, if `senderIcons` is on and the address isn't a person's.
  - Turning the setting off drops the map and its `c:` keys, and "Forget saved icons" clears them too.
- **The setting** is `contactPhotos: boolean`, off by default and desktop on macOS only. `settings.update` turning it on calls `request()` first:
  - Denied or restricted: the setting stays off, and the error says what happened and what to do next: "Terno can't see your Contacts. Turn it on in System Settings → Privacy & Security → Contacts." The error has a button that opens that pane.
  - Authorized: the switch turns on.
- **Privacy (plan 97).** Nothing leaves the Mac. The helper makes no network request, and the photos live only in the icon cache. This is local data shown locally, so the privacy policy names it in the on-your-computer section.

### 3. The renderer

- `SenderAvatar` mounts its icon layer for a person too when `contactPhotos` is on, with `person` passed to the lookup. A person's answer is only ever a photo, never a website's icon. A `photo` ref is drawn edge to edge in the avatar's circle, and when there's no photo the initials stay.
- Settings → Appearance → Sender pictures gets a "Photos from Contacts" row: a switch with one line, "Your contacts' photos, from the Contacts app on this Mac." It is macOS only and searchable in settings.
- What matters, People, the list and the reader all use `SenderAvatar`, so the photos appear everywhere at once.

### 4. The demo: faces for its people

- `packages/mock-data/demo-corpus/faces/<address>.jpg` holds one face per person in the written mailbox, 98 in all. Each is 256 × 256, generated by an image model (OpenAI's `gpt-image-1`, low quality, about US$2 in all) from a prompt built from the person's world entry (age, background, style), so the faces are fictional people. A script, `scripts/demo-corpus/faces.ts`, makes any missing face, and the outputs are committed, so this runs only once.
- The demo turns `contactPhotos` on with its source, as it turns AI on.

## Tests

- **Helper:** a Swift build check in the packaged smoke (`terno-contacts status` runs and prints a known status). `list`'s output format is parsed by the backend's adapter test against recorded lines.
- **Backend:**
  - `service.test.ts`: a contact's photo is answered before a website icon, and a person's address gets only a photo.
  - Setting it off drops the map and the `c:` keys; forget clears them; a `watch` change rebuilds the map; a denied `request()` leaves the setting off with the error.
- **Renderer:** a person's `SenderAvatar` mounts its icon layer only with `contactPhotos` on and draws a `photo` ref edge to edge (unit tests).
- **e2e (web):** the setting's row isn't there.
- **Desktop:** the packaged app's Info.plist has the usage string, and the entitlements have the address-book key (`package` checks).
- **Demo:** every person in the written mailbox has a face file, 256 px and under 40 KB (`corpus.test.ts`).

## Perf and resources

- Lookups stay memory-only. `list()` runs once at start and on a change, never on a timer, and the `watch` helper is idle between events.
- With a few thousand contacts, the thumbnails (about 5–15 KB each) fit the cache's existing bounds. A contact without an address or a thumbnail is skipped by the helper.

## Out of scope

- Photos from Google, Microsoft or Gravatar: plan 258's reasons hold, and Gravatar would send addresses out.
- Writing to Contacts.
- Windows and Linux contacts.

## Revisions after the Codex review

1. **Nothing from Contacts is written to disk.** `IconCache` persists slots and keys, so photos get their own memory-only store, `ContactPhotoStore`. It maps opaque ids to bytes, and addresses to ids, with each thumbnail stored once and shared by all of a contact's addresses. Tests check that loading, refreshing and clearing write nothing to disk. Plan 258's sweep of old `p:` entries stays as it is.
2. **The store has bounds:**
   - at most 2,000 photos and 16 MB of bytes, newest contacts first;
   - a 64 KB cap per thumbnail;
   - the helper's output is read as a stream, so a refresh never holds two full snapshots.
   An oversized address book has a perf case.
3. **Who asks macOS.** The backend runs in Electron's utility process. Main spawns the helper and passes the results to the backend, so the request comes from the app's own process tree. The address-book entitlement goes on the app, and the packaged check verifies the helper is signed, arm64 and inside the bundle. Consent itself (the prompt's name and text, grant, denial) is checked by hand on the signed build, with synthetic contacts on a spare macOS user, and recorded here.
4. **Builds.**
   - The helper gets its own macOS-only, arm64 compile and staging step, at the same minimum macOS as the app.
   - A dev build compiles it with `swiftc` into `dist/native/` when `swiftc` exists, and otherwise has no Contacts source.
   - In dev, consent is credited to Electron.app or the terminal. That is fine for trying it, but only the signed build proves the prompt.
5. **Turning it on is its own action, not `settings.update`.** `contactPhotos.enable` waits for the prompt outside the settings queue, and commits only if the request is still current. It answers `authorized`, `denied` or `restricted`. On a denial, the row shows a typed message with "Open Contacts settings", which runs a main-process action that opens `x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts`, and nothing else.
6. **A capability, not just a hidden row.** `contactPhotos` shows in the host's capabilities only when a source is installed (macOS desktop, or the demo's). The row and its settings-search entry depend on it, and the backend refuses to enable it without a source. The switch is a per-install setting, kept out of portable exports. An older profile reads it as off.
7. **The watcher's lifecycle:**
   - one owner, subscribed before the first listing;
   - changes coalesce into one refresh, with one more if a change arrives during it;
   - stale results are dropped after disable, forget or shutdown;
   - permission is rechecked when the app becomes active, and the photos are cleared if access is lost.
   Tests cover a change during a listing, a late result after disable, and a restart.
8. **Photos don't depend on website icons.** The renderer hook and the backend lookup each get a separate photo gate, so a photo shows with "Website icons" off and with no website transport (the web). A refresh publishes a change so visible misses ask again, and a full-bleed photo skips the favicon measuring.
9. **Who may get a photo is said at each caller.** The lookup takes `{ email, person }` pairs, and pending batches and snapshots are keyed by both, so one address can be a person in one place and a site in another. The thread row's Spam guard still applies (plan "Spam triggers nothing"), and a contact in a Spam row shows initials.
10. **Turning it off or losing access purges at once:** refs, snapshots and bytes, and late replies are refused. `icons.data` answers a photo id only while the store holds it. Tested with website icons on and a second window open.
11. **The demo's source is chosen on each launch from the profile's recorded edition**, not from the corpus path. So a reopened written demo has its faces, a generated or packaged demo has no Contacts source and never reads the Mac's address book, and the faces cover `world.people`.
12. **The pictures** need the written demo's source and must show decoded photos in What matters' and People's frames, or the capture fails. Follow-ups keeps its crop. Plan 158's UI rating applies to the changed main screens.

## Faces

The written demo's 98 faces in `packages/mock-data/demo-corpus/faces/` were made on 2026-12-02 by `scripts/demo-corpus/faces.ts`.

- **Model.** OpenAI's `gpt-image-2`, at 1024 × 1024 and low quality. `gpt-image-1`, which §4 named, is no longer served by the API.
- **Prompts.** Each prompt comes from the person's world entry: age, origin and job. A `CAST` table in the script fixes what the facts leave open (apparent gender, an age band, a look) so the faces stay varied, and the account a person writes to sets the clothes and setting. A prompt never holds a name or an address.
- **Output.** Each face is resized to 256 × 256 with ImageMagick and saved as JPEG at quality 82 with no metadata, about 12–20 KB each and 1.4 MB in all.
- **Spend.** About US$0.69, worked out from the responses' token usage: the 98 faces plus 8 remade after a look at the contact sheet. Two pairs were near-twins, two looked alike, one looked too old for the facts, and one clashed with its clothes.
- **To regenerate.** `pnpm --filter @terno/backend-dev exec tsx ../../scripts/demo-corpus/faces.ts` makes only the missing faces. Add `--only=<email,…>` to remake some, or `--dry-run` to print the prompts. The key is `OPENAI_API_KEY` from the repo's `.env`; a worktree reads the main checkout's.
- **Test.** `faces.test.ts` checks that every person in `world.people` has a face and that no other file is there, and that each face is a 256 px JPEG under 40 KB with no EXIF, XMP, ICC or comment segments.


## Implementation notes

Built on `t3/mac-contacts-photos` (base `2423c50db`). Where it differs from the sections above:

- **Two lookups, not pairs in one.** A person's avatar asks `icons.people` (memory only, answered at once: a photo or null), and a sender's asks `icons.lookup` (a photo first, then a website icon as before). The renderer keys a person apart from a sender (`iconKey`), so pending batches, snapshots and holds are per key (revision 9's effect), and one frame's misses still go out together.
- **The reader** (`apps/desktop/native/terno-contacts.swift`) lists in two passes: who has an address and a picture (`CNContactImageDataAvailableKey`), then the thumbnails a hundred at a time, stopping at the store's bounds, which main passes on. Contacts has no documented creation date, so "newest first" reverses the store's enumeration order: a heuristic that, if wrong, changes only which 2,000 are kept. `watch` prints `ready` once it listens; main holds a listing until then (5 s at most), so no change falls between the two.
- **Main** (`contacts.ts`) runs it for the backend over the parent port (`contacts`, `contacts-lines`, `contacts-ack`, `contacts-result`, `contacts-watch`, `contacts-changed`, `contacts-cancel`). A listing's batches are acknowledged; with two waiting, the reader's output is paused. Changes are debounced (500 ms); a watcher that dies is started again up to five times a session. The demo mailbox never gets a reader.
- **A refresh holds what changed twice, not everything.** An unchanged photo keeps the string already held (its id is a hash of its bytes). A refresh in which every thumbnail changed holds both sets until it lands (32 MB at most); nothing is buffered beyond the batches in flight.
- **The row.** A denial says so in the row and offers "Open Contacts settings"; a restriction (a managed Mac) says who decides, with nothing to open; a failure says try again. The switch isn't marked invalid: macOS said no, not the switch. The Messages group's footer says photos from Contacts are never saved, where the capability exists.
- **The prompt's reason** comes from the i18n catalog (`macos.contactsUsage`, en and es). The packager writes it into Info.plist and a generated `<lang>.lproj/InfoPlist.strings` for every language, and its check reads them back.
- **Builds.** `scripts/contacts-helper.mjs` compiles the reader with `swiftc -O -target arm64-apple-macos12.0`. The packager stages it beside the agents' bridge (`Resources/bin/terno-contacts`, signed with the app), and `assertMacContacts` checks the signature, that `status` prints a known word, the reason in both languages, and, on a Developer ID build, the address-book entitlement. A dev build copies a compiled reader from `node_modules/.cache/terno-native/` (once per version of the source) into `dist/native/`.
- **The demo.** Seeding the written mailbox turns the switch on. Each launch of a demo profile whose recorded edition is the written one uses `DemoContactPhotos` over `packages/mock-data/demo-corpus/faces/` (a dev build only; a missing folder is no faces). `corpus.test.ts` checks one 256 px JPEG under 40 KB per person in `world.people` once the folder exists; until the faces land it's skipped.
- **Diagnostics** say only that a listing failed, or how long one took: never how many contacts or bytes.
- **Settings in a second window** don't hear the switch change (settings have no broadcast). Its avatars follow anyway: the backend answers no photo once it's off.

## Code review

Codex reviewed `git diff 2423c50db..579419be8` and raised 12 points. Each fix (1 to 8, and 10) has a test that fails without it.

1. **Purged photos stayed drawn.** A reset held what was on screen until its next answer, so a photo could stay while a website icon was fetched (or forever if that failed), and its bytes stayed in the renderer. A purge now sends `photosGone`: every window drops its photo refs and bytes at once. A window also asks again when it reattaches to a new engine, which may have listed before it was back. (`sender-icons.test.ts`)
2. **A batch that waited on disk could return a photo purged meanwhile.** `icons.lookup` and `icons.data` now read the photo store after their awaits. (`service.test.ts`, both calls)
3. **The prompt outlived the call's 30 s deadline.** `contactPhotos.enable` gets ten minutes. A prompt left longer still commits if granted; the row then shows the switch off until the window reads its settings again. (`contact-photos.test.ts`)
4. **Forget purged the photos only after the website cache's disk work**, and not at all if that failed. Now it purges first. (`service.test.ts`)
5. **A website icon fetched while a photo arrived replaced the photo.** When the fetch settles, each waiting address gets its current photo, if it has one. (`service.test.ts`)
6. **A change between the first listing and the watcher's start was missed**, and a `changed` split across chunks was too. The watcher says `ready`, a listing waits for it, and its output is read in lines. (`contacts.test.ts`)
7. **A listing had no backpressure.** Batches are acknowledged, and main pauses the reader while two wait. A cancelled or stopped run is resumed first, so it can close. (`contacts.test.ts`, `contacts-port.test.ts`) The second half, that a refresh may hold two full sets when every photo changed, is taken as is: see the implementation notes (bounded at 32 MB, and rare).
8. **An old engine's run could remove a new engine's run with the same id.** Runs are kept per engine (`EngineRuns`). (`contacts.test.ts`)
9. **"Newest first" rests on enumeration order.** Not changed: Contacts documents no recency, and the order only decides which 2,000 are kept. Said in the implementation notes and the reader's comments.
10. **Diagnostics kept how many photos and bytes a listing had.** `icons.contacts` now carries only its duration. (`contact-photos.test.ts`)
11. **Consent on the signed build** isn't checked by any automated test. It's still owed (below).
12. **The site's privacy policy and pictures.** Out of this branch, by its scope (apps/site isn't touched here). Still owed (below).

## Still owed

- **Consent on the signed build, by hand**, on a spare macOS user with synthetic contacts. Check that the prompt names Terno and shows the reason in English and in Spanish. Check that granting shows the photos, and that denying shows the row's message with "Open Contacts settings", which opens Privacy & Security → Contacts. Check that revoking access while Terno runs purges the photos when a window comes back to the front. Check too that `CNContactStoreDidChange` reaches the reader when a contact's photo changes in Contacts. None of this was run here: the owner's Contacts and macOS's real prompt were never touched.
- **The site** (§12 of the revisions): the privacy policy's on-your-computer section naming Photos from Contacts, in English and Spanish, and the pictures retaken from the written demo with decoded photos in What matters and People.
- **Plan 158's UI rating** of the changed main screens, once the faces land.

## The ring (the owner, 2026-12-02: "we need a ring on thos avatars, the photos alone don't look that good … kind of like we do with logos of sites")

A photo is no longer drawn edge to edge. It sits on the logos' plate (`bg-muted`) in a full-bleed logo's disc (plan 252's `FILL`, 74 %), with that disc's hairline edge. So a person's photo and a company's logo read as one family in every list. `sender-avatar.test.tsx` checks the plate, the disc's size and its ring.

The site (§12): the privacy policy's on-your-computer section names Photos from Contacts, in English and Spanish, and is dated December 2, 2026. `demo-shots.ts` turns the photos on through `contactPhotos.enable` only where the window has a source; in a demo window that is only ever the demo's faces. It refuses What matters' and People's pictures unless a face is drawn in the frame.

People's picture (2026-12-02, the owner: "do the 'people picture' adapting its checks to the new mailbox"). On the written demo every person's page was refused as "the Spanish account's mail is painted". The refused words held every Spanish first name of the fixture's bank, and the written mailbox's Mateo Cordero, near the top of the list, writes in the English accounts too. `demoSpanishWords` now leaves out a first name that anyone writing to the English accounts has. Their full names, and the Spanish account's people's names, are still refused. A test in `generate.test.ts` fails without this. Retaken in light and dark: Olivia Marsh's page, with 11 faces in the frame.

## Fix: the app opened in Spanish (2026-12-11)

The packaged app had `es.lproj` and no `en.lproj`. macOS picks an app's language from the `.lproj` folders it has, in the order of the person's list, and Chromium follows that choice. So on an English-first Mac that also lists Spanish, Terno left on "System" opened in Spanish, and `navigator.languages` started with Spanish. A smoke delegate found it: three mailbox smoke tests failed in Spanish, and a copy of the app with an empty `en.lproj` added passed them.

The packager now writes a folder for every language Terno ships, English's included (`macLocalizations` in `scripts/contacts-helper.mjs`), and the package check requires each one. A unit test holds the list.

Codex review: electron-builder trims Electron's own locales before it copies extraResources, so it neither removes nor duplicates `en.lproj`, and Windows, Store and Linux don't use `stageContacts`. Its one finding was taken: the check matched raw text, so a reason containing `"` or `\` would have failed packaging, and a phrase under another key would have passed. It now reads the value the way macOS does (`readUsage`, through `plutil`), and a test holds that.
