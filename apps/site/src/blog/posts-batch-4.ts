import type { BlogPost } from "./types";

/** Programmatic Track P1: Provider & IMAP setup guides (11 articles, plan 361). */
export const POSTS_BATCH_4: readonly BlogPost[] = [
  {
    slug: "multiple-gmail-accounts-mac-linux",
    title: "How to Use Multiple Gmail Accounts on Mac and Linux Without Browser Tabs",
    description: "Connect personal Gmail and Google Workspace accounts over direct Google OAuth in one local desktop inbox, with clean Archive sync and per-row account labels.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "unified-detail",
      caption: "Multiple accounts in Terno’s sidebar and one unified inbox, with an account label on each conversation row.",
    },
    tldr: "Sign in to each personal Gmail or Google Workspace account with **Continue with Google**. Direct OAuth 2.0 needs no IMAP password and never asks for Google Contacts. Every account syncs straight to your computer into one unified inbox, with an account label on each row so you reply from the right address.",
    sections: [
      {
        id: "why-direct-oauth",
        heading: "Why direct Gmail OAuth beats browser tabs and IMAP passwords",
        blocks: [
          {
            type: "p",
            text: "Juggling three or four Gmail accounts across browser tabs gets old fast. You switch tabs for every sign-in code, search the same invoice three times, and leave gigabytes of browser RAM open all day. Turning on legacy IMAP with an app password also misses Gmail’s native label and All Mail behavior.",
          },
          {
            type: "p",
            text: "**Continue with Google** connects straight to Google’s Gmail API from your Mac or Linux computer. Your tokens stay encrypted in your local profile, no Terno server stores your mail, and you can add as many `@gmail.com` and Google Workspace accounts as you need.",
          },
          {
            type: "table",
            caption: "How direct Gmail OAuth works in Terno on Mac and Linux.",
            headers: ["Setting", "Behavior in Terno", "Notes"],
            rows: [
              ["Sign-in method", "**Continue with Google** (OAuth 2.0)", "No IMAP toggle or Google app password required"],
              ["Permissions requested", "Basic profile + `gmail.modify` only", "Never asks for Google Contacts or People API"],
              ["Archive model", "Removes `INBOX` label; keeps thread in All Mail", "Matches Gmail web and mobile apps exactly"],
              ["Account limit", "Unlimited personal & Workspace accounts", "Unified inbox with per-row account labels"],
              ["Local storage & search", "SQLite index on your computer", "Reads and searches offline across all synced accounts"],
            ],
          },
        ],
      },
      {
        id: "add-gmail-accounts",
        heading: "How to add multiple Gmail and Workspace accounts",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and click **Add account** in the sidebar (or start from the first-run setup screen).",
              "Choose your initial **sync window** (for example, 180 days for fast startup, or a longer window if you want multi-year local history right away).",
              "Click **Continue with Google** and pick your first personal `@gmail.com` or Google Workspace account in the browser.",
              "Approve Gmail access and return to Terno. New mail arrives immediately while recent history backfills in the background.",
              "Click **Add account** again and repeat for your second, third, or fourth Gmail account. Each one joins your unified inbox automatically.",
            ],
          },
          {
            type: "callout",
            title: "No Google Contacts scope required",
            text: "Terno asks Google only for your basic profile and Gmail access (`gmail.modify`), never your Google Contacts. Recipient autocomplete runs locally from the addresses already present in your own synced mail. You can inspect every detail in the [Privacy policy](/privacy/#google).",
          },
        ],
      },
      {
        id: "all-mail-and-sender-safety",
        heading: "How Gmail’s Archive, All Mail, and account labels stay clean",
        blocks: [
          {
            type: "p",
            text: "Gmail stores every message in **All Mail** and uses labels instead of rigid folders. When you press `E` to archive a thread in Terno, it removes the `INBOX` label through Gmail’s API. The thread stays searchable in Archive and All Mail, so your phone stays in step.",
          },
          {
            type: "p",
            text: "When four accounts share one inbox, the main worry is replying to a work client from a personal `@gmail.com` address. Terno puts an account label on every row and replies from the address that received the thread. You can also click one account in the sidebar whenever you want to view it alone.",
          },
        ],
      },
      {
        id: "common-gmail-issues",
        heading: "Fixing common Gmail and Workspace setup issues",
        blocks: [
          {
            type: "ul",
            items: [
              "**Google Workspace blocks third-party apps:** Some company domains restrict unapproved OAuth apps in the Google Admin Console. Ask your Workspace administrator to allow the app under **Security → Access and data control → API controls**.",
              "**Large mailbox taking time on first sync:** Multi-gigabyte Gmail accounts hit Google’s per-user API quota during initial backfill. Terno syncs newest arrivals first so current mail shows up right away while older messages catch up in the background.",
              "**Older message missing from search:** If an email is older than your sync window, widen it in `Settings → Accounts` or search your mail server.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno ask for access to my Google Contacts?",
        a: "No. Terno requests only your basic profile and Gmail (`gmail.modify`) permission. Autocomplete works locally from addresses in your synced conversations.",
      },
      {
        q: "Does archiving a Gmail thread in Terno delete it?",
        a: "No. Archiving removes the `INBOX` label and leaves the thread intact in Gmail’s All Mail and in Terno’s local Archive, so it stays searchable on both desktop and mobile.",
      },
      {
        q: "Can I combine Gmail accounts with Outlook, iCloud, and IMAP in one inbox?",
        a: "Yes. You can connect Gmail alongside [Outlook and Microsoft 365](/blog/outlook-microsoft-365-desktop-email-setup/), [iCloud Mail](/blog/icloud-mail-imap-smtp-setup/), and any IMAP provider in the same unified inbox.",
      },
    ],
    related: ["outlook-microsoft-365-desktop-email-setup", "what-is-local-first-email", "search-emails-by-date-sender-attachment"],
  },

  {
    slug: "outlook-microsoft-365-desktop-email-setup",
    title: "How to Connect Outlook and Microsoft 365 to a Fast Desktop Mail App on Mac and Linux",
    description: "Sign in to Outlook.com, Hotmail, Live, and Microsoft 365 accounts over direct Microsoft OAuth without basic IMAP passwords, with clean Focused Inbox and folder sync.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Outlook & Microsoft 365 · Direct OAuth Setup",
      subtitle: "Personal Outlook.com, Hotmail, Live, MSN, and Microsoft 365 work or school mailboxes",
      rows: [
        { label: "Sign-in method", value: "Continue with Microsoft", note: "Modern OAuth 2.0 (no IMAP password)" },
        { label: "Supported domains", value: "Outlook, Hotmail, Live, MSN, M365", note: "Personal and work/school mailboxes" },
        { label: "Focused Inbox", value: "Focused + Other", note: "Other stays in its own folder under the account" },
      ],
    },
    tldr: "Microsoft retired basic IMAP password logins for Outlook.com, so typing a password or app password will fail. Connect Outlook.com, Hotmail, Live, MSN, and Microsoft 365 accounts with **Continue with Microsoft** (OAuth 2.0) instead. Terno syncs directly with Microsoft’s servers and keeps Focused Inbox, Other, and your folders in step.",
    sections: [
      {
        id: "modern-auth-only",
        heading: "Why Outlook.com and Microsoft 365 require OAuth instead of IMAP passwords",
        blocks: [
          {
            type: "p",
            text: "Microsoft turned off basic username-and-password sign-in for personal Outlook.com, Hotmail, Live, and MSN accounts, and for most Microsoft 365 Exchange Online tenants. Older IMAP guides that point you to `outlook.office365.com` with a password or app password now fail at login.",
          },
          {
            type: "p",
            text: "Use modern OAuth sign-in (**Continue with Microsoft**) instead. Your Mac or Linux app talks straight to Microsoft’s servers using short-lived OAuth tokens encrypted in your local profile, with no extra server in the middle.",
          },
          {
            type: "table",
            caption: "Connection overview for personal Outlook and Microsoft 365 accounts.",
            headers: ["Account type", "Sign-in path", "Manual host/port needed", "Notes"],
            rows: [
              ["Outlook.com, Hotmail, Live, MSN", "**Continue with Microsoft**", "None", "Basic IMAP password login is retired by Microsoft"],
              ["Microsoft 365 (work or school)", "**Continue with Microsoft**", "None", "Supports MFA; some organizations require IT admin approval"],
              ["Shared or delegated M365 mailboxes", "Not supported", "N/A", "Connect only primary user mailboxes"],
            ],
          },
        ],
      },
      {
        id: "connect-microsoft-steps",
        heading: "How to connect Outlook or Microsoft 365 in Terno",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and click **Add account** in the sidebar.",
              "Pick your preferred **sync window** for how much recent mail should download locally for offline search.",
              "Click **Continue with Microsoft** (do not open the IMAP password form).",
              "Sign in with your `@outlook.com`, `@hotmail.com`, `@live.com`, `@msn.com`, or Microsoft 365 work/school address in your browser and complete any MFA prompt.",
              "Once authorized, Terno starts syncing your inbox, Archive, Sent, and custom folders straight to your computer.",
            ],
          },
          {
            type: "callout",
            title: "Typed an Outlook.com address in the IMAP form by habit?",
            text: "If you enter an `@outlook.com`, `@hotmail.com`, `@live.com`, or `@msn.com` address inside **Other mail account**, Terno spots the domain right away. It shows a **Continue with Microsoft** button directly under the email field.",
          },
        ],
      },
      {
        id: "focused-inbox-and-folders",
        heading: "How Focused Inbox, Other, and folders sync",
        blocks: [
          {
            type: "p",
            text: "When Focused Inbox is on, Terno keeps **Focused** mail in your main Inbox and puts **Other** in its own folder under that account in the sidebar. Moving a thread from Other to Inbox trains Outlook’s sort, and bulk actions inside Other affect Other alone.",
          },
          {
            type: "p",
            text: "Your Microsoft folders, flags, read states, and archives sync back to Exchange Online, so Outlook on your phone or browser matches your desktop.",
          },
        ],
      },
      {
        id: "common-microsoft-errors",
        heading: "Fixing common Outlook and Microsoft 365 login issues",
        blocks: [
          {
            type: "ul",
            items: [
              "**“Need admin approval” on a work or school account:** Your organization’s Entra ID (Azure AD) policy blocks user consent for third-party mail apps. Ask your IT admin for approval, or check if your tenant allows desktop mail clients.",
              "**Sign-in fails after entering an Outlook password in IMAP:** Switch back to **Continue with Microsoft**. Basic IMAP password authentication is permanently disabled for consumer Outlook.com domains.",
              "**Conditional Access or VPN interruption:** If your company requires a corporate VPN or device compliance check during OAuth sign-in, connect to the VPN before clicking **Continue with Microsoft**.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Why can I not connect Outlook.com with an IMAP password anymore?",
        a: "Microsoft retired basic password authentication for personal Outlook.com, Hotmail, Live, and MSN mailboxes. Modern OAuth sign-in via **Continue with Microsoft** replaces both regular passwords and legacy app passwords.",
      },
      {
        q: "Does Microsoft 365 work on Linux as well as Mac?",
        a: "Yes. Terno’s desktop build supports direct Microsoft OAuth on both macOS and Linux, syncing your mailbox locally into SQLite for fast offline search.",
      },
      {
        q: "Are shared or delegated Microsoft 365 mailboxes supported?",
        a: "No. Terno connects primary personal Outlook.com and Microsoft 365 work or school mailboxes; shared or delegated Microsoft mailboxes are not supported.",
      },
    ],
    related: ["multiple-gmail-accounts-mac-linux", "icloud-mail-imap-smtp-setup", "what-is-local-first-email"],
  },

  {
    slug: "fastmail-imap-smtp-setup",
    title: "Fastmail IMAP and SMTP Settings: How to Connect Fastmail to a Desktop App",
    description: "Verified Fastmail IMAP and SMTP hostnames, ports, app password steps, and custom-domain setup for Mac and Linux desktop mail.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Fastmail · Verified Server Settings",
      subtitle: "Direct IMAP and SMTP on macOS and Linux using a Fastmail app password",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.fastmail.com : 993", note: "SSL/TLS" },
        { label: "Outgoing (SMTP)", value: "smtp.fastmail.com : 465", note: "SSL/TLS (587 STARTTLS also works)" },
        { label: "Authentication", value: "Fastmail App Password", note: "Settings → Privacy & Security → Integrations" },
      ],
    },
    tldr: "Fastmail works over standard IMAP (`imap.fastmail.com`, port **993**, SSL/TLS) and SMTP (`smtp.fastmail.com`, port **465** SSL/TLS or **587** STARTTLS). Generate a Fastmail **app password** under `Settings → Privacy & Security → Integrations`, because your regular web password is blocked when two-step verification is on.",
    sections: [
      {
        id: "verified-fastmail-settings",
        heading: "Fastmail IMAP and SMTP server details",
        blocks: [
          {
            type: "p",
            text: "Typing an `@fastmail.com` address in Terno fills in `imap.fastmail.com` (993) and `smtp.fastmail.com` (465) on its own. For a custom domain or another desktop client, enter these values:",
          },
          {
            type: "table",
            caption: "Official Fastmail server settings for third-party email clients.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`imap.fastmail.com`", "`smtp.fastmail.com`"],
              ["Port", "`993`", "`465` (or `587`)"],
              ["Security / Encryption", "SSL/TLS (implicit TLS)", "SSL/TLS on `465` (STARTTLS on `587`)"],
              ["Username", "Your primary Fastmail login email", "Your primary Fastmail login email"],
              ["Password", "Fastmail app password (Mail access)", "The same Fastmail app password"],
            ],
          },
        ],
      },
      {
        id: "create-fastmail-app-password",
        heading: "How to generate a Fastmail app password",
        blocks: [
          {
            type: "p",
            text: "Fastmail blocks your main web password on IMAP and SMTP once two-step verification is on, and recommends a separate app password per device:",
          },
          {
            type: "ol",
            items: [
              "Sign in to Fastmail in your browser and open **Settings → Privacy & Security → Integrations**.",
              "Under **App passwords**, click **New app password** and confirm your main Fastmail password.",
              "Give the password a recognizable name such as `Terno on MacBook`.",
              "Set access to **Mail (IMAP/POP/SMTP)** so the password covers both receiving and sending.",
              "Click **Generate password**, copy the 16-character string, and paste it into Terno’s password field.",
            ],
          },
          {
            type: "callout",
            title: "Using a custom domain with Fastmail?",
            text: "Keep `imap.fastmail.com` (993) and `smtp.fastmail.com` (465) as the servers. Terno’s IMAP form submits the account email field as both your login username and sender address. Enter the address Fastmail accepts for IMAP login, either your Fastmail account address or a custom-domain login enabled on that mailbox.",
          },
        ],
      },
      {
        id: "fastmail-folders-and-rules",
        heading: "Keeping Fastmail folders and rules aligned with local categories",
        blocks: [
          {
            type: "p",
            text: "Fastmail supports standard IMAP `IDLE`, `MOVE`, `UIDPLUS`, and `SPECIAL-USE`. New mail pushes quickly, and Archive, Sent, Drafts, and Trash map cleanly with no extra tweaks. Your server-side Sieve rules keep running before messages reach your desktop, while Terno’s local rules and categories organize Fastmail beside your other accounts.",
          },
        ],
      },
      {
        id: "common-fastmail-errors",
        heading: "When Fastmail refuses to connect or send",
        blocks: [
          {
            type: "ul",
            items: [
              "**Authentication rejected:** Confirm you generated an app password with **Mail (IMAP/POP/SMTP)** access rather than a calendar-only password or your main web password.",
              "**SMTP blocked on hotel or office Wi-Fi:** Terno’s preset uses port `465` (SSL/TLS). If a strict network blocks port `465`, switch outgoing SMTP to port `587` (STARTTLS).",
              "**Custom domain rejected at login:** Enter your primary Fastmail login address in the account email field, not an unauthenticated alias.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno fill in Fastmail’s IMAP and SMTP servers automatically?",
        a: "Yes. Entering an `@fastmail.com` address in Terno’s IMAP setup automatically fills `imap.fastmail.com` on port `993` and `smtp.fastmail.com` on port `465`. For custom domains hosted at Fastmail, type those two hostnames directly.",
      },
      {
        q: "Should I use port 465 or 587 for Fastmail SMTP?",
        a: "Fastmail supports both. Port `465` uses implicit SSL/TLS and is Terno’s default preset for Fastmail; port `587` uses STARTTLS and is a reliable fallback if a network blocks `465`.",
      },
      {
        q: "Can I revoke a Fastmail app password later without changing my main login?",
        a: "Yes. Open **Settings → Privacy & Security → Integrations** in Fastmail and delete that single app password at any time.",
      },
    ],
    related: ["migadu-imap-smtp-setup", "icloud-mail-imap-smtp-setup", "what-is-local-first-email"],
  },

  {
    slug: "yahoo-mail-imap-smtp-setup",
    title: "Yahoo Mail IMAP and SMTP Settings: Fixing Login Errors and App Passwords",
    description: "Verified Yahoo Mail IMAP and SMTP settings, how to generate a Yahoo app password when regular logins fail, and quick ways to clear promotional mail.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Yahoo Mail · Verified Server Settings",
      subtitle: "Works on macOS and Linux with a 16-character Yahoo app password",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.mail.yahoo.com : 993", note: "SSL/TLS" },
        { label: "Outgoing (SMTP)", value: "smtp.mail.yahoo.com : 465", note: "SSL/TLS" },
        { label: "Authentication", value: "Yahoo App Password", note: "Account Security → Generate app password" },
      ],
    },
    tldr: "Yahoo Mail rejects your regular web password in desktop mail apps. Create a 16-character **Yahoo app password** in Account Security first, then connect with `imap.mail.yahoo.com` on port **993** (SSL/TLS) and `smtp.mail.yahoo.com` on port **465** (SSL/TLS).",
    sections: [
      {
        id: "verified-yahoo-settings",
        heading: "Yahoo Mail servers and ports",
        blocks: [
          {
            type: "p",
            text: "These settings work for `@yahoo.com`, `@ymail.com`, and `@rocketmail.com` accounts. Entering an `@yahoo.com` address in Terno fills in `imap.mail.yahoo.com` (993) and `smtp.mail.yahoo.com` (465) automatically.",
          },
          {
            type: "table",
            caption: "Verified Yahoo Mail server settings for desktop IMAP clients.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`imap.mail.yahoo.com`", "`smtp.mail.yahoo.com`"],
              ["Port", "`993`", "`465`"],
              ["Security / Encryption", "SSL/TLS (implicit TLS)", "SSL/TLS (implicit TLS)"],
              ["Username", "Your full Yahoo email (e.g. `you@yahoo.com`)", "Your full Yahoo email (e.g. `you@yahoo.com`)"],
              ["Password", "16-character Yahoo app password", "The same Yahoo app password"],
            ],
          },
        ],
      },
      {
        id: "generate-yahoo-app-password",
        heading: "How to generate a Yahoo app password",
        blocks: [
          {
            type: "p",
            text: "Most Yahoo Mail IMAP login errors happen because Yahoo blocks your standard web password on IMAP and SMTP connections. Generate a dedicated app password in a minute:",
          },
          {
            type: "ol",
            items: [
              "Sign in to your Yahoo account in a browser and open **Account Info → Account Security**.",
              "Make sure **2-step verification** is turned on for your account.",
              "Scroll to **External connections** or **Generate app password** and click **Generate app password**.",
              "Enter a label such as `Terno Desktop` and click **Generate password**.",
              "Copy the 16-character code (spaces can be left out) and paste it into Terno’s password field.",
            ],
          },
          {
            type: "callout",
            title: "Using @ymail.com or @rocketmail.com?",
            text: "Both domains run on Yahoo’s servers. Type `imap.mail.yahoo.com` (port `993`) and `smtp.mail.yahoo.com` (port `465`), enter your full `@ymail.com` or `@rocketmail.com` address in the account email field, and paste a Yahoo app password.",
          },
        ],
      },
      {
        id: "clean-up-yahoo-promos",
        heading: "Taming high-volume promotional mail on older Yahoo accounts",
        blocks: [
          {
            type: "p",
            text: "Older Yahoo mailboxes often hold tens of thousands of retail promos and newsletters. Start with a 90-day or 180-day sync window so your inbox loads in seconds. Then clear repeat store senders in one pass using our guide to [archiving all emails from one sender](/blog/archive-all-emails-from-one-sender/).",
          },
        ],
      },
      {
        id: "common-yahoo-errors",
        heading: "Why Yahoo Mail logins fail and how to fix them",
        blocks: [
          {
            type: "ul",
            items: [
              "**Incorrect username or password (IMAP):** Replace your regular Yahoo web password with a fresh 16-character Yahoo app password. Also check that your full `@yahoo.com` address is in the account email field.",
              "**“Feature not available right now” when generating an app password:** Yahoo periodically pauses app password creation right after a password reset or on brand-new accounts. Wait 24 hours with 2-step verification active, then try again.",
              "**Slow sync or temporary throttling:** Yahoo limits concurrent IMAP connections per account. Close unused mail apps connected to the same Yahoo address and let the initial sync settle.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Why does Yahoo Mail say my password is wrong when it works on the web?",
        a: "Yahoo requires a separate 16-character app password for third-party IMAP and SMTP apps. Your regular web password is intentionally rejected by `imap.mail.yahoo.com`.",
      },
      {
        q: "Do @ymail.com and @rocketmail.com use the same Yahoo IMAP settings?",
        a: "Yes. Both use `imap.mail.yahoo.com` on port `993` (SSL/TLS) and `smtp.mail.yahoo.com` on port `465` (SSL/TLS) with a Yahoo app password.",
      },
      {
        q: "Will connecting Yahoo Mail to Terno delete emails from Yahoo webmail or my phone?",
        a: "No. IMAP mirrors your folders and read states directly with Yahoo’s servers, so your phone and Yahoo webmail stay completely in sync.",
      },
    ],
    related: ["archive-all-emails-from-one-sender", "icloud-mail-imap-smtp-setup", "gmx-mail-imap-smtp-setup"],
  },

  {
    slug: "proton-mail-bridge-imap-setup",
    title: "Proton Mail Bridge IMAP Setup on Mac and Linux: Step-by-Step Guide",
    description: "Connect Proton Mail to a fast desktop client on Mac and Linux using Proton Mail Bridge over local loopback 127.0.0.1, IMAP port 1143, and SMTP port 1025.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Proton Mail Bridge · Local Loopback Settings",
      subtitle: "Requires a paid Proton plan with Proton Mail Bridge running on Mac or Linux",
      rows: [
        { label: "Incoming (IMAP)", value: "127.0.0.1 : 1143", note: "STARTTLS (local loopback)" },
        { label: "Outgoing (SMTP)", value: "127.0.0.1 : 1025", note: "STARTTLS (local loopback)" },
        { label: "Password", value: "Bridge-generated password", note: "Never your Proton web password" },
      ],
    },
    tldr: "Proton Mail encrypts mail end-to-end, so desktop apps connect through **Proton Mail Bridge** on local loopback `127.0.0.1`. Use IMAP port **1143** (STARTTLS), SMTP port **1025** (STARTTLS), and the **Bridge-generated password** instead of your Proton web password. Leave Bridge running in the background on Mac or Linux so mail keeps syncing.",
    sections: [
      {
        id: "verified-bridge-settings",
        heading: "Local loopback ports for Proton Mail Bridge",
        blocks: [
          {
            type: "p",
            text: "Because Proton Mail encrypts messages on its servers, standard IMAP apps cannot talk to Proton directly. **Proton Mail Bridge** runs on your Mac or Linux computer, handles decryption and encryption in the background, and exposes a local IMAP and SMTP server on `127.0.0.1`.",
          },
          {
            type: "table",
            caption: "Default Proton Mail Bridge local loopback settings on Mac and Linux.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`127.0.0.1`", "`127.0.0.1`"],
              ["Port", "`1143`", "`1025`"],
              ["Security / Encryption", "STARTTLS", "STARTTLS"],
              ["Username", "Your Proton email shown in Bridge", "Your Proton email shown in Bridge"],
              ["Password", "Bridge-generated mailbox password", "The same Bridge-generated password"],
            ],
          },
        ],
      },
      {
        id: "bridge-step-by-step",
        heading: "Step-by-step setup on Mac and Linux",
        blocks: [
          {
            type: "ol",
            items: [
              "Install **Proton Mail Bridge** (requires a paid Proton Mail plan) on macOS or Linux and sign in with your Proton account.",
              "In Proton Mail Bridge, open your account’s **Mailbox details** panel and note the username, Bridge-generated password, IMAP port (`1143`), and SMTP port (`1025`).",
              "Set Proton Mail Bridge to start automatically at login so it stays running in the background on your Mac menu bar or Linux desktop session.",
              "Open Terno, click **Add account → Other mail account**, and enter your Proton email address and the **Bridge-generated password**.",
              "Set the incoming server to `127.0.0.1` on port `1143` and the outgoing server to `127.0.0.1` on port `1025`. Typing `@proton.me` fills `127.0.0.1` and SMTP `1025` for you, so change the IMAP port from `993` to `1143` and click **Connect account**.",
            ],
          },
          {
            type: "callout",
            title: "Using a custom domain or Split Addresses mode in Proton?",
            text: "Keep `127.0.0.1` (`1143` and `1025`) and use the exact email address and mailbox password shown for that mailbox in Bridge. Because Terno’s IMAP form submits the account email field as your IMAP/SMTP username, enter the exact address listed under Bridge’s **Mailbox details**. Turn on Split Addresses mode in Bridge if you want a custom domain added as its own mailbox.",
          },
        ],
      },
      {
        id: "local-privacy-with-proton",
        heading: "Keeping Proton’s privacy guarantees intact on your computer",
        blocks: [
          {
            type: "p",
            text: "Pairing Proton Mail Bridge with a [local-first email client](/blog/what-is-local-first-email/) keeps decrypted mail off third-party clouds. All traffic stays on loopback (`127.0.0.1`) inside your own machine. Terno blocks remote tracking pixels by default and keeps its SQLite database on your disk. You can also turn off **Use AI with this account** in `Settings → Accounts` (or skip AI completely) so no Proton text leaves your computer.",
          },
        ],
      },
      {
        id: "common-bridge-errors",
        heading: "Troubleshooting Proton Mail Bridge connection errors",
        blocks: [
          {
            type: "ul",
            items: [
              "**Connection refused on 127.0.0.1:1143:** Proton Mail Bridge is closed or paused. Launch Bridge and make sure it is signed in and syncing before retrying.",
              "**Authentication failed:** You entered your Proton web login password instead of the random mailbox password shown inside Bridge’s **Mailbox details**.",
              "**TLS or certificate error on port 1143 / 1025:** Check that IMAP uses port `1143` (not `993`) and SMTP uses `1025` (not `465`). Bridge expects STARTTLS on both ports and creates a self-signed TLS certificate on `127.0.0.1:1143`. If setup fails with a certificate error, export Bridge’s TLS certificate from Bridge settings and trust it in your OS keychain or certificate store.",
              "**Port already in use:** If another local tool occupies `1143` or `1025`, change the ports inside Proton Mail Bridge’s **Advanced settings** and enter those matching numbers in Terno.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Proton Mail Bridge require a paid Proton plan?",
        a: "Yes. Proton limits Bridge access to paid Proton Mail plans. Free Proton accounts can only be read in Proton’s own web and mobile apps.",
      },
      {
        q: "Do I have to keep Proton Mail Bridge running in the background?",
        a: "Yes. Bridge is the local decryption service on `127.0.0.1`. When Bridge is closed, Terno can still search and read already-synced mail offline, and will sync new messages again once Bridge starts.",
      },
      {
        q: "Does connecting Proton Mail to Terno send my decrypted mail to Terno’s servers?",
        a: "No. Terno has zero servers storing your mail. Everything syncs locally over `127.0.0.1` into SQLite on your computer, and you can keep AI disabled for your Proton account in `Settings → Accounts`.",
      },
    ],
    related: ["what-is-local-first-email", "mailbox-org-imap-smtp-setup", "posteo-imap-smtp-setup"],
  },

  {
    slug: "zoho-mail-imap-smtp-setup",
    title: "Zoho Mail IMAP and SMTP Settings for Business and Personal Domains",
    description: "Verified Zoho Mail US, EU, and India IMAP and SMTP hosts, custom-domain pro hosts, enabling IMAP in Zoho settings, and 2FA app passwords.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Zoho Mail · Verified Server Settings",
      subtitle: "Match your Zoho data center (US, EU, or IN) and enable IMAP in Zoho first",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.zoho.com : 993", note: "SSL/TLS (.eu / .in / imappro.zoho.com)" },
        { label: "Outgoing (SMTP)", value: "smtp.zoho.com : 465", note: "SSL/TLS (587 STARTTLS also works)" },
        { label: "Prerequisite", value: "Enable IMAP in Zoho", note: "Plus App Password if 2FA is active" },
      ],
    },
    tldr: "Before adding Zoho Mail, check your Zoho data center (`.com`, `.eu`, `.in`, `.com.au`, `.jp`, or `.com.cn`) and turn on **IMAP Access** in Zoho Mail settings. Business custom-domain accounts use `imappro` and `smtppro` hosts on IMAP port **993** (SSL/TLS) and SMTP port **465** (SSL/TLS) or **587** (STARTTLS). Generate a Zoho app password if two-factor authentication is on.",
    sections: [
      {
        id: "zoho-regional-hosts",
        heading: "Zoho Mail IMAP and SMTP hosts by data center",
        blocks: [
          {
            type: "p",
            text: "Zoho splits accounts across regional data centers. Check the domain in your browser’s address bar after signing in to Zoho Mail (`mail.zoho.com`, `mail.zoho.eu`, `mail.zoho.in`, or another Zoho region) and use the matching pair below:",
          },
          {
            type: "table",
            caption: "Official Zoho Mail IMAP (port 993 SSL/TLS) and SMTP (port 465 SSL/TLS or 587 STARTTLS) hostnames.",
            headers: ["Region / Account type", "Incoming (IMAP · 993 SSL/TLS)", "Outgoing (SMTP · 465 SSL/TLS or 587 STARTTLS)"],
            rows: [
              ["US personal (`@zoho.com` / `@zohomail.com`)", "`imap.zoho.com`", "`smtp.zoho.com`"],
              ["US custom domain organization", "`imappro.zoho.com`", "`smtppro.zoho.com`"],
              ["EU personal / custom domain", "`imap.zoho.eu` (`imappro.zoho.eu`)", "`smtp.zoho.eu` (`smtppro.zoho.eu`)"],
              ["India personal / custom domain", "`imap.zoho.in` (`imappro.zoho.in`)", "`smtp.zoho.in` (`smtppro.zoho.in`)"],
            ],
          },
        ],
      },
      {
        id: "enable-zoho-imap-and-tfa",
        heading: "Enable IMAP access and create a Zoho app password",
        blocks: [
          {
            type: "ol",
            items: [
              "Sign in to Zoho Mail in your browser and open **Settings → Mail Accounts**.",
              "Select your account, open **IMAP**, check **IMAP Access**, and save.",
              "If two-factor authentication (TFA) is on, open **Zoho Accounts → Security → App Passwords**. Click **Generate New Password**, label it `Terno`, and copy the password.",
              "Open Terno and click **Add account → Other mail account**. Enter your email, password (or Zoho app password), and your regional IMAP (`993`) and SMTP (`465` or `587`) hosts.",
            ],
          },
          {
            type: "callout",
            title: "Using a custom domain with Zoho Mail?",
            text: "Terno’s IMAP form submits the account email field as both your IMAP/SMTP login username and your sender address, with no separate username field. Enter the address Zoho accepts for IMAP login. Use your custom-domain mailbox address, or your primary Zoho address if the custom domain is an alias.",
          },
        ],
      },
      {
        id: "common-zoho-errors",
        heading: "Fixing Zoho Mail IMAP and SMTP errors",
        blocks: [
          {
            type: "ul",
            items: [
              "**Login rejected despite right password:** Check that you matched your data center (`.com`, `.eu`, `.in`, `.com.au`, `.jp`, or `.com.cn`). An EU account trying to sign in against `imap.zoho.com` always fails.",
              "**IMAP disabled on a free custom-domain plan:** Zoho’s newer free custom-domain tier limits IMAP and SMTP to web and mobile apps. Paid Zoho Mail Lite, Premium, and Workplace plans include full IMAP access, which an admin can enable in the Zoho Mail Admin Console.",
              "**Two-factor authentication blocks login:** Zoho rejects your main password over IMAP when TFA is on. Generate a dedicated app password under Zoho Accounts Security.",
              "**Outgoing mail rejected (553 Relaying disallowed):** Check that your account email matches an authorized sender address configured in Zoho Mail.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "How do I know which regional Zoho IMAP and SMTP host to use?",
        a: "Sign in to Zoho Mail in a browser and check the domain in your address bar. Zoho runs regional hosts for `.com` (US), `.eu` (Europe), `.in` (India), `.com.au` (Australia), `.jp` (Japan), and `.com.cn` (China), plus `imappro` and `smtppro` for custom-domain organizations. Confirm the exact hosts listed in your Zoho Mail **IMAP Access** settings.",
      },
      {
        q: "Does Zoho Mail require an app password for IMAP?",
        a: "Only when two-factor authentication is enabled on your Zoho account. If TFA is off, your Zoho mailbox password works once IMAP Access is enabled.",
      },
      {
        q: "Can I connect multiple Zoho business domains into one desktop inbox?",
        a: "Yes. Add each Zoho mailbox separately in Terno and they will sync into one unified inbox with clear account labels on every thread.",
      },
    ],
    related: ["migadu-imap-smtp-setup", "fastmail-imap-smtp-setup", "custom-domain-self-hosted-imap-setup"],
  },

  {
    slug: "migadu-imap-smtp-setup",
    title: "Migadu IMAP and SMTP Settings: Clean Setup for Custom Domain Email",
    description: "Verified Migadu IMAP and SMTP hostnames and ports, managing multiple custom-domain mailboxes in one inbox, and keeping sender identities clean.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Migadu · Verified Server Settings",
      subtitle: "Standard SSL/TLS IMAP and SMTP for any custom domain hosted on Migadu",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.migadu.com : 993", note: "SSL/TLS" },
        { label: "Outgoing (SMTP)", value: "smtp.migadu.com : 465", note: "SSL/TLS" },
        { label: "Username", value: "Full email address", note: "e.g. you@yourdomain.com" },
      ],
    },
    tldr: "Every custom domain on Migadu connects through two servers: `imap.migadu.com` on port **993** (SSL/TLS) and `smtp.migadu.com` on port **465** (SSL/TLS). Sign in with your full email (`you@yourdomain.com`). Add each domain to one desktop inbox to keep every address separate without browser tabs.",
    sections: [
      {
        id: "verified-migadu-settings",
        heading: "One server pair for every Migadu domain",
        blocks: [
          {
            type: "p",
            text: "No matter how many custom domains you host on Migadu, every mailbox connects through the same two Migadu servers:",
          },
          {
            type: "table",
            caption: "Official Migadu IMAP and SMTP server settings.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`imap.migadu.com`", "`smtp.migadu.com`"],
              ["Port", "`993`", "`465`"],
              ["Security / Encryption", "SSL/TLS (implicit TLS)", "SSL/TLS (implicit TLS)"],
              ["Username", "Your full mailbox address (`you@yourdomain.com`)", "Your full mailbox address (`you@yourdomain.com`)"],
              ["Password", "Your Migadu mailbox password", "The same mailbox password"],
            ],
          },
        ],
      },
      {
        id: "connect-migadu-steps",
        heading: "How to connect a Migadu mailbox in Terno",
        blocks: [
          {
            type: "ol",
            items: [
              "Confirm IMAP and SMTP are enabled for the mailbox in the **Migadu Admin Console** under **Mailboxes → your mailbox → Protocols**.",
              "Open Terno and click **Add account → Other mail account**.",
              "Enter your full custom-domain email (`you@yourdomain.com`), your display name, and your Migadu mailbox password.",
              "Replace the auto-suggested `imap.yourdomain.com` and `smtp.yourdomain.com` hostnames with `imap.migadu.com` (port `993`) and `smtp.migadu.com` (port `465`).",
              "Click **Connect account** to begin direct local syncing.",
            ],
          },
          {
            type: "callout",
            title: "Using a Migadu alias or secondary domain address?",
            text: "Terno’s IMAP form submits the account email field as both your IMAP/SMTP login username and your sender address, with no separate username field. Enter the full Migadu mailbox address (`you@yourdomain.com`) that signs in to `imap.migadu.com`. To send from a second address, add it as its own mailbox in Migadu.",
          },
        ],
      },
      {
        id: "multiple-migadu-domains",
        heading: "Keeping multiple custom domains organized in one inbox",
        blocks: [
          {
            type: "p",
            text: "People pick Migadu because one plan covers unlimited domains and mailboxes, from personal mail to a side project `support@`, consulting work, and family addresses. In Terno, each Migadu mailbox gets its own row label in the unified inbox and replies from the address that received the thread. You can also set a separate display name and signature for each one in `Settings → Accounts`.",
          },
        ],
      },
      {
        id: "common-migadu-errors",
        heading: "Fixing Migadu login and delivery errors",
        blocks: [
          {
            type: "ul",
            items: [
              "**Server not found (ENOTFOUND):** Most mail apps guess `imap.yourdomain.com` when you type a custom domain. Always replace both hostnames with `imap.migadu.com` and `smtp.migadu.com`.",
              "**Login rejected on a newly created mailbox:** Check **Protocols** in Migadu’s admin panel to make sure IMAP and SMTP access are turned on for that mailbox.",
              "**Sent mail rejected or bounced:** Run Migadu’s DNS diagnostics to confirm your domain’s SPF, DKIM, and DMARC records are green. Also check that you have not hit your daily send cap.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Should I enter my own domain or migadu.com as the IMAP server?",
        a: "Always use `imap.migadu.com` (port `993`) and `smtp.migadu.com` (port `465`), even when your email address uses your own custom domain.",
      },
      {
        q: "Can I connect several Migadu domains in Terno at the same time?",
        a: "Yes. Terno supports unlimited accounts in one unified inbox, with per-row account labels and separate display names and signatures for each mailbox.",
      },
      {
        q: "Does Migadu support IMAP IDLE push for instant delivery?",
        a: "Yes. Migadu’s IMAP servers support `IDLE`, so new messages push directly to your desktop app without constant polling.",
      },
    ],
    related: ["fastmail-imap-smtp-setup", "custom-domain-self-hosted-imap-setup", "zoho-mail-imap-smtp-setup"],
  },

  {
    slug: "mailbox-org-imap-smtp-setup",
    title: "Mailbox.org IMAP and SMTP Settings: Private German Email on Desktop",
    description: "Verified Mailbox.org IMAP and SMTP settings, local-first storage with blocked tracking pixels, and keeping private mail completely free of cloud AI.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Mailbox.org · Verified Server Settings",
      subtitle: "Private German email synced directly over TLS to Mac and Linux",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.mailbox.org : 993", note: "SSL/TLS" },
        { label: "Outgoing (SMTP)", value: "smtp.mailbox.org : 465", note: "SSL/TLS (587 STARTTLS also works)" },
        { label: "Username", value: "Primary address", note: "Full email address (you@mailbox.org)" },
      ],
    },
    tldr: "Mailbox.org syncs over TLS at `imap.mailbox.org` (port **993**, SSL/TLS) and `smtp.mailbox.org` (port **465** SSL/TLS or **587** STARTTLS), using your full primary address as the login. If two-factor authentication is on, create a dedicated email app password with IMAP and SMTP enabled in Mailbox.org first.",
    sections: [
      {
        id: "verified-mailbox-org-settings",
        heading: "Mailbox.org IMAP and SMTP server details",
        blocks: [
          {
            type: "p",
            text: "Use these Mailbox.org settings to connect directly over encrypted TLS from macOS or Linux:",
          },
          {
            type: "table",
            caption: "Official Mailbox.org server settings for desktop email clients.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`imap.mailbox.org`", "`smtp.mailbox.org`"],
              ["Port", "`993`", "`465` (or `587`)"],
              ["Security / Encryption", "SSL/TLS (implicit TLS)", "SSL/TLS on `465` (STARTTLS on `587`)"],
              ["Username", "Your full primary address (`you@mailbox.org`)", "Your full primary address (`you@mailbox.org`)"],
              ["Password", "Mailbox.org password (or email app password with 2FA)", "The same password"],
            ],
          },
        ],
      },
      {
        id: "connect-mailbox-org-steps",
        heading: "Step-by-step setup on Mac and Linux",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and click **Add account → Other mail account**.",
              "Enter your full `you@mailbox.org` address and your Mailbox.org password (or your dedicated email app password if 2FA is active).",
              "Verify the incoming server is `imap.mailbox.org` on port `993` and the outgoing server is `smtp.mailbox.org` on port `465` (or `587` if your network blocks `465`).",
              "Click **Connect account** to sync directly from Mailbox.org’s servers in Germany to your local SQLite database.",
            ],
          },
          {
            type: "callout",
            title: "Using a custom domain with Mailbox.org?",
            text: "Keep `imap.mailbox.org` and `smtp.mailbox.org` as the server hosts. Terno’s IMAP form submits the account email field as both your login username and sender address. Enter the full address Mailbox.org accepts for IMAP login, such as your primary `@mailbox.org` address or a custom-domain login enabled on that mailbox.",
          },
        ],
      },
      {
        id: "privacy-defaults-for-mailbox-org",
        heading: "Privacy defaults that match Mailbox.org",
        blocks: [
          {
            type: "p",
            text: "Choosing a privacy-focused German provider makes little sense if your mail app copies every message to a vendor cloud. Terno syncs straight between your computer and `imap.mailbox.org` and blocks remote tracking images until you choose to load them. You can also turn off sender website icons in `Settings → Appearance`.",
          },
          {
            type: "p",
            text: "Terno’s free email app runs with zero AI. If you turn on AI for a work account, switch off **Use AI with this account** for Mailbox.org in `Settings → Accounts`. You can also point `Settings → AI` at a local model like Ollama or LM Studio.",
          },
        ],
      },
      {
        id: "common-mailbox-org-errors",
        heading: "When Mailbox.org blocks a login or send",
        blocks: [
          {
            type: "ul",
            items: [
              "**Login fails when 2FA is active:** When two-factor authentication is on in Mailbox.org, your main web password is rejected for IMAP and SMTP. Open Mailbox.org’s security settings, generate a dedicated **email app password** with IMAP and SMTP enabled, and paste it into Terno.",
              "**Alias rejected at login:** Authenticate with your primary `@mailbox.org` address rather than a disposable alias.",
              "**SMTP timeout on port 465:** Some corporate or public Wi-Fi networks block port `465`. Switch outgoing SMTP to `smtp.mailbox.org` on port `587` (STARTTLS).",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Do I use my main Mailbox.org password when 2FA is enabled?",
        a: "No. When 2FA is turned on, generate a dedicated **email app password** in Mailbox.org’s settings and enable IMAP and SMTP for it, then enter that app password in Terno.",
      },
      {
        q: "Does connecting Mailbox.org to Terno upload my mail to a cloud server?",
        a: "No. Terno connects directly from your Mac or Linux computer to `imap.mailbox.org` and `smtp.mailbox.org` and keeps your synced copy locally on disk.",
      },
      {
        q: "Can I keep Mailbox.org excluded from AI if I use Terno Pro on another account?",
        a: "Yes. Open `Settings → Accounts`, select your Mailbox.org account, and turn off **Use AI with this account** so none of its messages are sent to any AI provider.",
      },
    ],
    related: ["posteo-imap-smtp-setup", "what-is-local-first-email", "proton-mail-bridge-imap-setup"],
  },

  {
    slug: "posteo-imap-smtp-setup",
    title: "Posteo IMAP and SMTP Settings: Connecting Privacy-Focused Mail on Mac and Linux",
    description: "Verified Posteo IMAP and SMTP settings using posteo.de, TLS security details, alias handling, and local-first privacy defaults on Mac and Linux.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Posteo · Verified Server Settings",
      subtitle: "One hostname (posteo.de) for both encrypted IMAP and SMTP on Mac and Linux",
      rows: [
        { label: "Incoming (IMAP)", value: "posteo.de : 993", note: "SSL/TLS" },
        { label: "Outgoing (SMTP)", value: "posteo.de : 465", note: "SSL/TLS (587 STARTTLS also works)" },
        { label: "Username", value: "Full Posteo address", note: "e.g. you@posteo.de (or Posteo alias domain)" },
      ],
    },
    tldr: "Posteo serves both incoming IMAP (port **993**, SSL/TLS) and outgoing SMTP (port **465** SSL/TLS or **587** STARTTLS) from a single hostname: `posteo.de`. Leave off any `imap.` or `smtp.` prefix, sign in with your full `you@posteo.de` address, and pair it with local storage and blocked tracking images.",
    sections: [
      {
        id: "verified-posteo-settings",
        heading: "Posteo server details (one hostname for both)",
        blocks: [
          {
            type: "p",
            text: "Unlike many providers that split `imap.` and `smtp.` subdomains, Posteo serves both protocols from the bare hostname `posteo.de`. Using `imap.posteo.de` or `smtp.posteo.de` will fail TLS certificate checks.",
          },
          {
            type: "table",
            caption: "Official Posteo server settings for third-party email apps.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`posteo.de`", "`posteo.de`"],
              ["Port", "`993`", "`465` (or `587`)"],
              ["Security / Encryption", "SSL/TLS (implicit TLS)", "SSL/TLS on `465` (STARTTLS on `587`)"],
              ["Username", "Your full Posteo address (`you@posteo.de`)", "Your full Posteo address (`you@posteo.de`)"],
              ["Password", "Your Posteo mailbox password", "Your Posteo mailbox password"],
            ],
          },
        ],
      },
      {
        id: "connect-posteo-steps",
        heading: "How to connect Posteo on Mac and Linux",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and click **Add account → Other mail account**.",
              "Enter your full Posteo email address (`you@posteo.de` or your Posteo domain variant) and your Posteo password.",
              "Replace the auto-filled `imap.posteo.de` and `smtp.posteo.de` fields with `posteo.de` for both incoming and outgoing servers.",
              "Keep incoming port `993` (SSL/TLS) and outgoing port `465` (SSL/TLS). Switch outgoing to `587` (STARTTLS) if your network blocks `465`.",
              "Click **Connect account** to start syncing directly over TLS.",
            ],
          },
          {
            type: "callout",
            title: "Using @posteo.net, @posteo.org, or a Posteo alias?",
            text: "Keep `posteo.de` as the server host for every Posteo domain (`@posteo.net`, `@posteo.org`, `@posteo.eu`, `@posteo.me`, and others). Terno’s IMAP form submits the account email field as both your login username and sender address, so sign in with your primary Posteo address.",
          },
        ],
      },
      {
        id: "tls-and-local-privacy",
        heading: "Keeping your local client as private as Posteo",
        blocks: [
          {
            type: "p",
            text: "Posteo enforces modern TLS and DANE on its servers. Terno connects straight from your computer to `posteo.de` with no cloud relay in the middle. Your search index stays in SQLite on your drive, remote tracking images stay blocked by default, and sender website icons can be switched off in `Settings → Appearance`. You can run Terno free with no AI, or exclude Posteo in `Settings → Accounts` if you use AI on another inbox.",
          },
        ],
      },
      {
        id: "common-posteo-errors",
        heading: "Fixing Posteo certificate and login errors",
        blocks: [
          {
            type: "ul",
            items: [
              "**Certificate or hostname mismatch:** Check that both IMAP and SMTP hosts are set to `posteo.de` with no `imap.` or `smtp.` prefix.",
              "**Authentication failed:** Enter your full email address including `@posteo.de` in the account email field (Terno uses it as your IMAP/SMTP username). Short usernames without the domain are rejected. If 2FA is on for Posteo webmail, IMAP and SMTP still use your regular mailbox password.",
              "**Outbound send fails on restrictive Wi-Fi:** Change outgoing port from `465` to `587` (STARTTLS) while keeping `posteo.de` as the host.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Why does Posteo use posteo.de instead of imap.posteo.de?",
        a: "Posteo serves both IMAP and SMTP from the single hostname `posteo.de` with a matching TLS certificate. Adding `imap.` or `smtp.` in front causes connection or certificate errors.",
      },
      {
        q: "What server hostname should I use for @posteo.net or @posteo.org?",
        a: "Still use `posteo.de` for both IMAP (`993`) and SMTP (`465` or `587`), regardless of which Posteo domain your address uses.",
      },
      {
        q: "Does turning on Posteo two-factor authentication break IMAP?",
        a: "No. Posteo’s TOTP two-factor check protects webmail sign-in; desktop IMAP and SMTP continue authenticating with your Posteo mailbox password over TLS.",
      },
    ],
    related: ["mailbox-org-imap-smtp-setup", "what-is-local-first-email", "proton-mail-bridge-imap-setup"],
  },

  {
    slug: "gmx-mail-imap-smtp-setup",
    title: "GMX Mail IMAP and SMTP Settings (and How to Enable IMAP Access)",
    description: "Solve the top GMX login error by enabling POP3 and IMAP in GMX webmail first, then connect with verified imap.gmx.com and mail.gmx.com settings.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "GMX Mail · Verified Server Settings",
      subtitle: "Enable POP3/IMAP access in GMX webmail before connecting any desktop app",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.gmx.com : 993", note: "SSL/TLS (imap.gmx.net for .de/.net)" },
        { label: "Outgoing (SMTP)", value: "mail.gmx.com : 587", note: "STARTTLS (mail.gmx.net; 465 SSL/TLS also works)" },
        { label: "Prerequisite", value: "Settings → POP3 & IMAP", note: "Enable external mail program access first" },
      ],
    },
    tldr: "GMX turns off IMAP by default, so sign in to GMX webmail and turn on **POP3 & IMAP** under `Settings → POP3 & IMAP` first. Then connect with `imap.gmx.com` on port **993** (SSL/TLS) and `mail.gmx.com` on port **587** (STARTTLS) or **465** (SSL/TLS). For `.de` and `.net` accounts, use `imap.gmx.net` and `mail.gmx.net`.",
    sections: [
      {
        id: "enable-gmx-imap-first",
        heading: "Step 1: Enable POP3 and IMAP access in GMX webmail",
        blocks: [
          {
            type: "p",
            text: "Most GMX setup errors happen before you touch a single port: GMX blocks external IMAP and SMTP logins until you check one box in webmail.",
          },
          {
            type: "ol",
            items: [
              "Sign in to GMX in your browser (`gmx.com` for international accounts, or `gmx.net` / `gmx.de` for DACH accounts).",
              "Open **Mail**, click **Settings** in the bottom-left sidebar, and choose **POP3 & IMAP**.",
              "Check **Send and receive emails via external program** and click **Save**.",
              "If two-factor authentication is enabled on your GMX account, open **Account Security** and generate an **application-specific password** for your desktop mail app.",
            ],
          },
        ],
      },
      {
        id: "verified-gmx-settings",
        heading: "Step 2: Verified GMX Mail IMAP and SMTP settings",
        blocks: [
          {
            type: "p",
            text: "Use the hostname pair that matches your GMX region. Notice that GMX’s outgoing server starts with `mail.`, not `smtp.`:",
          },
          {
            type: "table",
            caption: "Official GMX Mail server settings for international (.com) and DACH (.de / .net / .at / .ch) accounts.",
            headers: ["GMX Region", "Incoming (IMAP · 993 SSL/TLS)", "Outgoing (SMTP · 587 STARTTLS or 465 SSL/TLS)"],
            rows: [
              ["International (`@gmx.com`, `@gmx.us`, `@gmx.co.uk`)", "`imap.gmx.com`", "`mail.gmx.com`"],
              ["DACH (`@gmx.de`, `@gmx.net`, `@gmx.at`, `@gmx.ch`)", "`imap.gmx.net`", "`mail.gmx.net`"],
              ["Username", "Full GMX email address", "Full GMX email address"],
              ["Password", "GMX password (or app password with 2FA)", "The same password"],
            ],
          },
        ],
      },
      {
        id: "connect-and-clean-gmx",
        heading: "Connecting GMX in Terno and sweeping promotional mail",
        blocks: [
          {
            type: "p",
            text: "In Terno, open **Add account → Other mail account** and enter your full GMX address and password. Set the incoming host to `imap.gmx.com` or `imap.gmx.net` on port `993`, and the outgoing host to `mail.gmx.com` or `mail.gmx.net` on port `587` or `465`.",
          },
          {
            type: "p",
            text: "GMX accounts often collect newsletters and marketing digests over time. Once your mailbox syncs, you can clear noisy senders in seconds by [archiving all emails from one sender](/blog/archive-all-emails-from-one-sender/) and letting a plain local rule archive future copies automatically.",
          },
        ],
      },
      {
        id: "common-gmx-errors",
        heading: "Troubleshooting GMX login and SMTP errors",
        blocks: [
          {
            type: "ul",
            items: [
              "**Authentication failed right away:** Return to GMX webmail → **Settings → POP3 & IMAP** and verify that external access is saved and active.",
              "**Outgoing mail fails to connect:** Replace `smtp.gmx.com` with `mail.gmx.com` (or `mail.gmx.net` for `.de`/`.net` accounts) and confirm port `587` (STARTTLS) or `465` (SSL/TLS).",
              "**2FA enabled on GMX:** Your normal web password will be rejected over IMAP when two-factor authentication is on; create and paste a GMX application-specific password instead.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Why does GMX reject my password in IMAP even though it works on the website?",
        a: "GMX disables IMAP and POP3 access by default on new and existing accounts. You must enable external mail program access under `Settings → POP3 & IMAP` in GMX webmail first.",
      },
      {
        q: "Should I use gmx.com or gmx.net server hostnames?",
        a: "Use `imap.gmx.com` and `mail.gmx.com` for `@gmx.com`, `@gmx.us`, and `@gmx.co.uk` accounts. Use `imap.gmx.net` and `mail.gmx.net` for `@gmx.de`, `@gmx.net`, `@gmx.at`, and `@gmx.ch` accounts.",
      },
      {
        q: "Is GMX’s outgoing SMTP server smtp.gmx.com or mail.gmx.com?",
        a: "It is `mail.gmx.com` (or `mail.gmx.net` for `.de`/`.net` accounts) on port `587` (STARTTLS) or port `465` (SSL/TLS).",
      },
    ],
    related: ["yahoo-mail-imap-smtp-setup", "archive-all-emails-from-one-sender", "icloud-mail-imap-smtp-setup"],
  },

  {
    slug: "custom-domain-self-hosted-imap-setup",
    title: "How to Connect a Custom Domain or Self-Hosted Mail Server (Dovecot, Postfix, Stalwart) Over IMAP",
    description: "A practical checklist for Dovecot, Postfix, and Stalwart servers: TLS ports, IMAP IDLE, UIDPLUS and MOVE support, namespaces, and full-email login setup.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Self-Hosted & Custom Domain · IMAP/SMTP Checklist",
      subtitle: "Dovecot, Postfix, Stalwart, Mailcow, and RFC-compliant custom mail servers",
      rows: [
        { label: "Incoming (IMAP)", value: "mail.yourdomain.com : 993", note: "Implicit SSL/TLS (TLS 1.2+)" },
        { label: "Outgoing (SMTP)", value: "mail.yourdomain.com : 465 / 587", note: "465 implicit TLS · 587 STARTTLS" },
        { label: "Recommended IMAP", value: "IDLE · UIDPLUS · MOVE", note: "Push arrivals + safe targeted moves" },
      ],
    },
    tldr: "Self-hosted Dovecot, Postfix, and Stalwart servers connect best on IMAP port **993** (implicit TLS) and SMTP port **465** (implicit TLS) or **587** (STARTTLS). Confirm your server advertises `IDLE`, `UIDPLUS`, `MOVE`, and `SPECIAL-USE` for push delivery and safe archives. Configure your server to accept your full email address at login, since Terno uses the account email field for both login and sending.",
    sections: [
      {
        id: "standard-ports-and-tls",
        heading: "Standard ports and TLS settings (RFC 8314)",
        blocks: [
          {
            type: "p",
            text: "Modern self-hosted stacks like Dovecot with Postfix, Stalwart Mail Server, Mailcow, Mail-in-a-Box, and Docker Mailserver all expose the same standard IMAP and submission ports. Pick implicit TLS (`993` and `465`) when available so the connection is encrypted from the first byte.",
          },
          {
            type: "table",
            caption: "Recommended client connection ports for self-hosted and custom-domain mail servers.",
            headers: ["Protocol", "Port", "Encryption", "Guidance"],
            rows: [
              ["IMAP (recommended)", "`993`", "Implicit SSL/TLS", "Standard encrypted IMAP (Dovecot `imaps`, Stalwart default)"],
              ["SMTP (recommended)", "`465`", "Implicit SSL/TLS", "RFC 8314 `submissions` (Postfix `smtps` / `submissions`)"],
              ["SMTP (alternative)", "`587`", "STARTTLS", "RFC 6409 `submission` when port `465` is blocked or disabled"],
              ["Unencrypted `143` / `25`", "Avoid", "Plain / relay", "Port `25` is server-to-server relay, not client submission"],
            ],
          },
        ],
      },
      {
        id: "imap-capabilities-checklist",
        heading: "IMAP capabilities that make desktop mail fast and safe",
        blocks: [
          {
            type: "p",
            text: "Before connecting a custom server, confirm it advertises these standard extensions (all built into Dovecot 2.3+ and Stalwart):",
          },
          {
            type: "ul",
            items: [
              "**IDLE (RFC 2177):** Pushes new arrivals over an open connection instead of polling on a timer, keeping laptop battery usage and server load low.",
              "**UIDPLUS (RFC 4315) and MOVE (RFC 6851):** Terno checks for `MOVE` and `UIDPLUS` before moving or deleting messages on IMAP. That way archiving or deleting one message never expunges unrelated `\\Deleted` messages left behind by another app.",
              "**SPECIAL-USE (RFC 6154):** Advertises `\\Sent`, `\\Drafts`, `\\Archive`, `\\Junk`, and `\\Trash` roles cleanly (configured via `special_use` in Dovecot’s `15-mailboxes.conf` or enabled automatically in Stalwart).",
              "**NAMESPACE (RFC 2342):** Tells the client whether personal folders sit at the root (`/`) or under a prefix such as `INBOX.`, avoiding duplicate nested folders.",
            ],
          },
          {
            type: "code",
            label: "Verify TLS and IMAP capabilities from your terminal",
            copyable: true,
            code: "openssl s_client -connect mail.yourdomain.com:993 -crlf -quiet",
          },
          {
            type: "p",
            text: "After the greeting line appears, type `a1 CAPABILITY` and press `Enter` to confirm `IDLE`, `UIDPLUS`, `MOVE`, and `SPECIAL-USE` are listed, then type `a2 LOGOUT`.",
          },
        ],
      },
      {
        id: "sender-email-vs-login-username",
        heading: "Setting up your login username and sender address",
        blocks: [
          {
            type: "p",
            text: "Terno’s IMAP form submits the account email field as both your IMAP/SMTP login username and your sender address, with no separate username box. Set up your mail server (such as Dovecot `auth_username_format` or Stalwart virtual users) to accept your full email address (`hello@yourdomain.com`) at login.",
          },
          {
            type: "ol",
            items: [
              "Open Terno and click **Add account → Other mail account**.",
              "Enter your full email address (`hello@yourdomain.com`). Terno uses this address for IMAP and SMTP login and as your sender address when writing and replying.",
              "Enter your server’s full hostname (for example `mail.yourdomain.com`), IMAP port `993`, SMTP port `465` or `587`, and your mailbox password, then click **Connect account**.",
            ],
          },
        ],
      },
      {
        id: "common-self-hosted-errors",
        heading: "Troubleshooting self-hosted IMAP and SMTP refusals",
        blocks: [
          {
            type: "ul",
            items: [
              "**TLS certificate error on connect:** Check that Dovecot and Postfix serve the full certificate chain (for Let’s Encrypt, use `fullchain.pem`, not `cert.pem`). Make sure the certificate matches the exact hostname you entered.",
              "**IMAP works, but sending fails (535):** Check Postfix `master.cf` to confirm SASL auth is on for port `465` or `587` and linked to Dovecot’s auth socket.",
              "**Moves or archives refused by server:** Confirm your IMAP server advertises `UIDPLUS` or `MOVE` (on Dovecot, check that `imap_capability` has not been overridden to strip them).",
              "**Duplicate messages in Sent:** Some server setups automatically copy outbound SMTP messages into `Sent` alongside the client’s append. Check your Dovecot or Stalwart submission config if every sent email appears twice.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Should I configure SMTP on port 465 or 587 for Postfix or Stalwart?",
        a: "Port `465` with implicit TLS is the modern RFC 8314 recommendation and avoids plaintext downgrade during setup. Port `587` with STARTTLS works equally well if your server or firewall only exposes submission on `587`.",
      },
      {
        q: "Why does Terno care about IMAP UIDPLUS and MOVE capabilities?",
        a: "Without `MOVE` or `UIDPLUS` (`UID EXPUNGE`), a plain IMAP `EXPUNGE` deletes every message flagged `\\Deleted` in that folder, even ones marked by another app. Checking for `MOVE` and `UIDPLUS` keeps moves and archives targeted and safe.",
      },
      {
        q: "Can I use an IMAP login username that differs from my email address?",
        a: "Terno’s IMAP form sends the account email field as both your IMAP/SMTP username and your sender address, with no separate username field. Configure your server (for example Dovecot `auth_username_format` or Stalwart virtual users) to accept your full email address at login.",
      },
    ],
    related: ["migadu-imap-smtp-setup", "fastmail-imap-smtp-setup", "what-is-local-first-email"],
  },
];
