import type { BlogPost } from "./types";

/** Batch 3: Privacy (9) and Writing & shortcuts (11) guides (plan 361). */
export const POSTS_BATCH_3: readonly BlogPost[] = [
  {
    slug: "block-email-tracking-pixels",
    title: "How to Block Email Tracking Pixels (and Stop Senders Knowing When You Opened an Email)",
    description: "How 1×1 tracking pixels report your open time, location, and device, and how blocking remote images by default stops read tracking.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Tracking Pixel Protection · Default Behavior",
      subtitle: "Stop invisible read receipts before they phone home",
      rows: [
        { label: "Remote mail images", value: "Blocked by default", note: "No automatic open pings" },
        { label: "Per-message loading", value: "One click when needed", note: "Load only messages you trust" },
        { label: "Website icons", value: "Direct from sender domain", note: "Never fetched in Spam" },
      ],
    },
    tldr: "Email tracking pixels are invisible remote images on a sender’s server. The moment your mail app loads one, it logs your IP address, device, and open time. Blocking remote images by default, and loading them only on messages you trust, stops open tracking without hiding plain text or attached files.",
    sections: [
      {
        id: "how-tracking-pixels-work",
        heading: "How a 1×1 tracking pixel reports back to a sender",
        blocks: [
          {
            type: "p",
            text: "Standard email has no silent read receipt across providers. To get around that, marketing tools, sales apps, and newsletters hide a tiny transparent image inside the message. It is often one pixel wide and points to a unique URL tied to your email address.",
          },
          {
            type: "p",
            text: "When an email app downloads remote images on open, your computer requests that URL. Even if you never click a link or reply, the sender’s server logs:",
          },
          {
            type: "ul",
            items: [
              "**Exact open time:** the second you viewed the message, plus every repeat open later.",
              "**Approximate location:** your IP address, which often shows your city, office network, or travel spot.",
              "**Device and mail app:** the user-agent header sent with the request, showing whether you read on desktop or mobile.",
              "**Proof your address is active:** confirmation for bulk senders and spammers that a real person reads mail there.",
            ],
          },
        ],
      },
      {
        id: "blocking-remote-images-by-default",
        heading: "Why blocking remote images by default is the cleanest fix",
        blocks: [
          {
            type: "p",
            text: "Some mail services use a remote image proxy to fight pixels. That hides your IP address from the sender, yet the sender still learns you opened the email. It also routes every image through the mail vendor’s own servers. Blocking remote images by default stops the request from happening at all.",
          },
          {
            type: "p",
            text: "In Terno, remote mail images stay blocked until you choose to load them. Plain text, formatting, and attached files show up right away. When a receipt, boarding pass, or newsletter needs remote graphics, click once to load images for that message. You can also turn on automatic image loading in Settings if you prefer.",
          },
          {
            type: "table",
            caption: "What a sender can observe under each remote-image setting.",
            headers: ["Setting", "Sender sees open time", "Sender sees your IP", "Best for"],
            rows: [
              ["Blocked by default (Terno default)", "No", "No", "Everyday reading, cold outreach, and newsletters"],
              ["Load for one message", "Yes, on that message", "Yes, on that message", "Trusted receipts, tickets, and design previews"],
              ["Always load remote images", "Yes, on every open", "Yes, on every open", "Users who prefer visual newsletters over open privacy"],
            ],
          },
        ],
      },
      {
        id: "other-ways-senders-track",
        heading: "What blocking images stops, and what it does not",
        blocks: [
          {
            type: "p",
            text: "Blocking remote images stops passive open tracking, including hidden CSS background images and remote fonts in HTML mail. It does not stop tracking inside links you click.",
          },
          {
            type: "ul",
            items: [
              "**Tracked links:** marketing buttons often bounce through a redirect link with a unique ID. Hover before clicking, or open the company’s site directly in your browser.",
              "**Sender logos:** some mail apps send every sender domain to a third-party logo API even when message images are off. Terno fetches a company’s website icon straight from its own domain once, caches it locally, and skips Spam. You can turn icons off in `Settings → Appearance`. See [how private sender icons work](/blog/private-sender-icons-without-third-party-trackers/).",
              "**Suspicious spam:** never click **Load images** on an unexpected message or phishing attempt. Mark it as Spam so the sender gets no signal.",
            ],
          },
          {
            type: "callout",
            title: "Attached photos still show up",
            text: "Photos attached directly to an email live inside the message file on your computer, not on a sender’s web server. Blocking remote images never hides real attachments from friends or coworkers.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does blocking remote images break important emails like invoices or flight tickets?",
        a: "No. Text, confirmation numbers, and attached PDFs appear right away. If a barcode or map is hosted online, load images for that one message with one click.",
      },
      {
        q: "If I load images once on a newsletter, does it unblock images for every email?",
        a: "No. Loading remote images on one message applies only to that message. Your default setting stays unchanged.",
      },
      {
        q: "Can a sender still tell I opened an email if remote images stay blocked?",
        a: "Not from opening alone. Without loading remote files or clicking a tracked link, your mail app sends nothing back to the sender’s server.",
      },
    ],
    related: ["private-sender-icons-without-third-party-trackers", "safely-unsubscribe-without-confirming-spam", "what-is-local-first-email"],
  },

  {
    slug: "who-can-read-your-email-audit-checklist",
    title: "Who Can Read Your Email? A Checklist for Auditing Any Email App",
    description: "Five concrete checks to run before trusting a desktop or mobile email app with your Gmail, Outlook, or IMAP accounts.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Email App Privacy Audit · Five Checks",
      subtitle: "Check where your messages, tokens, and network calls go",
      rows: [
        { label: "How mail syncs", value: "Direct to mail provider", note: "No vendor middle server" },
        { label: "Credential storage", value: "OS Keychain / keyring", note: "Encrypted inside your profile" },
        { label: "Verifiability", value: "Publicly readable source", note: "Inspectable outbound hosts" },
      ],
    },
    tldr: "Before signing into an email app, check five things: how mail syncs, where OAuth tokens live, which scopes it asks for, whether remote images stay blocked, and what optional AI sends. A five-minute check keeps you from handing a copy of your mailbox to another company.",
    sections: [
      {
        id: "app-vs-provider",
        heading: "Why your email app matters as much as your mail provider",
        blocks: [
          {
            type: "p",
            text: "People take care when picking a mail provider, then sign into an app that routes every message through its own cloud. When a mail app keeps your OAuth refresh tokens on its servers, that vendor can read and index your mailbox even while your laptop is off.",
          },
          {
            type: "p",
            text: "You do not need a security background to check a mail app. Five plain questions separate local-first apps from cloud-proxied ones.",
          },
        ],
      },
      {
        id: "five-point-checklist",
        heading: "The five-question email app audit",
        blocks: [
          {
            type: "table",
            caption: "Use these five checks on any email app before connecting your accounts.",
            headers: ["Check", "What you want to see", "Warning sign"],
            rows: [
              ["1. Sync path", "Your computer connects straight to Gmail, Outlook, iCloud, or IMAP/SMTP", "Vendor servers sync your inbox and hold your OAuth tokens"],
              ["2. Credential storage", "Passwords and tokens encrypted in your profile with macOS Keychain or Linux keyring", "Tokens synced to a vendor account or stored in plain text"],
              ["3. OAuth permissions", "Only identity and mail access (`gmail.modify`), no extra scopes", "Unnecessary requests for Google Contacts, Drive, or Calendar"],
              ["4. Images and sender icons", "Remote images blocked by default; no third-party logo broker tracking every sender", "Automatic image loading or every sender domain sent to a logo API"],
              ["5. AI and telemetry", "AI is opt-in, scoped per account, with zero-retention API terms and no hidden analytics", "Background cloud scanning on by default with vague training language"],
            ],
          },
        ],
      },
      {
        id: "how-to-verify-yourself",
        heading: "How to check what an app accesses",
        blocks: [
          {
            type: "ol",
            items: [
              "**Read the OAuth consent screen line by line:** before clicking Allow on Google or Microsoft, check if the app asks for Contacts, Calendar, or Drive when you only want email.",
              "**Check your active app permissions:** visit [myaccount.google.com/permissions](https://myaccount.google.com/permissions) (or your Microsoft permissions page) and revoke old mail apps you no longer use.",
              "**Read the outbound connections list in the privacy policy:** a trustworthy app lists every host it talks to, including updates, icons, billing, and error reports, in plain English.",
              "**Check if you can read the source code:** public code lets engineers confirm the shipped app matches the policy.",
            ],
          },
        ],
      },
      {
        id: "how-terno-answers",
        heading: "Where Terno stands on every item",
        blocks: [
          {
            type: "p",
            text: "Terno syncs your mail straight from your providers into a local SQLite database on your computer. No Terno server stores your mail, and you need no Terno account to use the app. Passwords, sign-in tokens, and AI keys stay encrypted in your user profile, with macOS Keychain or your Linux keyring holding the key. On Linux with no keyring running, Electron falls back to a weaker built-in key.",
          },
          {
            type: "shot",
            name: "storage-detail",
            caption: "Settings → Storage shows your local mailbox size on disk. Nothing is mirrored to a Terno mail server.",
          },
          {
            type: "p",
            text: "Terno does not request Google Contacts scopes, blocks remote images by default, and has no analytics or tracking. Its code is public on [GitHub](https://github.com/luisiacc/terno). Every outbound connection, including optional Terno Pro AI through our zero-retention relay, is listed in our [Privacy policy](/privacy/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "If I use a local-first email app, can my mail provider still read my emails?",
        a: "Yes. Standard email still passes through your own mail provider (Gmail, Outlook, iCloud, or your IMAP host). A local-first app makes sure no extra vendor server sits in the middle holding a second copy.",
      },
      {
        q: "Does Terno send error reports automatically?",
        a: "No. When something goes wrong, Terno asks before sending a report and shows what is inside first. Reports never include your mail, addresses, names, or subjects, and you can set error reports to Never in Settings.",
      },
      {
        q: "How do I delete all local mail if I stop using Terno?",
        a: "Remove an account in `Settings → Accounts` to wipe its local mail and tokens and withdraw Google access. You can also quit Terno and delete its profile folder and Keychain or keyring entry.",
      },
    ],
    related: ["what-is-local-first-email", "why-email-apps-ask-for-google-contacts", "source-available-vs-open-source-privacy"],
  },

  {
    slug: "why-email-apps-ask-for-google-contacts",
    title: "Why Some Email Apps Ask for Your Google Contacts (and Why You Shouldn't Have to Give Them Up)",
    description: "What Google Contacts OAuth scopes expose, why an email app does not need your phone book for autocomplete, and how local address lookup works.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Minimal Google OAuth Permissions",
      subtitle: "Email autocomplete without handing over your address book",
      rows: [
        { label: "Account identity", value: "Name & email address", note: "Identifies the mailbox in Terno" },
        { label: "Mail access", value: "gmail.modify", note: "Read, send, label, and delete mail" },
        { label: "Google Contacts / People API", value: "Not requested", note: "Autocomplete runs locally from synced mail" },
      ],
    },
    tldr: "Many email apps request Google Contacts or People API access to fill recipient autocomplete and avatars. That exposes phone numbers, home addresses, birthdays, and private notes that email never needs. Terno requests no Google Contacts scopes at all, and autocomplete runs locally from addresses already in your synced mail.",
    sections: [
      {
        id: "what-contacts-scope-exposes",
        heading: "What a Google Contacts permission exposes",
        blocks: [
          {
            type: "p",
            text: "Your Google Contacts list holds far more sensitive data than your inbox. Over the years, phones sync family members, doctors, home addresses, mobile numbers, birthdays, and private notes into that one directory.",
          },
          {
            type: "p",
            text: "When a third-party email app requests the Google Contacts or People API scope at sign-in, it gets access to that whole address book. That includes people you have never emailed. If the app uses a cloud backend, your whole phone book can end up copied beside your messages.",
          },
        ],
      },
      {
        id: "why-apps-ask-anyway",
        heading: "Why many apps still request it",
        blocks: [
          {
            type: "ul",
            items: [
              "**Shortcut autocomplete:** querying Google’s Contacts API is faster to build than indexing recipients from local mail headers.",
              "**Contact photos:** pulling avatars from Google avoids building a local photo loader.",
              "**Old OAuth templates:** older setups bundled profile, mail, and contacts scopes together and never trimmed them down.",
            ],
          },
        ],
      },
      {
        id: "local-autocomplete",
        heading: "How autocomplete works locally without Google Contacts",
        blocks: [
          {
            type: "p",
            text: "Almost everyone you email is already in your Sent folder or Inbox. As Terno syncs your Gmail, Outlook, iCloud, or IMAP mail to SQLite on your computer, it builds a local recipient index inside your profile database.",
          },
          {
            type: "p",
            text: "Type two letters in the **To** or **Cc** field to match people you write to. Results rank locally with no network call and without asking Google for your phone book. One unified list covers your Gmail, Outlook, iCloud, and IMAP accounts together.",
          },
          {
            type: "callout",
            title: "Optional Photos from Contacts on macOS",
            text: "On a Mac, you can show people’s photos beside their messages by turning on **Photos from Contacts** in `Settings → Appearance`. macOS asks for your permission first. Terno reads email addresses and photos from the local Contacts app into memory only while running, never writes them to disk, and never sends them anywhere.",
          },
        ],
      },
      {
        id: "audit-your-google-scopes",
        heading: "How to check what scopes your current mail apps hold",
        blocks: [
          {
            type: "ol",
            items: [
              "Open [myaccount.google.com/permissions](https://myaccount.google.com/permissions) while signed into your Google account.",
              "Click each email app listed under third-party apps and services.",
              "Check the permissions list. If an app has **See, edit, download, and permanently delete your contacts** (or read-only Contacts access) and does not need it, revoke access.",
              "When connecting Google in Terno, you see only your name, email address, profile picture scope for account identification (Terno uses your name and address, not the picture), and `gmail.modify` for your mail.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "If Terno does not access Google Contacts, how do I email someone I have never written to before?",
        a: "Type or paste their full email address once. After you send that message, Terno saves the address locally in your profile for instant autocomplete next time.",
      },
      {
        q: "Does turning on Photos from Contacts on Mac upload my Contacts to any server?",
        a: "No. Terno reads addresses and photos from macOS Contacts into memory only while running. It never writes them to disk and never sends them over the network.",
      },
      {
        q: "What happens if I remove my Gmail account from Terno later?",
        a: "Removing the account in `Settings → Accounts` deletes its mail and sign-in tokens from your computer and withdraws Terno’s OAuth access at Google.",
      },
    ],
    related: ["who-can-read-your-email-audit-checklist", "what-is-local-first-email", "multiple-gmail-accounts-mac-linux"],
  },

  {
    slug: "private-sender-icons-without-third-party-trackers",
    title: "How Email Company Logos Work Without Leaking Every Sender You Receive Mail From",
    description: "Many email apps send every sender domain to a third-party logo API. Direct domain fetches and local caching show company icons privately.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Private Sender Icons · Direct Fetch",
      subtitle: "Visual scanning without feeding a third-party logo broker",
      rows: [
        { label: "Request path", value: "Directly to sender’s domain", note: "No third-party logo API" },
        { label: "Network budget", value: "One request per domain", note: "Cached locally on disk" },
        { label: "Spam & opt-out", value: "Never fetched in Spam", note: "Switch off in Settings → Appearance" },
      ],
    },
    tldr: "Many mail apps show company logos by sending every sender domain in your inbox to a central logo API. That exposes your banks, clinics, and subscriptions to a third party. Fetching a company’s website icon straight from its own domain once, caching it locally, and skipping Spam gives you clean visual scanning with no middleman.",
    sections: [
      {
        id: "the-logo-api-leak",
        heading: "The quiet leak behind third-party logo APIs",
        blocks: [
          {
            type: "p",
            text: "Small company icons beside rows make a busy inbox faster to scan. Your eye spots a bank, airline, or GitHub alert in a split second. The privacy issue is how many apps fetch those icons.",
          },
          {
            type: "p",
            text: "Instead of talking to the company’s own site, many apps call a central brand-logo service for every domain that emails you. In a single week, that broker sees requests for your payroll tool, medical clinic, brokerage, job applications, and billing apps, all tied to your IP address and timing.",
          },
        ],
      },
      {
        id: "how-direct-fetch-works",
        heading: "How direct domain icon fetching avoids the broker",
        blocks: [
          {
            type: "p",
            text: "When Terno needs a logo for a company like `stripe.com`, it asks that company’s own website straight for its favicon or site icon. No third-party logo database is ever contacted.",
          },
          {
            type: "ul",
            items: [
              "**One request per domain:** once fetched, the icon stays cached locally on your computer. The next hundred emails from that company make zero network requests.",
              "**Minimal exposure:** the company’s public web server sees only a plain icon request from your IP address. It never sees your email address, your name, or which message arrived.",
              "**Skipped for personal domains and Spam:** generic webmail domains are not queried for company logos, and messages in Spam never trigger icon fetches.",
            ],
          },
          {
            type: "table",
            caption: "Comparing centralized logo APIs against direct locally cached domain icons.",
            headers: ["Behavior", "Third-party logo API", "Direct cached fetch (Terno)"],
            rows: [
              ["Who sees all your sender domains", "One external logo broker sees every company emailing you", "No single party sees your list of senders"],
              ["Repeat emails from same company", "Often re-queried across sessions or devices", "Served from local cache on your computer"],
              ["Messages in Spam", "Often queried automatically if not filtered carefully", "Never fetched for Spam"],
              ["User control", "Often hard-wired", "Toggle off anytime in `Settings → Appearance`"],
            ],
          },
        ],
      },
      {
        id: "when-to-turn-icons-off",
        heading: "When to turn website icons off completely",
        blocks: [
          {
            type: "p",
            text: "Direct domain fetching is a strong default for most people. A company you already hear from sees only a generic website icon request. Still, some work calls for zero non-mail network requests, such as journalists handling sensitive tips or legal teams checking unknown domains.",
          },
          {
            type: "p",
            text: "Open `Settings → Appearance` and turn off **Website icons**. Terno switches right away to crisp initial monograms generated locally, with zero requests to sender domains. Pair that with blocked remote images for a quiet reading pane.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does fetching a website icon tell the sender I opened a specific email?",
        a: "No. Unlike a tracking pixel, a favicon request asks the company’s public site for a generic icon file with no message ID or email address. It runs at most once per domain before caching locally.",
      },
      {
        q: "Why do individual people show initials instead of a logo?",
        a: "Website icons apply to company domains, not personal addresses on Gmail, Outlook, or iCloud. On macOS, you can turn on **Photos from Contacts** in `Settings → Appearance` to show local contact photos kept only in memory.",
      },
      {
        q: "Are website icons fetched for emails in my Spam folder?",
        a: "No. Terno never fetches website icons for messages in Spam.",
      },
    ],
    related: ["block-email-tracking-pixels", "who-can-read-your-email-audit-checklist", "keep-email-private-shared-work-laptop"],
  },

  {
    slug: "check-raw-email-headers-spot-phishing",
    title: "How to Check Raw Email Headers (Show Original) to Spot Phishing and Spoofing",
    description: "A plain-English guide to reading SPF, DKIM, DMARC, Return-Path, and Reply-To in raw email source so you can check suspicious messages in 30 seconds.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "30-Second Header Verification",
      subtitle: "Five fields inside Show Original that expose spoofed mail",
      rows: [
        { label: "Authentication-Results", value: "SPF, DKIM, DMARC", note: "Look for pass on all three" },
        { label: "Return-Path", value: "Actual envelope sender", note: "Reveals bounce address domain" },
        { label: "Reply-To", value: "Where replies really go", note: "Common impersonation trap" },
      ],
    },
    tldr: "Display names and even the visible `From:` line can be forged. The fastest way to check a suspicious email is to open its raw headers (Show Original) and read `Authentication-Results`, `Return-Path`, and `Reply-To`. If `SPF`, `DKIM`, and `DMARC` fail for the real company domain, or replies go to a lookalike address, treat it as phishing.",
    sections: [
      {
        id: "why-display-names-lie",
        heading: "Why you cannot trust the sender name alone",
        blocks: [
          {
            type: "p",
            text: "Anyone can open a throwaway mailbox and set its display name to your bank, your CEO, or a payroll vendor. Basic email rules also let a sender type almost anything into the visible `From:` header unless your mail server checks cryptographic signatures.",
          },
          {
            type: "p",
            text: "Every email still carries its full delivery trail inside its raw headers. Reading those headers never loads remote images or triggers tracking pixels. That makes **Show Original** (or **View source**) the safest way to inspect a doubtful message.",
          },
        ],
      },
      {
        id: "five-headers-to-check",
        heading: "The five header lines that matter most",
        blocks: [
          {
            type: "table",
            caption: "What to check first when inspecting raw email source.",
            headers: ["Header field", "What it proves", "Red flag to watch for"],
            rows: [
              ["`SPF`", "Whether the sending server IP is authorized by the domain’s DNS record", "`fail` or `softfail`, or a passing SPF for an unrelated throwaway domain"],
              ["`DKIM`", "Cryptographic signature proving the message was signed by the domain and not altered in transit", "`fail`, missing signature on a major bank/service, or `d=` domain mismatch"],
              ["`DMARC`", "Whether SPF or DKIM aligns with the visible `From:` domain", "`fail`: the visible `From:` address does not match who sent it"],
              ["`Return-Path`", "The true envelope address where bounces return", "A random consumer domain when the email claims to be your bank or HR"],
              ["`Reply-To`", "Where your answer goes if you click Reply", "Differs from `From:` (for example, an executive name replying to a free webmail address)"],
            ],
          },
        ],
      },
      {
        id: "reading-a-real-example",
        heading: "Spotting a spoofed invoice in a sample header",
        blocks: [
          {
            type: "p",
            text: "Look at the four lines below from a typical billing-impersonation attempt:",
          },
          {
            type: "code",
            label: "Suspicious raw header excerpt",
            code: "From: \"Acme Billing\" <billing@acme-invoices-portal.example>\nReply-To: urgent.wire.desk@free-mail.example\nReturn-Path: <bounce-8841@promo-host.example>\nAuthentication-Results: mx.provider.example; spf=pass (domain of promo-host.example) dkim=none dmarc=fail",
          },
          {
            type: "p",
            text: "Three clues stand out right away. The `From:` domain is a lookalike (`acme-invoices-portal.example` instead of `acme.example`). `Reply-To:` diverts answers to an unrelated free webmail inbox, and `dmarc=fail` shows the sending server does not align with the visible domain.",
          },
        ],
      },
      {
        id: "what-to-do-next",
        heading: "What to do once a header looks wrong",
        blocks: [
          {
            type: "ol",
            items: [
              "**Leave remote images blocked** and never click any link or attachment inside the message.",
              "**Do not click Unsubscribe** on a spoofed email. That only confirms your address is active. See [how to safely handle spam](/blog/safely-unsubscribe-without-confirming-spam/).",
              "**Mark the message as Spam** so your mail provider learns from the sender IP and signature.",
              "**Check on another channel:** if the email claims to be from your bank, vendor, or coworker, open your own bookmark or message them directly instead of replying.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does a passing SPF, DKIM, and DMARC check guarantee an email is legitimate?",
        a: "No. Attackers can register a lookalike domain (such as `acrne.example` instead of `acme.example`) and set up valid SPF, DKIM, and DMARC for their own fake domain. Always check the exact domain spelling beside the pass results.",
      },
      {
        q: "Why does a real newsletter sometimes show a different Return-Path domain?",
        a: "Real companies often send bulk mail through providers like Postmark or SendGrid, which use a separate bounce subdomain. In real mail, `DMARC` still passes through aligned `DKIM` signing on the company’s domain.",
      },
      {
        q: "Is it safe to open Show Original on a phishing email?",
        a: "Yes. Raw message source displays plain text already downloaded with the email. It runs no scripts and loads no remote images.",
      },
    ],
    related: ["safely-unsubscribe-without-confirming-spam", "block-email-tracking-pixels", "who-can-read-your-email-audit-checklist"],
  },

  {
    slug: "what-happens-to-your-mail-with-ai-on",
    title: "What Happens to Your Mail When You Turn On AI Features?",
    description: "A plain-English map of what stays on your computer, what each AI feature sends, how Terno Pro’s zero-retention relay works, and how to exclude accounts.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-account",
      caption: "Settings → Accounts lets you switch off AI for any sensitive mailbox while keeping it on for work.",
    },
    tldr: "With AI off, nothing in your mailbox ever goes to an AI provider. When you turn on Terno Pro or add your own key, each AI feature sends only the short text it needs, never attachments, images, Spam, or Trash. Terno Pro routes requests through a zero-retention relay to Anthropic, OpenAI, or TypeSafe AI, and Anthropic and OpenAI do not train on API data.",
    sections: [
      {
        id: "nothing-runs-until-enabled",
        heading: "What stays local, and when AI starts",
        blocks: [
          {
            type: "p",
            text: "In the free Terno email app, AI stays off until you set up a provider in `Settings → AI` or turn on Terno Pro. Your messages, search index, drafts, and rules stay on your computer.",
          },
          {
            type: "p",
            text: "Once AI is on, Terno keeps clear limits across every AI tool. Automatic background checks never read **Spam** or **Trash**. **Attachments and images are never sent**, only attachment file names when a tool needs context, such as follow-ups or drafting.",
          },
        ],
      },
      {
        id: "what-each-feature-sends",
        heading: "Exactly what each AI feature sends",
        blocks: [
          {
            type: "table",
            caption: "Narrow per-feature payloads documented in Terno’s privacy policy.",
            headers: ["Feature", "When it runs", "What is sent"],
            rows: [
              ["Summaries", "Automatic for new Inbox mail, or on demand", "Subject, your name/address, sender/recipient names and dates, newest message text, and short extracts of earlier messages"],
              ["What matters", "Automatic for new mail (+ one-time 14-day look, up to 300 messages)", "Message text without quoted replies, subject, time, sender/recipient names, and open items in that thread"],
              ["Follow-ups & promises", "Automatic on sent mail (+ one-time 30-day look, up to 300 sent)", "Your text without quotes or signature, subject, time, recipient names, attachment file names, message answered, and open items"],
              ["Ask your mail", "Only when you ask a question", "Your question, recent questions, date/time zone, account names/addresses, category names, and passages from up to 30 matching messages"],
              ["Writing with AI", "Only when you ask for a draft", "Your instruction, draft so far, recipients, subject, signature, style notes, attachment file names, and the thread you are answering"],
              ["Newsletter digest", "Off by default; once daily if enabled", "Sender name, subject, and opening text of up to 40 unread newsletters from the last 3 days"],
              ["Category sorting", "Off by default; automatic if enabled", "For unsorted mail only: sender name/address, subject, first 600 characters, category names, and a few category examples"],
            ],
          },
        ],
      },
      {
        id: "three-ai-paths",
        heading: "Where the data goes: Terno Pro vs. own key vs. local models",
        blocks: [
          {
            type: "ul",
            items: [
              "**Terno Pro (`cloud.terno.app` zero-retention relay):** requests pass through Terno’s relay to Anthropic (drafts, tone notes, Ask your mail, typed actions, filters), OpenAI (summaries, What matters, follow-ups, digest), or TypeSafe AI (category sorting). Terno’s server never stores message content or writes it to logs, recording only anonymous timing and token totals for billing limits. Under their API terms, Anthropic and OpenAI do not train models on API data.",
              "**Your own API key:** in `Settings → AI`, requests go straight from your computer to Anthropic, OpenAI, or an OpenAI-compatible provider under your own terms. Nothing passes through Terno’s server. If you have Terno Pro enabled, Terno AI takes precedence unless you turn it off.",
              "**Local model (Ollama or LM Studio):** everything stays on your own machine and no mail crosses the internet for AI, unless you separately enable TypeSafe AI category sorting. Quality depends on the local model you pick.",
            ],
          },
        ],
      },
      {
        id: "exclude-accounts-and-features",
        heading: "Keep sensitive accounts completely out of AI",
        blocks: [
          {
            type: "p",
            text: "You do not have to make one choice for every account you own. Open `Settings → Accounts`, pick a personal, medical, or legal account, and switch off **Use AI with this account**. That account’s message content never goes to any AI provider.",
          },
          {
            type: "p",
            text: "You can also switch off individual automatic tools, such as Summaries, What matters, or Follow-ups, in `Settings → AI`. That leaves AI active only when you open Ask your mail or request a draft. Full details live in our [Privacy policy](/privacy/#ai).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Are PDF attachments or images inside emails sent to AI?",
        a: "No. Attachments and images are never sent to any AI provider. Only attachment file names are included when a tool needs to know a file was mentioned.",
      },
      {
        q: "Does Terno Pro log or save my emails on its relay server?",
        a: "No. Terno’s relay passes the request to the AI provider and drops the payload right away. Logs record only a random request ID, feature type, status, latency, and token totals, never email text or subjects.",
      },
      {
        q: "Can I use Terno without turning on AI at all?",
        a: "Yes. The full desktop email app (unified inbox, local search, rules, snippets, keyboard shortcuts, and local MCP) is free and works with AI completely off.",
      },
    ],
    related: ["ai-per-account-email-settings", "ai-email-costs-subscription-api-local", "what-is-local-first-email"],
  },

  {
    slug: "source-available-vs-open-source-privacy",
    title: "Source-Available vs. Closed Source: How to Verify an Email App's Privacy Claims",
    description: "Why public source code matters for email privacy, how the Business Source License 1.1 works, and what you can audit in a mail app’s repository.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Verifiable Code · Business Source License 1.1",
      subtitle: "Publicly readable source with a clear path to GNU AGPL-3.0",
      rows: [
        { label: "Repository", value: "Public on GitHub", note: "Read, audit, and build locally" },
        { label: "Everyday license", value: "Business Source License 1.1", note: "Free for personal and work email" },
        { label: "After three years", value: "GNU AGPL-3.0", note: "Each release converts automatically" },
      ],
    },
    tldr: "With a closed-source email app, you have to take privacy promises on faith. Terno is source-available under the Business Source License 1.1, free for personal or work email at an organization of any size, and converts to GNU AGPL-3.0 three years after each release. Anyone can inspect its network calls, OAuth scopes, and storage code on GitHub.",
    sections: [
      {
        id: "why-policies-arent-enough",
        heading: "Why a privacy policy alone is hard to trust",
        blocks: [
          {
            type: "p",
            text: "Almost every email app promises to respect your privacy. With closed-source software, checking that claim means reverse-engineering binaries or watching encrypted network traffic. Even then, you cannot see what happens to your mail once it leaves your computer.",
          },
          {
            type: "p",
            text: "Public source code changes that. Security engineers, IT teams, and curious users can check every outbound URL, OAuth permission, and storage file right in the repository.",
          },
        ],
      },
      {
        id: "how-bsl-works",
        heading: "What source-available under Business Source License 1.1 means",
        blocks: [
          {
            type: "p",
            text: "We are direct about Terno’s license. Terno is **source-available** under the **Business Source License 1.1** (BSL 1.1). In plain English, that gives you three clear terms:",
          },
          {
            type: "ul",
            items: [
              "**Free for personal and work email:** individuals and companies of any size can run the desktop email app for daily mail with no license fee, Terno account, or card.",
              "**Publicly readable and auditable:** the full source tree lives on [GitHub](https://github.com/luisiacc/terno). Anyone can inspect how sync, encryption, remote images, MCP, and AI payloads work.",
              "**Converts to GNU AGPL-3.0 after three years:** each release converts to **GNU AGPL-3.0** three years after publication, supporting sustainable work while guaranteeing long-term public access.",
            ],
          },
        ],
      },
      {
        id: "source-available-vs-closed",
        heading: "What you can verify in source-available vs. closed-source mail apps",
        blocks: [
          {
            type: "table",
            caption: "Concrete privacy claims and how easily you can verify them.",
            headers: ["Privacy claim", "Closed-source app", "Source-available app (Terno)"],
            rows: [
              ["Direct mail sync (no vendor mail server)", "Must trust policy or inspect packets", "Inspect IMAP, Gmail, and Microsoft sync modules directly"],
              ["Minimal Google OAuth scopes", "Visible only at consent screen", "Inspect the exact scope strings in code before installing"],
              ["No hidden analytics or trackers", "Hard to prove across updates", "Search the repo for outbound hosts and telemetry calls"],
              ["Narrow AI payloads", "Opaque prompt assembly", "Read the exact prompt builders and confirm attachments are excluded"],
              ["Local credential encryption", "Black box", "Verify Keychain / Linux keyring integration in desktop main code"],
            ],
          },
        ],
      },
      {
        id: "four-things-to-audit",
        heading: "Four places to look first when auditing a mail repository",
        blocks: [
          {
            type: "ol",
            items: [
              "**OAuth configuration:** confirm the exact Gmail and Microsoft scopes match what the [Privacy policy](/privacy/#google) states.",
              "**Network allowlists and webview security:** check that HTML email frames cannot reach external URLs when remote images are blocked.",
              "**Storage and encryption:** check how SQLite files are stored locally and how passwords, tokens, and API keys are encrypted via the OS Keychain or keyring.",
              "**AI and MCP boundaries:** confirm that automatic AI skips Spam and Trash, respects per-account opt-outs, and keeps the local MCP connector read-only by default.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can my company use Terno for work email under the Business Source License 1.1?",
        a: "Yes. Terno is free for personal or work email at an organization of any size. The BSL 1.1 restriction applies to redistributing Terno as a competing commercial mail product, not to reading and sending email.",
      },
      {
        q: "What happens three years after a Terno release?",
        a: "Three years after each release date, that release’s code converts automatically to GNU AGPL-3.0.",
      },
      {
        q: "Does publicly readable code automatically guarantee privacy?",
        a: "No. Readable code makes privacy checkable, not automatic. You still want a local-first setup, minimal OAuth scopes, blocked remote images, and clear AI limits.",
      },
    ],
    related: ["who-can-read-your-email-audit-checklist", "what-is-local-first-email", "what-happens-to-your-mail-with-ai-on"],
  },

  {
    slug: "keep-email-private-shared-work-laptop",
    title: "How to Keep Your Email Private on a Shared or Work Laptop",
    description: "Practical steps to protect local email on a shared family computer or employer-managed Mac or Linux laptop, from OS accounts to clean removal.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Shared-Device Email Hygiene",
      subtitle: "Layered protection from the OS account down to local mailbox cleanup",
      rows: [
        { label: "First boundary", value: "Separate OS user + disk encryption", note: "FileVault on Mac, LUKS on Linux" },
        { label: "Credential encryption", value: "Keychain / system keyring", note: "Encrypted inside your user profile" },
        { label: "Clean exit", value: "Remove account or profile folder", note: "Wipes local mail and revokes tokens" },
      ],
    },
    tldr: "On a shared or work laptop, start with a separate OS user account and full-disk encryption, because any program under your login can read local profile files. Inside Terno, hide personal accounts from unified views, keep remote images blocked, turn off AI on sensitive mailboxes, and remove your account cleanly before returning the machine.",
    sections: [
      {
        id: "os-boundary-first",
        heading: "Start with the operating-system boundary",
        blocks: [
          {
            type: "p",
            text: "No app lock screen replaces real OS separation. If two people share one macOS or Linux login, both can read anything stored in that user folder.",
          },
          {
            type: "ul",
            items: [
              "**Use separate OS user accounts** on family or shared machines, each with its own password.",
              "**Turn on full-disk encryption** (FileVault on macOS, LUKS on Linux) and set a short screen-lock timeout.",
              "**Keep personal email off employer-managed laptops** whenever company policy allows IT admins to inspect local files or backups.",
            ],
          },
        ],
      },
      {
        id: "how-local-storage-protects-credentials",
        heading: "How Terno stores your mail and tokens on disk",
        blocks: [
          {
            type: "p",
            text: "Terno keeps your synced messages, drafts, and search index in a local SQLite database inside your user folder (`~/Library/Application Support/Terno` on Mac, `~/.config/Terno` on Linux). Passwords, sign-in tokens, and AI keys are stored encrypted in your profile. Your OS holds the encryption key in macOS Keychain or your Linux keyring (such as GNOME Keyring or KWallet).",
          },
          {
            type: "callout",
            title: "Linux keyring note",
            text: "On a Linux desktop with no keyring service running, Electron falls back to a weaker built-in encryption key instead of an OS-managed keyring. Make sure GNOME Keyring or KWallet is active on shared Linux machines.",
          },
        ],
      },
      {
        id: "settings-for-shared-screens",
        heading: "Settings to tighten when others may see your screen",
        blocks: [
          {
            type: "table",
            caption: "Quick adjustments for screen-sharing, open offices, and multi-account laptops.",
            headers: ["Setting", "Where to find it", "Why it helps"],
            rows: [
              ["Hide secondary or personal accounts from All Inboxes", "`Settings → Accounts`", "Keeps personal mail out of view while presenting or screen-sharing at work"],
              ["Keep remote images blocked", "Default in Terno", "Stops marketing graphics and tracking pixels from loading during demos"],
              ["Turn off Website icons", "`Settings → Appearance`", "Stops even direct sender favicon fetches on locked-down networks"],
              ["Disable AI on sensitive accounts", "`Settings → Accounts` (`Use AI with this account`)", "Keeps HR, legal, or personal mailboxes strictly local"],
              ["Turn off local MCP agents if unused", "`Settings → Agents`", "Stops the local agent connector completely while switched off"],
            ],
          },
        ],
      },
      {
        id: "clean-removal-before-returning",
        heading: "How to wipe your mail cleanly before returning a laptop",
        blocks: [
          {
            type: "ol",
            items: [
              "Open `Settings → Accounts` and remove each account. Terno deletes its local mail, sign-in tokens, and cached pictures from your profile and withdraws Google OAuth access.",
              "To erase everything at once, quit Terno and delete its profile folder: `~/Library/Application Support/Terno` on macOS, or `~/.config/Terno` (or `$XDG_CONFIG_HOME/Terno`) on Linux.",
              "Delete the **Terno Safe Storage** item in macOS Keychain Access, or Terno’s entry in your Linux keyring.",
              "Check revoked tokens on your mail provider’s security page (such as [myaccount.google.com/permissions](https://myaccount.google.com/permissions)) from your own device.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does removing an account in Terno delete my emails from Gmail, Outlook, or IMAP?",
        a: "No. Removing an account wipes only the local copy and tokens on that computer. Your mail stays untouched on your mail provider’s server.",
      },
      {
        q: "Can I keep a personal account synced on my work laptop without it appearing in my work inbox?",
        a: "Yes. You can exclude any account from All Inboxes so it stays hidden until you open it. Keep in mind that IT admins may still have access to files on company-owned devices.",
      },
      {
        q: "Does quitting Terno stop local AI tools from reading my mail over MCP?",
        a: "Yes. Connected MCP tools can talk to Terno only while the app is open. Turning off **Allow agents** in `Settings → Agents` disables the local connector completely.",
      },
    ],
    related: ["who-can-read-your-email-audit-checklist", "hide-secondary-account-from-all-inbox", "what-is-local-first-email"],
  },

  {
    slug: "safely-unsubscribe-without-confirming-spam",
    title: "How to Safely Unsubscribe From Spam Without Confirming Your Email Address",
    description: "Know when clicking Unsubscribe stops future mail cleanly, when it tips off spammers that your address is live, and how RFC 8058 one-click headers work.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Unsubscribe vs. Mark as Spam",
      subtitle: "Stop real newsletters cleanly without feeding spam lists",
      rows: [
        { label: "Recognizable sender", value: "Click Unsubscribe or Archive + rule", note: "Legitimate lists honor opt-outs" },
        { label: "Unknown / sketchy spam", value: "Mark as Spam directly", note: "Never load images or click links" },
        { label: "One-click header", value: "RFC 8058 List-Unsubscribe", note: "Contacted only when you click" },
      ],
    },
    tldr: "Clicking Unsubscribe works on real companies and newsletters that honor opt-out rules. Clicking links inside spam confirms your email address is active and often brings more junk. Unsubscribe from real brands you recognize, and mark unknown or spoofed senders as Spam without loading images or clicking anything.",
    sections: [
      {
        id: "why-spam-unsubscribe-backfires",
        heading: "Why fake Unsubscribe links make spam worse",
        blocks: [
          {
            type: "p",
            text: "Bulk spammers blast millions of messages to scraped or guessed address lists. Most addresses bounce or sit unused, so confirmed active addresses sell for far more.",
          },
          {
            type: "p",
            text: "A fake **Unsubscribe** link at the bottom of a shady email almost always carries a unique tracking ID tied to your address. Clicking it proves a human opened the message, read to the bottom, and clicked a link. That turns your inbox into a bigger target.",
          },
        ],
      },
      {
        id: "legitimate-vs-spam-table",
        heading: "How to tell a real mailing list from spam in five seconds",
        blocks: [
          {
            type: "table",
            caption: "Quick cues to decide between Unsubscribe and Mark as Spam.",
            headers: ["Signal", "Legitimate mailing list", "Suspicious spam"],
            rows: [
              ["Sender identity", "A brand, publication, or store you recognize", "Random domain, misspellings, or unrelated company name"],
              ["Domain alignment", "Sender domain matches the company’s real website", "Consumer webmail or newly registered lookalike domain"],
              ["Authentication headers", "`SPF`, `DKIM`, and `DMARC` pass for the brand’s domain", "Missing or failing `DMARC` in Show Original"],
              ["Unsubscribe behavior", "Standard `List-Unsubscribe` header or clean opt-out page", "Asks you to sign in, enter passwords, or redirects through shady domains"],
              ["Best action", "Click **Unsubscribe** (or archive and add a rule)", "Click **Mark as Spam**. Never load images or click links"],
            ],
          },
        ],
      },
      {
        id: "safe-cleanup-routine",
        heading: "The three-path cleanup rule",
        blocks: [
          {
            type: "ol",
            items: [
              "**Real newsletter you no longer read:** click the **Unsubscribe** button in the message header. In Terno, clicking Unsubscribe contacts the address in the sender’s `List-Unsubscribe` header, and only when you click it.",
              "**Store you still buy from sometimes:** skip unsubscribing if you still want order receipts. Archive one promo and sweep the rest with a plain rule. See [how to archive all emails from one sender](/blog/archive-all-emails-from-one-sender/).",
              "**Unknown, unsolicited, or spoofed email:** keep remote images blocked, click no links, and mark it as **Spam**. Your mail provider’s spam filter uses that signal to block future waves before they hit your Inbox.",
            ],
          },
          {
            type: "callout",
            title: "Why you should skip third-party inbox cleaner services",
            text: "Many free “unsubscribe cleaner” apps ask for full read-and-write access to your mailbox, scan every receipt and statement, and sell shopping data. Unsubscribing directly inside a local desktop app keeps your mail between you and your mail provider.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can a connected AI agent trigger Unsubscribe for me in Terno?",
        a: "No. Even at the highest MCP permission level, Terno blocks agents from triggering Unsubscribe links so untrusted emails can never trick an agent into calling a remote URL.",
      },
      {
        q: "What if a legitimate company keeps emailing me after I unsubscribe?",
        a: "Give it a few days in case a campaign was already queued. If it keeps coming, mark the next message as Spam or add a rule to archive future mail from that sender.",
      },
      {
        q: "Does marking an email as Spam notify the sender?",
        a: "No. Marking a message as Spam moves it to your mail provider’s Spam folder and trains their filter without contacting the sender.",
      },
    ],
    related: ["unsubscribe-from-emails-fast", "check-raw-email-headers-spot-phishing", "block-email-tracking-pixels"],
  },

  {
    slug: "essential-email-keyboard-shortcuts",
    title: "Essential Email Keyboard Shortcuts to Clear Your Inbox Without Touching the Mouse",
    description: "Learn the eight core single-key shortcuts and chords that handle almost every inbox session, plus a three-minute daily triage routine.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "shortcuts",
      caption: "Press ? anywhere in Terno to view every shortcut without leaving your inbox.",
    },
    tldr: "You do not need to memorize forty shortcuts to clear your inbox fast. Learn eight core keys instead: `J`/`K` to move, `E` to archive, `L` to categorize, `R`/`A` to reply, `/` to search, `Z` to undo, and `⌘K` for everything else.",
    sections: [
      {
        id: "eight-core-shortcuts",
        heading: "Start with these eight everyday shortcuts",
        blocks: [
          {
            type: "p",
            text: "Most people give up on shortcuts because they try to memorize an entire cheat sheet on day one. Start instead with the eight keys you hit dozens of times every morning:",
          },
          {
            type: "keys",
            items: [
              { keys: ["J", "K"], join: "or", label: "Move down or up through conversations" },
              { keys: ["E"], label: "Archive the selected conversation" },
              { keys: ["L"], label: "Move to a category" },
              { keys: ["R", "A"], join: "or", label: "Reply or Reply All inline" },
              { keys: ["/"], label: "Jump straight to instant local search" },
              { keys: ["Z"], label: "Undo the last archive, move, or delete" },
              { keys: ["⌘", "K"], join: "chord", label: "Open the command palette for any action" },
              { keys: ["?"], label: "Open the keyboard shortcuts sheet" },
            ],
          },
        ],
      },
      {
        id: "three-minute-triage-rhythm",
        heading: "A three-minute keyboard triage routine",
        blocks: [
          {
            type: "p",
            text: "Once your right hand rests near `J` and `K` and your left rests near `E` and `R`, clearing thirty overnight emails takes only a couple of minutes:",
          },
          {
            type: "ol",
            items: [
              "**Scan top to bottom with `J` and `K`:** keep your eyes on the message list and reading pane without chasing tiny toolbar icons.",
              "**Clear finished items with `E`:** receipts, shipping alerts, and FYI updates leave Inbox while staying searchable on disk.",
              "**File reference mail with `L`:** type two letters of a category name and press `Enter`.",
              "**Answer short messages on the spot with `R`:** Terno opens an inline composer below the message so the thread stays visible. Press `⌘;` if a [reusable snippet](/blog/email-snippets-and-templates-guide/) fits, then `⌘Enter` to send.",
              "**Undo mistakes right away with `Z`:** if you archive a thread a beat too fast, one tap of `Z` puts it back where it was.",
            ],
          },
        ],
      },
      {
        id: "skip-memorizing-rare-keys",
        heading: "How to handle rare actions without memorizing a chart",
        blocks: [
          {
            type: "p",
            text: "Skip memorizing shortcuts you use once a week, like copying a message link, printing to PDF, or switching themes. Press `⌘K` to run any command by name, or press `?` anytime to check the full shortcut sheet.",
          },
          {
            type: "shot",
            name: "shortcuts-detail",
            caption: "The in-app shortcuts sheet groups navigation, triage, and composer keys on one scannable overlay.",
          },
          {
            type: "callout",
            title: "Safe while typing",
            text: "Single-key shortcuts like `E`, `J`, and `R` pause while your cursor is inside a search box, reply field, or text input. Typing an email never archives it by accident.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Do single-key shortcuts work on both Mac and Linux?",
        a: "Yes. Single-key shortcuts (`J`, `K`, `E`, `R`, `A`, `L`, `/`, `Z`, `?`) are identical on Mac and Linux, and modifier chords use `Ctrl` on Linux where macOS uses `⌘`.",
      },
      {
        q: "Are keyboard shortcuts included in the free version of Terno?",
        a: "Yes. All everyday navigation, triage, snippet, and command palette shortcuts are part of the free email app.",
      },
      {
        q: "What if I accidentally archive the wrong thread while moving fast?",
        a: "Press `Z` right away. Undo is exact and returns the conversation to your Inbox without losing your scroll position.",
      },
    ],
    related: ["command-palette-email-workflow", "email-snippets-and-templates-guide", "realistic-inbox-zero-method"],
  },

  {
    slug: "command-palette-email-workflow",
    title: "How to Use a Command Palette (⌘K) to Control Your Entire Inbox",
    description: "Stop hunting through menus or memorizing dozens of shortcuts. One fuzzy command palette reaches every action, folder, category, snippet, and setting in seconds.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "palette",
      caption: "Press ⌘K anywhere in Terno to run actions, switch accounts, or jump to settings without touching the mouse.",
    },
    tldr: "Skip memorizing forty shortcuts or digging through nested menus. Press `⌘K` (or `Ctrl+K` on Linux) to open Terno’s command palette, type two or three letters of any action, category, folder, snippet, or theme, and press `Enter`.",
    sections: [
      {
        id: "why-a-command-palette-wins",
        heading: "Why one fuzzy search bar beats memorizing forty shortcuts",
        blocks: [
          {
            type: "p",
            text: "Developers already rely on `⌘K` or `⌘P` in editors and issue trackers because rare key combinations like `⇧⌥M` are hard to remember. You remember what you want to do (“print”, “nord”, “snooze”, “copy link”) even when you forget which menu holds it.",
          },
          {
            type: "p",
            text: "A command palette brings that same habit to email. Every action for the current thread, every account or category, and every appearance toggle sits behind one shortcut.",
          },
        ],
      },
      {
        id: "everyday-palette-commands",
        heading: "Six things faster from ⌘K than from menus",
        blocks: [
          {
            type: "table",
            caption: "Common inbox tasks you can trigger in two or three keystrokes.",
            headers: ["What you want", "What to type in ⌘K", "Why it beats clicking"],
            rows: [
              ["Move a thread into a category", "First 2–3 letters of the category name", "No dragging across a long sidebar"],
              ["Jump to another account or folder", "Account name, `Sent`, `Drafts`, or `Archive`", "Switches views without moving your eyes to the sidebar"],
              ["Copy a direct message link", "`copy link`", "Drops a `terno://message/...` URL straight onto your clipboard"],
              ["Print or save a clean PDF", "`print` or `pdf`", "Opens clean print preview with headers and quote controls"],
              ["Switch color theme or design", "`nord`, `dracula`, `atelier`, or `dark`", "Changes look in one second without opening Settings"],
              ["Manage rules, signatures, or accounts", "`rules`, `accounts`, or `storage`", "Jumps straight to the exact Settings tab"],
            ],
          },
        ],
      },
      {
        id: "fuzzy-matching-and-speed",
        heading: "Fuzzy matching learns what you use most",
        blocks: [
          {
            type: "p",
            text: "You do not need to type exact command names. Short fragments and initials match cleanly, and commands you run often rise toward the top. Within a week, `⌘K`, two letters, and `Enter` becomes muscle memory.",
          },
          {
            type: "shot",
            name: "palette-detail",
            caption: "Terno’s command palette filters actions and shows their matching keyboard shortcuts right beside each row.",
          },
          {
            type: "p",
            text: "Each row in the palette also shows its direct shortcut on the right. Over time, you pick up the keys for actions you run ten times a day without studying a cheat sheet.",
          },
        ],
      },
      {
        id: "pair-palette-with-daily-keys",
        heading: "The minimalist keyboard setup",
        blocks: [
          {
            type: "p",
            text: "Pair `⌘K` with four daily keys and you can run almost every email session from the keyboard:",
          },
          {
            type: "keys",
            items: [
              { keys: ["⌘", "K"], join: "chord", label: "Open the command palette" },
              { keys: ["J", "K"], join: "or", label: "Move down or up the conversation list" },
              { keys: ["E"], label: "Archive the current thread" },
              { keys: ["/"], label: "Search all synced mail locally" },
              { keys: ["Z"], label: "Undo the last action" },
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "What shortcut opens the command palette on Linux?",
        a: "Press `Ctrl+K` on Linux (and `⌘K` on macOS). The commands inside work identically on both platforms.",
      },
      {
        q: "Does the command palette require AI or Terno Pro?",
        a: "No. The `⌘K` command palette is local, instant, works offline, and is included in the free email app.",
      },
      {
        q: "Can I see what keyboard shortcut belongs to a command from the palette?",
        a: "Yes. Whenever an action has a dedicated shortcut, the palette displays it next to the command name so you learn shortcuts organically.",
      },
    ],
    related: ["essential-email-keyboard-shortcuts", "email-snippets-and-templates-guide", "developer-color-themes-email-client"],
  },

  {
    slug: "how-to-undo-send-email",
    title: "How to Undo Send on an Email (Before That Typo or Missing Attachment Leaves)",
    description: "How delayed sending pulls an email back before it leaves your computer, how to choose the right delay, and why inline composing keeps your draft intact.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Undo Send · How It Works",
      subtitle: "Stop mistakes before the message ever leaves your computer",
      rows: [
        { label: "Mechanism", value: "Short pre-send hold", note: "Cancels before SMTP / API delivery" },
        { label: "Draft recovery", value: "Reopens inline intact", note: "Keeps text, recipients, and files" },
        { label: "Draft safety", value: "Continuous autosave", note: "Survives switching threads or restarts" },
      ],
    },
    tldr: "Once an email reaches another mail server, no app can recall it. Real Undo Send holds your outgoing message for a few seconds before sending it. Clicking Undo cancels delivery and drops you back into your inline draft with recipients, text, and attachments intact.",
    sections: [
      {
        id: "the-five-second-realization",
        heading: "Why mistakes always show up two seconds after you hit Send",
        blocks: [
          {
            type: "p",
            text: "Everyone knows the feeling. Right after pressing `⌘Enter`, you spot “Please find attached” with no file, or a typo in a client’s name. Worse, you catch a **Reply All** that should have been private, or a work note sent from personal Gmail.",
          },
          {
            type: "p",
            text: "Your brain shifts from writing to reading the moment you hit Send. A brief pause right after that click catches a surprising share of real mistakes.",
          },
        ],
      },
      {
        id: "how-undo-send-actually-works",
        heading: "How Undo Send works",
        blocks: [
          {
            type: "p",
            text: "Email protocols (SMTP, Gmail API, Microsoft Graph) have no recall button once a message lands on an outside server. Dependable Undo Send holds the message in a short local queue for a few seconds while showing an **Undo** bar.",
          },
          {
            type: "ul",
            items: [
              "**If you do nothing:** once the brief countdown ends, the message hands off to your mail server as usual.",
              "**If you click Undo (or press `Z`):** the queued send stops before a single byte leaves your computer, so the recipient receives nothing.",
              "**If you are offline:** queued replies wait safely on your computer and send once you reconnect. You can still cancel or edit them before they go.",
            ],
          },
        ],
      },
      {
        id: "picking-the-right-delay",
        heading: "Choosing a send delay that fits how you work",
        blocks: [
          {
            type: "table",
            caption: "Comparing common undo-send windows.",
            headers: ["Delay window", "Best for", "Trade-off"],
            rows: [
              ["5 seconds", "Fast back-and-forth replies and confirmations", "Enough for obvious typos or wrong-account catches"],
              ["10 seconds", "Most everyday work and client email", "Sweet spot for catching missing attachments and Reply All slips"],
              ["20–30 seconds", "High-stakes external notes, legal, or executive mail", "Feels slower if you are sending a link while on a live call"],
            ],
          },
        ],
      },
      {
        id: "why-inline-composing-matters",
        heading: "Why inline composing makes fixing a draft easy",
        blocks: [
          {
            type: "p",
            text: "In apps that pop open a floating modal window, clicking Undo often loses your place or covers the original email you wanted to double-check. In Terno, composing stays inline right beneath the conversation, never in a modal.",
          },
          {
            type: "p",
            text: "When you undo a send, your draft reopens in place below the message you are answering, with every recipient, attachment, and paragraph intact. Every draft also autosaves locally as you type and survives app restarts, so your writing never vanishes while you check another thread.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I unsend an email after the undo window has finished?",
        a: "No. Once the countdown finishes and your mail server sends the message to an external provider, standard email cannot pull it back from the recipient’s mailbox.",
      },
      {
        q: "Do my attachments stay attached when I click Undo Send?",
        a: "Yes. Cancelling during the undo window restores the whole draft (recipients, subject, body, and attachments) right back into the inline composer.",
      },
      {
        q: "Will I lose an unsent reply if I click another conversation to check a date?",
        a: "No. Drafts autosave continuously on your computer and stay attached to their conversation when you switch threads or restart the app.",
      },
    ],
    related: ["schedule-email-send-later", "manage-multiple-email-accounts-one-place", "email-signatures-per-account"],
  },

  {
    slug: "schedule-email-send-later",
    title: "How to Schedule an Email to Send Later (Across Time Zones and Weekends)",
    description: "Write replies when you have quiet focus and deliver them at 9:00 AM in your recipient’s workday, plus how to edit or cancel queued sends.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Scheduled Sending · Async Etiquette",
      subtitle: "Write on your schedule, deliver on theirs",
      rows: [
        { label: "Cross-time-zone teams", value: "9:00 AM recipient local time", note: "Avoids late-night phone pings" },
        { label: "Weekend catch-up", value: "Monday 8:30–9:00 AM", note: "Lands fresh near the top of Inbox" },
        { label: "Full control", value: "Edit, reschedule, or cancel", note: "Nothing leaves until the clock hits" },
      ],
    },
    tldr: "Scheduling emails lets you clear your inbox late at night or on Sunday without pinging coworkers after hours or burying proposals in weekend clutter. Aim for 8:30–9:00 AM in the recipient’s local time zone, and keep queued sends editable in case plans change.",
    sections: [
      {
        id: "decouple-writing-from-delivery",
        heading: "Separate when you write from when they receive it",
        blocks: [
          {
            type: "p",
            text: "Some of your best writing time happens outside office hours: on an early flight, after kids go to sleep, or during a quiet Sunday review. Sending right away causes two problems. Teammates feel pressured to answer at 10:30 PM, and Friday evening client notes get buried under weekend noise by Monday morning.",
          },
          {
            type: "p",
            text: "Scheduled sending splits writing from delivery. You write the reply now while the details are fresh, pick the right morning, and archive the thread out of your head.",
          },
        ],
      },
      {
        id: "best-send-windows",
        heading: "Practical delivery times by situation",
        blocks: [
          {
            type: "table",
            caption: "Reliable send-later windows that get faster, cleaner replies.",
            headers: ["Situation", "Suggested send time", "Why it works"],
            rows: [
              ["Teammate in another time zone", "9:00 AM their local time", "Respects their off-hours while landing at the top of their morning scan"],
              ["Weekend inbox catch-up", "Monday 8:45 AM", "Avoids Sunday alerts and stays above weekend promos"],
              ["Client proposal or invoice", "Tuesday–Thursday 9:00 AM", "Skips Monday morning backlog and Friday afternoon drop-off"],
              ["Pre-meeting agenda or materials", "Afternoon before, or 2 hours prior", "Gives people time to read without forgetting the link days later"],
            ],
          },
        ],
      },
      {
        id: "managing-scheduled-sends",
        heading: "Editing or cancelling a queued email before it goes out",
        blocks: [
          {
            type: "p",
            text: "Plans change between Friday night and Monday morning. Someone may answer your question in chat before the scheduled send fires. A few simple habits keep you in control:",
          },
          {
            type: "ol",
            items: [
              "**Check your Scheduled view before big launches:** confirm dates, attachments, and recipient lists are still accurate.",
              "**Edit in place without starting over:** pull a scheduled message back into your inline composer to adjust wording or change the send time.",
              "**Cancel if they already replied:** if the conversation moves forward earlier, cancel the queued reply so you never send an awkward stale follow-up.",
            ],
          },
          {
            type: "callout",
            title: "Send Later runs locally on your computer",
            text: "In Terno, Send Later runs locally on your computer rather than on a vendor mail server. If Terno is quit when a scheduled message is due, it sends on next launch. For a time-critical note when your laptop will be shut off, send it before closing the lid.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I edit a scheduled email after queuing it?",
        a: "Yes. Until the scheduled delivery time arrives, you can cancel the queue, change the delivery time, or reopen the message as a draft to edit text and attachments.",
      },
      {
        q: "Does scheduling an email change its timestamp to the delivery time?",
        a: "Yes. Recipients see the time the message was sent, not the midnight hour when you drafted it.",
      },
      {
        q: "When should I schedule a send instead of snoozing the thread?",
        a: "Schedule a send when your reply is already written and needs a better delivery hour. Snooze (or set a reminder) when you cannot write the reply yet and need the thread back later.",
      },
    ],
    related: ["snooze-email-set-reminder", "how-to-undo-send-email", "email-workflow-for-remote-workers"],
  },

  {
    slug: "snooze-email-set-reminder",
    title: "How to Snooze an Email (or Set a Reminder) So It Comes Back When You Can Act",
    description: "Clear boarding passes, upcoming bills, and next-week tasks out of today’s inbox without forgetting them, and avoid snoozing the same thread five times.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Snooze & Reminders · Timing Rules",
      subtitle: "Keep today’s inbox for today’s work without losing next week’s details",
      rows: [
        { label: "Clear today’s view", value: "Hide until needed", note: "Stops re-reading future emails" },
        { label: "Right-on-time return", value: "Surfaces at chosen hour", note: "Check-in, contract date, or Monday 9 AM" },
        { label: "Always searchable", value: "Stays in local index", note: "Find it early anytime with /" },
      ],
    },
    tldr: "Leaving a flight confirmation or next Friday’s renewal notice in your inbox forces you to re-read it ten times before you can act. Snoozing the thread (or setting a reminder) clears it from today’s list and brings it back the morning you need it. It stays searchable if you need it early.",
    sections: [
      {
        id: "cost-of-re-reading",
        heading: "Why future emails clog today’s decisions",
        blocks: [
          {
            type: "p",
            text: "Every time you open your inbox and scan past next Thursday’s hotel booking or a bill due in two weeks, your brain has to decide “not today” all over again.",
          },
          {
            type: "p",
            text: "Multiply that by fifteen parked threads and urgent notes from real people start blending in. Snoozing moves future mail out of sight until the moment you can act on it.",
          },
        ],
      },
      {
        id: "five-emails-to-snooze",
        heading: "Five types of email that work best with a reminder",
        blocks: [
          {
            type: "table",
            caption: "Pick the exact moment an email becomes useful rather than defaulting to tomorrow morning.",
            headers: ["Email type", "When to bring it back", "Why"],
            rows: [
              ["Flight confirmation", "24 hours before departure", "Arrives right when online check-in opens"],
              ["Hotel or event ticket", "Morning of travel or event", "Address and confirmation code sit at the top of your inbox"],
              ["Invoice or bill due later", "3 days before due date", "Time to approve and pay without missing the deadline"],
              ["“Circle back next month” thread", "First Tuesday of next month, 9:00 AM", "Avoids Monday noise and puts the full history in front of you"],
              ["Long article or weekend read", "Saturday 9:00 AM", "Keeps deep reading out of weekday triage"],
            ],
          },
        ],
      },
      {
        id: "snooze-vs-pin-vs-archive",
        heading: "Snooze vs. Pin vs. Archive: one simple decision rule",
        blocks: [
          {
            type: "ul",
            items: [
              "**Use Snooze / Remind me** when you cannot act today, but you know the specific date when you will need the thread.",
              "**Use Pin** when you are opening the exact same conversation several times this week (such as an active trip or live launch). See [how to keep pinned lists short](/blog/pin-important-email-conversations/).",
              "**Use Archive** when you need no future action. Local search in Terno brings back any archived receipt or thread in milliseconds.",
            ],
          },
        ],
      },
      {
        id: "avoid-the-snooze-spiral",
        heading: "How to avoid the three-snooze spiral",
        blocks: [
          {
            type: "p",
            text: "The one trap with snoozing is hitting “Tomorrow 9 AM” on an awkward task four days in a row. Follow two small rules:",
          },
          {
            type: "ol",
            items: [
              "**Pick a real time block, not a reflex:** snooze to an afternoon when you have free time instead of dumping ten reminders onto 9:00 AM tomorrow.",
              "**Apply the two-snooze limit:** if an email comes back twice and you still put it off, stop snoozing it. Send a two-line status update now, or move it to your task app with a [direct email link](/blog/link-directly-to-an-email-from-notes/).",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I still find a snoozed email before its reminder time arrives?",
        a: "Yes. Snoozed conversations remain in your local mailbox and appear immediately whenever you search with `/`.",
      },
      {
        q: "What happens if someone replies to a thread while it is snoozed?",
        a: "A new reply brings the conversation back to your Inbox automatically so you never miss an active response while waiting on a reminder.",
      },
      {
        q: "Should I snooze emails where I am waiting on someone else to reply?",
        a: "Snoozing works manually if you have a few threads, though dedicated follow-up tracking handles unanswered sent messages automatically. See [how to track emails waiting for a reply](/blog/track-emails-waiting-for-reply/).",
      },
    ],
    related: ["pin-important-email-conversations", "schedule-email-send-later", "track-emails-waiting-for-reply"],
  },

  {
    slug: "save-print-email-as-clean-pdf",
    title: "How to Save or Print an Email as a Clean PDF (Without Cluttered Headers or Endless Quoted Chains)",
    description: "Export receipts, approvals, and long conversations as crisp Letter or A4 PDFs with optional headers, folded quotes, and wide HTML emails fitted cleanly on your computer.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Clean Print & PDF Export",
      subtitle: "Local formatting with optional headers and folded quoted history",
      rows: [
        { label: "Shortcuts", value: "⌘P print · ⇧⌘P save PDF", note: "Works on any open conversation" },
        { label: "Layout controls", value: "Headers, quotes, Letter / A4", note: "Wide HTML mail fitted to page width" },
        { label: "Privacy & speed", value: "100% local (~9 ms for 100 msgs)", note: "Nothing leaves your computer" },
      ],
    },
    tldr: "Printing an email from a web browser often spits out clipped tables, stray UI chrome, and twenty pages of repeated quotes. In Terno, press `⌘P` to print or `⇧⌘P` to save a PDF right on your computer. You can toggle headers, fold quoted history, pick Letter or A4, and fit wide HTML emails cleanly in milliseconds.",
    sections: [
      {
        id: "why-browser-email-prints-break",
        heading: "Why default email prints look messy",
        blocks: [
          {
            type: "p",
            text: "Most people export an email to PDF when it matters: an expense report, an accounting audit, a visa application, a client sign-off, or a legal record. Browser prints fail right at those moments:",
          },
          {
            type: "ul",
            items: [
              "**Wide HTML invoices get sliced off:** fixed-width 700 px or 800 px tables overflow the right margin and cut off dollar totals.",
              "**Quoted chains explode page count:** a six-message thread turns into eighteen pages because every reply repeats the five messages before it.",
              "**Unwanted chrome or header clutter:** webmail sidebars, print URLs, or noisy header blocks crowd the top of the page.",
            ],
          },
        ],
      },
      {
        id: "four-export-controls",
        heading: "Four controls that make every PDF readable",
        blocks: [
          {
            type: "table",
            caption: "Pick the exact export options that match who will read the PDF.",
            headers: ["Option", "When to turn it on", "When to turn it off"],
            rows: [
              ["Message headers (`From`, `To`, `Date`, `Subject`)", "Receipts, HR, compliance, and legal records that need proof of sender and time", "Clean handouts, itineraries, or newsletters where only the body matters"],
              ["Fold quoted history", "Multi-reply threads where earlier messages already appear once above", "Formal records where each message must show its verbatim quoted text"],
              ["Paper size (`Letter` or `A4`)", "Match your region or recipient’s office printer (`Letter` in US/Canada, `A4` elsewhere)", "Switch anytime before saving so margins sit cleanly"],
              ["Fit wide mail to page", "Invoices, airline itineraries, and HTML tables wider than standard paper", "Keep on by default so totals and right-hand columns never clip"],
            ],
          },
        ],
      },
      {
        id: "export-in-two-keystrokes",
        heading: "Print or save a PDF locally in two keystrokes",
        blocks: [
          {
            type: "p",
            text: "Open the conversation you need in Terno and use either shortcut:",
          },
          {
            type: "keys",
            items: [
              { keys: ["⌘", "P"], join: "chord", label: "Open print preview and print" },
              { keys: ["⇧", "⌘", "P"], join: "chord", label: "Save the conversation directly as a clean PDF" },
            ],
          },
          {
            type: "p",
            text: "Everything formats locally on your computer, taking roughly **9 ms** even for a 100-message thread. Nothing uploads to a cloud PDF service, which matters for bank statements, tax receipts, and client approvals.",
          },
        ],
      },
      {
        id: "quick-presets-by-use-case",
        heading: "Three quick recipes for common PDF exports",
        blocks: [
          {
            type: "ol",
            items: [
              "**Expense receipt for accounting:** keep headers on so vendor and date are clear, fold quoted history, and save straight to your receipts folder with `⇧⌘P`.",
              "**Legal or HR audit trail:** keep headers on and expand quoted history so every timestamp, recipient, and reply stays complete.",
              "**Printable travel plan or confirmation:** hide headers if you only want the booking summary. Load remote images first if a QR code or barcode is hosted online, then export to Letter or A4.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does saving an email as a PDF send my message to any external server?",
        a: "No. Terno prepares the print layout and generates the PDF completely on your computer. Nothing leaves your machine.",
      },
      {
        q: "What if a receipt or boarding pass has a barcode that did not appear in the PDF?",
        a: "Terno blocks remote images by default to stop tracking pixels. Click **Load images** on that trusted message first, then press `⇧⌘P` so the barcode is included in the exported PDF.",
      },
      {
        q: "Should I export a PDF when I only need to paste quotes into a doc or issue tracker?",
        a: "For docs, Linear, Notion, or bug reports, copying the thread as clean plain text is usually faster and stays searchable. See [how to copy an email thread as plain text](/blog/copy-email-thread-as-plain-text/).",
      },
    ],
    related: ["copy-email-thread-as-plain-text", "email-workflow-for-lawyers-privacy", "link-directly-to-an-email-from-notes"],
  },

  {
    slug: "copy-email-thread-as-plain-text",
    title: "How to Copy an Entire Email Thread as Clean Plain Text",
    description: "Pull a multi-message email conversation into Notion, Linear, Obsidian, or a bug report without broken HTML tables, inline styles, or triple-nested quote markers.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 3,
    hero: {
      type: "spec",
      title: "Clean Thread Copy · Plain Text",
      subtitle: "Readable conversation transcripts ready for docs and issue trackers",
      rows: [
        { label: "Formatting stripped", value: "Zero HTML tables or font colors", note: "Pastes cleanly into light or dark docs" },
        { label: "Message order", value: "Sender, timestamp, clean text", note: "No tangled nested quote blocks" },
        { label: "Works everywhere", value: "Linear, Notion, Obsidian, GitHub", note: "Stays searchable as plain text" },
      ],
    },
    tldr: "Highlighting and copying a long email thread from an HTML viewer drags in hidden layout tables, hardcoded text colors, and layers of repeated quotes. Copying the thread as clean plain text strips all HTML clutter and hands you a crisp transcript ready for notes, docs, or issue trackers.",
    sections: [
      {
        id: "why-manual-copy-breaks",
        heading: "Why drag-selecting an HTML email makes a mess",
        blocks: [
          {
            type: "p",
            text: "When you drag across an HTML email chain and press `⌘C`, your clipboard grabs far more than the words. Pasting into Notion, Linear, Slack, or Google Docs often pulls in white background boxes, oversized table cells, broken links, and disclaimer banners. You also get six repeated copies of the first message wrapped in `> > >` quotes.",
          },
          {
            type: "p",
            text: "Cleaning that up by hand takes two minutes every time. That is why people give up or paste unreadable screenshots into tickets.",
          },
        ],
      },
      {
        id: "what-clean-plain-text-looks-like",
        heading: "What a clean plain-text transcript looks like",
        blocks: [
          {
            type: "p",
            text: "A clean thread copy keeps only what a teammate or future reader needs: who wrote each message, when they sent it, and the new words they added, with repeated quotes folded away:",
          },
          {
            type: "code",
            label: "Clean plain-text thread excerpt",
            copyable: true,
            code: "Subject: Checkout VAT field on EU invoices\n\nMaya Patel (maya@northstar.example) · Dec 6, 2026 at 10:14 AM\nTwo customers in Germany reported that the VAT ID field clears if they switch billing country after typing it.\n\nDavid Chen (david@acme.example) · Dec 6, 2026 at 10:42 AM\nConfirmed on staging. The country dropdown resets the whole tax object instead of preserving vatId. Patching it in PR #418 today.",
          },
          {
            type: "p",
            text: "Because it is plain text, it adapts to any doc theme, diffs cleanly in GitHub issues, and stays fully searchable inside your notes.",
          },
        ],
      },
      {
        id: "plain-text-vs-pdf-vs-link",
        heading: "When to copy plain text vs. save a PDF vs. paste a link",
        blocks: [
          {
            type: "table",
            caption: "Pick the right format for where the email context is going.",
            headers: ["Format", "Best for", "Trade-off"],
            rows: [
              ["Clean plain text", "Bug reports, meeting notes, Linear tickets, shared docs", "Readable by anyone and searchable; does not carry visual layout or images"],
              ["Clean PDF (`⇧⌘P`)", "Expense receipts, legal records, formal sign-offs", "Preserves visual layout and headers; not editable text"],
              ["Deep link (`terno://message/...`)", "Your own task manager, calendar events, and Obsidian notes", "Always opens the live thread with new replies; works on your machine"],
            ],
          },
        ],
      },
      {
        id: "skip-pasting-into-coding-agents",
        heading: "Working with Claude Code or Codex? Skip manual copy-paste",
        blocks: [
          {
            type: "p",
            text: "If you often copy bug reports or customer threads out of your inbox to paste into Claude Code or Codex, Terno’s local MCP connector removes that step. Connected agents read synced threads straight from your computer, read-only by default. See [how to connect Claude Code to your email over MCP](/blog/connect-claude-code-to-email-mcp/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does copying a thread as plain text include tracking pixels or hidden HTML?",
        a: "No. Plain text strips every HTML tag, inline style, tracking image, and hidden layout table.",
      },
      {
        q: "Are file attachments copied when I copy a thread as plain text?",
        a: "No. Plain text captures the conversation text and headers; save or drag attached files separately when teammates need the original PDFs or images.",
      },
      {
        q: "When is a deep link better than pasting the whole thread into my personal notes?",
        a: "If the conversation is still active and only you need to jump back to it, paste a `terno://message/...` link. One click opens the live thread with every new reply.",
      },
    ],
    related: ["link-directly-to-an-email-from-notes", "save-print-email-as-clean-pdf", "connect-claude-code-to-email-mcp"],
  },

  {
    slug: "link-directly-to-an-email-from-notes",
    title: "How to Link Directly to an Email From Your Notes, Tasks, or Calendar",
    description: "Use stable terno://message/ deep links in Obsidian, Things, Linear, or calendar events so one click opens the exact email thread, even after you archive it.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Deep Mail Links · terno://message/…",
      subtitle: "Turn your task list or notes into a one-click jump back to the exact thread",
      rows: [
        { label: "Link format", value: "terno://message/…", note: "Opens straight in Terno on click" },
        { label: "Archive-proof", value: "Works after archiving", note: "No need to leave tasks in Inbox" },
        { label: "Copy anywhere", value: "Command palette (⌘K)", note: "Paste into tasks, notes, or calendar" },
      ],
    },
    tldr: "Instead of leaving fifty emails in your inbox as reminders or pasting stale copies into your notes, copy a `terno://message/...` link into your task app, Obsidian note, or calendar invite. Archive the email right away, and one click brings the exact thread back when you are ready.",
    sections: [
      {
        id: "stop-using-inbox-as-todo",
        heading: "Why your inbox makes a weak task manager",
        blocks: [
          {
            type: "p",
            text: "An email often creates a real 45-minute task: review a contract, prepare slides for Thursday, or check an engineering spec. Leaving that message in your inbox beside incoming newsletters makes it hard to put first things first. Yet archiving it without a link forces you to hunt for it later.",
          },
          {
            type: "p",
            text: "Deep links connect the two tools cleanly. Your task app tracks deadlines and order, while one clickable URL opens the exact source email inside Terno.",
          },
        ],
      },
      {
        id: "how-deep-links-work",
        heading: "How terno://message/ links work",
        blocks: [
          {
            type: "p",
            text: "Every conversation in Terno has a direct local link starting with `terno://message/...`. Terno registers the `terno://` URL handler on Mac and Linux. Clicking that link from a notes app, browser tab, terminal, or calendar event brings Terno to the front and opens that exact conversation.",
          },
          {
            type: "code",
            label: "Example task note with a Markdown deep link",
            copyable: true,
            code: "- [ ] Review revised Q2 vendor agreement ([open email thread](terno://message/example-thread-id))",
          },
          {
            type: "callout",
            title: "Archiving never breaks the link",
            text: "Deep links identify the message itself rather than its current folder. You can archive the conversation immediately with `E`, keep your inbox clean, and still jump straight back to it weeks later.",
          },
        ],
      },
      {
        id: "where-deep-links-shine",
        heading: "Four places where email deep links save minutes every day",
        blocks: [
          {
            type: "table",
            caption: "Useful places to paste a terno://message/ link.",
            headers: ["Tool", "What to link", "Payoff"],
            rows: [
              ["Task managers (Things, Todoist, Reminders)", "Client or vendor emails that need follow-up work", "Archive the thread right away; open full context in one click when starting the task"],
              ["Calendar events", "Meeting agendas, Zoom details, or travel confirmations", "Click from the event description two minutes before the call"],
              ["Personal notes (Obsidian, Notion, Bear)", "Project decisions, invoices, or hiring notes", "Keep your note concise while preserving the exact source message"],
              ["Personal sprint or scratch pads", "Bug reports or spec clarifications", "Jump from a bullet point straight back to the sender’s exact words"],
            ],
          },
        ],
      },
      {
        id: "four-step-workflow",
        heading: "The ten-second link-and-archive habit",
        blocks: [
          {
            type: "ol",
            items: [
              "Select the conversation you need to follow up on in Terno.",
              "Press `⌘K` (or open the conversation menu) and run **Copy link** to place its `terno://message/...` URL on your clipboard.",
              "Paste the link into your task, note, or calendar description.",
              "Press `E` in Terno to archive the thread out of your Inbox. When it is time to work on the task, one click brings the whole thread back.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does a terno://message/ link still work after I move or archive the email?",
        a: "Yes. Moving a conversation into a category or archiving it out of Inbox does not break its link.",
      },
      {
        q: "Can a teammate click my terno://message/ link to open the email on their computer?",
        a: "No. Deep links point to your own synced mailbox in Terno on your machine. To share a thread’s contents with a teammate, copy the thread as clean plain text or export a PDF instead.",
      },
      {
        q: "What if the conversation receives new replies after I copied the link?",
        a: "Opening the link loads the full up-to-date conversation in Terno, including every reply that arrived after you saved the link.",
      },
    ],
    related: ["copy-email-thread-as-plain-text", "snooze-email-set-reminder", "command-palette-email-workflow"],
  },

  {
    slug: "email-signatures-per-account",
    title: "How to Set Up Clean Email Signatures (and Different Signatures Per Account)",
    description: "Build crisp plain-text signatures that look sharp in light and dark mode without creating fake image attachments, and match the right signature to each account.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Clean Signatures · Per Account",
      subtitle: "Readable on every screen, with zero stray image attachments",
      rows: [
        { label: "Best format", value: "3 lines of clean text", note: "No image001.png attachment clutter" },
        { label: "Per-account setup", value: "Settings → Accounts", note: "Distinct sign-offs for work and personal" },
        { label: "Inline control", value: "Editable before sending", note: "Trim to a first name on quick replies" },
      ],
    },
    tldr: "The cleanest email signatures use three lines of plain text: your name, role or company, and one useful link. They look sharp in light and dark mode without causing fake `image001.png` attachments. Set a separate signature for each account in `Settings → Accounts` so work, freelance, and personal replies always match the address you send from.",
    sections: [
      {
        id: "why-image-signatures-break",
        heading: "Why logo-heavy HTML signatures cause trouble",
        blocks: [
          {
            type: "p",
            text: "A heavily styled signature with an embedded company logo, four social-media icons, and a banner image looks fine in one editor and breaks almost everywhere else:",
          },
          {
            type: "ul",
            items: [
              "**Fake paperclip attachments:** embedded signature images show up as `image001.png` and `image002.png` in many mail apps, making it harder for recipients to spot real PDFs.",
              "**Blocked by privacy defaults:** remotely hosted signature banners show up as broken frames for anyone blocking remote images.",
              "**Harsh white boxes in dark mode:** dark-text logos exported on opaque white rectangles glare on dark screens.",
              "**Thread bloat:** repeating a six-icon footer on ten back-and-forth replies buries a two-line answer inside a wall of boilerplate.",
            ],
          },
        ],
      },
      {
        id: "three-line-signature-templates",
        heading: "Three clean signature templates you can copy",
        blocks: [
          {
            type: "p",
            text: "Plain text adapts to every phone, desktop app, and dark theme and loads right away:",
          },
          {
            type: "code",
            label: "Work signature",
            copyable: true,
            code: "Elena Alvarez\nProduct Lead, Northstar\nnorthstar.example",
          },
          {
            type: "code",
            label: "Independent / consultant signature",
            copyable: true,
            code: "Elena Alvarez\nIndependent Product Advisor\nelena.example · +1 (415) 555-0194",
          },
          {
            type: "code",
            label: "Personal signature",
            copyable: true,
            code: "- Elena",
          },
        ],
      },
      {
        id: "separate-signatures-per-account",
        heading: "Why every account deserves its own signature",
        blocks: [
          {
            type: "p",
            text: "When you manage work, consulting, and personal accounts in one unified inbox, one global signature leads to awkward mismatches. You do not want a company title and office phone on a dinner RSVP, or a one-word sign-off on an external client proposal.",
          },
          {
            type: "p",
            text: "In Terno, signatures are set per account inside `Settings → Accounts`. Whenever you reply or start a new message, Terno inserts the signature for the active **From** account. If you switch the sending address inside the inline composer, the signature stays matched to the account you picked.",
          },
          {
            type: "table",
            caption: "Matching signature detail to each account’s role.",
            headers: ["Account", "Recommended signature", "What to leave out"],
            rows: [
              ["Primary work email", "Name, role, company, website (3 lines)", "Quotes, animated GIFs, six social icons"],
              ["Freelance / studio address", "Name, specialty, portfolio URL, optional phone", "Long legal disclaimers unless required by contract"],
              ["Personal Gmail / iCloud", "Short sign-off or blank", "Employer title and work phone number"],
            ],
          },
        ],
      },
      {
        id: "trim-on-short-replies",
        heading: "Shorten your signature on ongoing threads",
        blocks: [
          {
            type: "p",
            text: "Your first email to someone is where your title and website help. On the fourth message in the same afternoon, you already know each other, so a short sign-off keeps the thread easy to scan. Because composing in Terno stays inline, you see your signature right below your reply and can trim it in a second before pressing `⌘Enter`.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Why do image signatures appear as attachments to recipients?",
        a: "Most email clients send embedded signature logos as inline MIME attachments (often named `image001.png`). Receiving apps display a paperclip icon on the thread even when you attached no documents.",
      },
      {
        q: "Can I leave my personal account with no signature while keeping one on my work account?",
        a: "Yes. Set each account’s signature on its own in `Settings → Accounts`. Leaving a personal account blank never affects your work signature.",
      },
      {
        q: "Are clickable links okay inside a clean signature?",
        a: "Yes. One plain URL (such as your company domain or booking page) stays readable, adds zero attachment clutter, and works cleanly in both light and dark mode.",
      },
    ],
    related: ["manage-multiple-email-accounts-one-place", "email-snippets-and-templates-guide", "read-html-emails-in-dark-mode"],
  },

  {
    slug: "read-html-emails-in-dark-mode",
    title: "How to Read HTML Emails Comfortably in Dark Mode (Without Broken White Boxes)",
    description: "Why marketing and receipt emails glare or vanish in dark mode, how adaptive dark rendering preserves photos and contrast, and when to switch one email back to light.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "palette-nord",
      caption: "Nord dark mode keeps the sidebar, list, and reading pane consistent in low light.",
    },
    tldr: "Most HTML emails use hardcoded white tables and dark-gray inline text, which either glare in dark mode or break under naive color inversion. Adaptive dark rendering adjusts text and backgrounds for readable contrast while leaving real photos untouched. You can also flip any single message back to its original light look in one click.",
    sections: [
      {
        id: "why-html-emails-break-in-dark-mode",
        heading: "Why so many HTML emails look broken in dark mode",
        blocks: [
          {
            type: "p",
            text: "Unlike modern web pages, email HTML is still built out of nested tables and inline `style` attributes from the early 2000s. Many senders set a fixed `#ffffff` background on outer wrappers, dark `#222222` text without a dark-mode fallback, or black PNG logos on transparent backgrounds.",
          },
          {
            type: "p",
            text: "When a dark mail app opens those messages without care, one of two bad things happens:",
          },
          {
            type: "ul",
            items: [
              "**The blinding white slab:** the app leaves the email untouched, dropping a bright white rectangle into the middle of your dark workspace at 10:00 PM.",
              "**The photo-negative inversion:** naive CSS filters invert the entire frame, turning product photos, charts, and people’s faces into eerie x-ray colors.",
            ],
          },
        ],
      },
      {
        id: "how-adaptive-dark-rendering-works",
        heading: "How adaptive dark rendering preserves both contrast and photos",
        blocks: [
          {
            type: "p",
            text: "Comfortable dark reading adjusts text and surface colors selectively instead of inverting the whole canvas. Plain text and neutral table backgrounds shift onto your dark reading surface, dark body text rises to a comfortable AA-contrast foreground, and images and photos stay untouched.",
          },
          {
            type: "p",
            text: "HTML mail frames in Terno also never trap you inside an inner scrollbar. The message expands cleanly inside the reading pane so scrolling feels the same on plain text and rich HTML.",
          },
        ],
      },
      {
        id: "when-to-toggle-original-light",
        heading: "When to flip a single email back to original light view",
        blocks: [
          {
            type: "p",
            text: "A few emails really need a white canvas, such as a designer’s color proof, a dark-ink transparent chart, or a receipt with black text baked into a PNG. A one-click original-light toggle on the message lets you view that one email as sent without blinding the rest of the app.",
          },
          {
            type: "table",
            caption: "Deciding between adaptive dark view and per-message light view.",
            headers: ["Email type", "Recommended view", "Why"],
            rows: [
              ["Plain-text conversations and work threads", "Adaptive dark", "Zero glare and crisp contrast matching the rest of the app"],
              ["Newsletters and SaaS notifications", "Adaptive dark", "Readable paragraphs without blinding white wrappers"],
              ["Brand proofs, color palettes, or transparent charts", "Toggle original light for that message", "Preserves exact sender colors and dark-on-transparent line art"],
              ["Receipts before printing or saving PDF", "Clean print / PDF (`⇧⌘P`)", "Exports on crisp paper styling regardless of your screen theme"],
            ],
          },
        ],
      },
      {
        id: "high-contrast-dark-themes",
        heading: "Pair dark reading with an AA-checked color theme",
        blocks: [
          {
            type: "p",
            text: "Good dark mode uses balanced contrast, not pitch-black backgrounds with neon text. Every built-in theme in Terno (Nord, Dracula, Catppuccin, Gruvbox, Solarized, and Tokyo Night) meets WCAG AA contrast in light and dark modes. Long reading sessions stay easy on your eyes.",
          },
          {
            type: "shot",
            name: "palette-dracula",
            caption: "Switch themes anytime from ⌘K or Settings → Appearance. Every built-in palette meets AA contrast.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does reading or composing in dark mode change how my sent email looks to recipients?",
        a: "No. Terno sends standard replies without baking your dark background color into the outgoing message. Recipients always see readable email in whatever light or dark theme they use.",
      },
      {
        q: "Why do a few company logos look faint in dark mode?",
        a: "Some senders export black wordmarks on transparent PNGs with no light outline. Flipping that single email to original light view makes the logo legible right away.",
      },
      {
        q: "Will exporting an email to PDF in dark mode print black pages?",
        a: "No. Print and PDF export (`⌘P` / `⇧⌘P`) always formats cleanly for paper rather than printing a dark screen background.",
      },
    ],
    related: ["developer-color-themes-email-client", "email-client-layout-density-typography", "email-signatures-per-account"],
  },

  {
    slug: "pin-important-email-conversations",
    title: "How to Pin Important Conversations Without Letting Your Pinned List Become a Second Inbox",
    description: "Keep three to five active conversations pinned at the top of your mail without piling up stale stars, plus a two-minute Friday unpin routine.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Pinned Threads · The Five-Item Rule",
      subtitle: "Keep your pinned strip short enough to scan in one glance",
      rows: [
        { label: "Hard cap", value: "3 to 5 pinned threads", note: "Longer lists turn invisible" },
        { label: "Best candidates", value: "This week’s active threads", note: "Travel, live launches, open quotes" },
        { label: "Weekly reset", value: "2-minute Friday unpin", note: "Archive, file, or snooze the rest" },
      ],
    },
    tldr: "Pinning works only while your pinned strip stays short enough to scan in one glance. Cap your pins at three to five threads you open this week, like travel itineraries or a live launch. Move everything else to a reminder, a category, or Archive during a two-minute Friday sweep.",
    sections: [
      {
        id: "how-pins-turn-into-clutter",
        heading: "Why pinned lists quietly stop working",
        blocks: [
          {
            type: "p",
            text: "Every pinned or starred list starts out useful. You pin a flight confirmation and a contract you need by Thursday, and both sit neatly at the top. Then you pin an interesting article to read someday, a warranty receipt, two threads waiting on replies, and a tax document from last quarter.",
          },
          {
            type: "p",
            text: "Once fifteen items sit permanently pinned above your inbox, your eyes skip right past them. Your pinned section turns into a second, harder-to-clear inbox.",
          },
        ],
      },
      {
        id: "the-five-item-rule",
        heading: "The five-item rule: what earns a pin vs. another tool",
        blocks: [
          {
            type: "p",
            text: "Treat a pin like physical space on your desk: only things you are touching repeatedly **this week** belong there. Everything else has a cleaner home:",
          },
          {
            type: "table",
            caption: "Choose the right tool instead of pinning every important email.",
            headers: ["Email situation", "Best home", "Why it beats pinning"],
            rows: [
              ["Active trip itinerary or live launch thread this week", "**Pin**", "You open it three or four times in 48 hours and want zero searching"],
              ["Event, renewal, or decision needed next week or next month", "**Snooze / Reminder**", "Stays out of your sight until the morning you can act"],
              ["Receipts, vendor statements, or ongoing project history", "**Category**", "Groups related mail cleanly across accounts without crowding the top of Inbox"],
              ["Multi-step work item that takes an hour", "**Deep link (`terno://message/...`) in your task app**", "Keeps your inbox clear while one click brings the thread back"],
              ["Finished reference email you might look up someday", "**Archive**", "Local search finds any archived email across 50,000+ messages in milliseconds"],
            ],
          },
        ],
      },
      {
        id: "friday-two-minute-unpin",
        heading: "The two-minute Friday unpin sweep",
        blocks: [
          {
            type: "p",
            text: "You do not need a complex system to keep pins sharp. A two-minute habit every Friday afternoon before closing your laptop is enough:",
          },
          {
            type: "ol",
            items: [
              "**Unpin anything already finished:** landed flights, completed meetings, and shipped approvals get unpinned and archived with `E`.",
              "**Convert parked tasks:** if a thread sat pinned all week with no movement, act on it now. Send a quick reply, snooze it to next week, or copy its `terno://message/...` link into your task list and archive it.",
              "**File durable references:** move long-lived vendor or project threads into a cross-account category with `L`.",
              "**Start Monday with 0 to 3 pins:** leave room for the new week’s real active threads.",
            ],
          },
        ],
      },
      {
        id: "pair-pins-with-fast-search",
        heading: "Trust archive and local search instead of hoarding pins",
        blocks: [
          {
            type: "p",
            text: "Most people over-pin because they worry an archived email will take five minutes to find again. When your mailbox lives locally in SQLite and pressing `/` searches tens of thousands of messages in under a millisecond, archiving feels safe. That keeps your pinned list short and useful.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "How many pinned conversations is too many?",
        a: "Once you pass five pinned threads, or need to scroll to see new mail underneath, pins stop saving time. Trim back to the three to five threads you open this week.",
      },
      {
        q: "When should I snooze an email instead of pinning it?",
        a: "Snooze any email you cannot act on until a future date (next week’s flight, a bill due on the 15th). Pin emails you are referencing repeatedly right now.",
      },
      {
        q: "If I unpin and archive an important reference email, how fast can I find it later?",
        a: "Press `/` and type the sender’s name, a keyword, or an attachment clue. Local search in Terno returns results across 50,000+ synced messages in under a millisecond.",
      },
    ],
    related: ["snooze-email-set-reminder", "organize-email-categories-multiple-accounts", "realistic-inbox-zero-method"],
  },
];
