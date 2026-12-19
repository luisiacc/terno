import type { BlogPost } from "./types";

/** Launch articles 6–10 (plan 361). */
export const POSTS_PART_2: readonly BlogPost[] = [
  {
    slug: "copy-2fa-verification-codes-from-email",
    title: "How to Copy 2FA and Verification Codes From Email in One Click",
    description: "Stop opening every sign-in email, highlighting six digits, and switching windows. Here is how one-click code detection works and when it stays out of the way.",
    cluster: "search",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 3,
    hero: {
      type: "shot",
      name: "code",
      caption: "Verification codes surface on the conversation row across all your synced accounts.",
    },
    tldr: "When a fresh 6-digit verification code arrives, Terno puts a one-click copy pill right on the list row, with no need to open the email. Codes stay visible for up to two hours so old sign-in messages do not clutter your inbox later.",
    sections: [
      {
        id: "the-daily-friction",
        heading: "Why email sign-in codes break your focus",
        blocks: [
          {
            type: "p",
            text: "Even if you use an authenticator app for your main logins, banks, travel portals, dev tools, and government sites still email one-time codes. Every time one lands, you leave your browser and hunt for which email account you used. Then you open the message, highlight six digits, copy, switch back, and archive it.",
          },
        ],
      },
      {
        id: "one-click-code-pill",
        heading: "Copy straight from the inbox list",
        blocks: [
          {
            type: "p",
            text: "When Terno syncs a new message with a 6-digit sign-in code near verification wording, it puts a copy pill right on that row in your message list. One click copies the code to your clipboard without opening the email.",
          },
          {
            type: "shot",
            name: "code-detail",
            narrow: true,
            caption: "Tandem’s verification code appears right on the list row in Terno so you can click once and paste.",
            callouts: [
              {
                n: 1,
                box: { x: 237, y: 8, w: 83, h: 26 },
                pin: { x: 184, y: 21 },
                tip: { x: 235, y: 21 },
                label: "Click the code pill once to copy 482913 straight to your clipboard.",
              },
              {
                n: 2,
                box: { x: 306, y: 36, w: 70, h: 20 },
                pin: { x: 256, y: 48 },
                tip: { x: 304, y: 47 },
                label: "The account label shows which mailbox received it, so you never hunt across browser tabs.",
              },
            ],
          },
          {
            type: "p",
            text: "Because all your accounts share one unified inbox, you never have to guess whether a login code went to your personal Gmail, Outlook, or work address.",
          },
        ],
      },
      {
        id: "when-a-code-shows",
        heading: "When the copy pill appears (and when it does not)",
        blocks: [
          {
            type: "p",
            text: "Code detection runs locally on your computer with plain pattern matching, using no AI and no remote server. To avoid false matches on order numbers, phone numbers, or prices, Terno follows three simple rules:",
          },
          {
            type: "ul",
            items: [
              "**Six-digit codes with nearby wording:** the email needs clear sign-in or verification context near the digits, so random invoice numbers are ignored.",
              "**Fresh for two hours:** the copy pill shows only for messages up to **2 hours old**. Once a code expires, the pill disappears automatically.",
              "**Alphanumeric tokens stay in the message:** longer custom passcodes or magic links are opened normally inside the email.",
            ],
          },
        ],
      },
      {
        id: "clean-up-after",
        heading: "Keep old code emails from piling up",
        blocks: [
          {
            type: "p",
            text: "Clicking the code pill leaves your current conversation selected so copying a code never pulls you out of the email you were reading. To archive the code email afterward, select its row first and press `E`, or use its row menu. Even if you leave it in Inbox, Terno treats one-time sign-in codes as automated notices instead of messages waiting on a reply.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Why did an older verification email stop showing the copy button?",
        a: "Terno hides the copy chip automatically once a message is more than 2 hours old, since almost all one-time codes expire well before then.",
      },
      {
        q: "Does code detection send my security emails to any server?",
        a: "No. Detection happens locally on your computer as mail syncs from your mail provider. It is part of the free email app and uses no AI.",
      },
    ],
    related: ["search-emails-by-date-sender-attachment", "what-is-local-first-email", "archive-all-emails-from-one-sender"],
  },

  {
    slug: "connect-claude-code-to-email-mcp",
    title: "How to Connect Claude Code to All Your Email Accounts Using MCP",
    description: "Give Claude Code, Codex, or Claude Desktop one local, read-only connection to your Gmail, Outlook, and IMAP mail in a single click.",
    cluster: "agents",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "agents-art",
      caption: "Claude Code, Codex, and Claude Desktop connect locally over MCP through Terno to all your accounts, read-only by default.",
    },
    tldr: "Open `Settings → Agents → Connect` in Terno, click **Add** next to Claude Code, and restart Claude Code. It connects over a local MCP server to every email account synced in Terno, starting **Read only** by default so nothing changes unless you allow more.",
    sections: [
      {
        id: "why-local-mcp",
        heading: "Why connect through your desktop email app instead of pasting threads",
        blocks: [
          {
            type: "p",
            text: "Developers paste bug reports, customer emails, invoices, and specs into coding agents all day. Setting up separate OAuth links for every Gmail, Outlook, and IMAP account breaks often. Handing mailbox credentials to a remote proxy also puts another server in charge of your mail.",
          },
          {
            type: "p",
            text: "Terno runs a local **Model Context Protocol (MCP)** server inside the app on your computer. Any local MCP tool you approve reaches all your synced accounts through one place, and only while Terno is open.",
          },
        ],
      },
      {
        id: "one-click-setup",
        heading: "Set up Claude Code in one click",
        blocks: [
          {
            type: "ol",
            items: [
              "Open Terno and go to `Settings → Agents`.",
              "Check that **Allow agents** is on and **What agents can do** is set to **Read only** (the default).",
              "Under **Connect**, click **Add** next to **Claude Code** (Codex and Claude Desktop are right beside it). Terno writes to each tool’s own config file and never stores a secret token there.",
              "Restart Claude Code so it picks up the new `terno` MCP server.",
            ],
          },
          {
            type: "shot",
            name: "agents-detail",
            caption: "Settings → Agents → Connect after adding Claude Code, showing Read only access active and Codex and Claude Desktop ready to add.",
            callouts: [
              {
                n: 1,
                box: { x: 414, y: 118, w: 166, h: 32 },
                pin: { x: 344, y: 134 },
                tip: { x: 412, y: 134 },
                label: "Access starts at Read only: agents can search and read, never archive, draft, or send.",
              },
              {
                n: 2,
                box: { x: 504, y: 222, w: 76, h: 32 },
                pin: { x: 428, y: 238 },
                tip: { x: 502, y: 238 },
                label: "Once Claude Code is set up, Remove cleanly takes Terno’s entry back out.",
              },
              {
                n: 3,
                box: { x: 526, y: 282, w: 54, h: 90 },
                pin: { x: 446, y: 327 },
                tip: { x: 524, y: 327 },
                label: "Codex and Claude Desktop connect from the exact same screen in one click.",
              },
            ],
          },
        ],
      },
      {
        id: "permission-levels",
        heading: "Three permission levels, and what each tool can do",
        blocks: [
          {
            type: "table",
            caption: "What connected agents can call at each permission tier in Settings → Agents.",
            headers: ["Level", "Available MCP tools", "Safety boundary"],
            rows: [
              ["Read only (default)", "`list_accounts`, `needs_you`, `search_emails`, `list_threads`, `get_thread`, `get_attachment`, `wait_for_new_mail`, `list_filters`, `list_drafts`", "Nothing in your mailbox can change; Spam and Trash stay untouched unless you explicitly ask"],
              ["Read and organize", "Adds `update_threads`, `categorize`, `undo`, `create_draft`, `update_draft`, `delete_draft`, `create_filter`, `apply_filter`", "Agents can only edit or delete drafts they created (untouched by you) and undo only their own session actions"],
              ["Read, organize and send", "Adds `send_email`", "Requires quoting the exact user instruction that asked to send; agents can never trigger Unsubscribe"],
            ],
          },
        ],
      },
      {
        id: "useful-prompts",
        heading: "Real prompts to try once connected",
        blocks: [
          {
            type: "ul",
            items: [
              "“Check every account for unpaid invoices due this week and list the amounts and senders.”",
              "“Find the customer email reporting the checkout bug from yesterday and summarize the repro steps.”",
              "“What needs my attention today across all accounts?” (calls `needs_you`)",
              "“Wait up to 30 seconds for the test verification email from staging.” (calls `wait_for_new_mail` without polling loops)",
            ],
          },
          {
            type: "callout",
            title: "How access stays fenced on your machine",
            text: "A small local helper (`terno-mcp`) talks to Terno over a local socket using a fresh per-start token kept in a `0600` file inside your profile. Clicking **Change token** in `Settings → Agents` cuts off every connected agent right away. When Terno is closed, no tool can read your mail.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does connecting Claude Code or Codex require Terno Pro?",
        a: "No. The local MCP connector is part of the free email app on Mac and Linux. Each AI tool’s own account and privacy terms apply to what you ask it to read.",
      },
      {
        q: "Can an agent read my Spam or Trash without asking?",
        a: "No. By default, search and thread reads leave out Spam and Trash unless you explicitly ask the agent to look there.",
      },
      {
        q: "Can I connect other local MCP apps like Cursor?",
        a: "Yes. Open `Settings → Agents` and use **Set up by hand** to point any local stdio MCP client at Terno’s `terno-mcp` binary and profile path.",
      },
    ],
    related: ["what-is-local-first-email", "search-emails-by-date-sender-attachment", "stop-forgetting-to-reply-to-emails"],
  },

  {
    slug: "connect-raycast-agents-to-email-mcp",
    title: "How to Search and Read All Your Email From Raycast Agents",
    description: "Connect Raycast Agents to every email account you have in Terno. Install Terno, paste a name and a command into Raycast, and ask about your mail.",
    cluster: "agents",
    publishedAt: "2026-12-18",
    updatedAt: "2026-12-18",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "Terno in Raycast Agents",
      subtitle: "What goes in each field of a new connector",
      rows: [
        { label: "Name", value: "Terno", note: "What you type after @" },
        { label: "Transport", value: "Standard Input/Output", note: "Choose it from the menu" },
        { label: "Command", value: "/Applications/Terno.app/Contents/Resources/bin/terno-mcp", note: "Paste it as it is" },
        { label: "Arguments and Environment", value: "Empty", note: "No key or password needed" },
      ],
    },
    tldr: "Install Terno and add your email accounts. In Raycast Agents, open `Settings → MCP Connectors → Add Connector` and click **+**. Name it `Terno`, set the transport to **Standard Input/Output**, paste `/Applications/Terno.app/Contents/Resources/bin/terno-mcp` as the command, and click **Add Connector**. Raycast can then search and read all your accounts, and **Read only** is the default.",
    sections: [
      {
        id: "what-you-get",
        heading: "What you get",
        blocks: [
          {
            type: "p",
            text: "Raycast Agents is Raycast’s new Mac app for longer tasks with Claude or ChatGPT. Much of what those tasks need is sitting in your email: the invoice, the address, what the client asked for. Once Terno is connected, the agent can look it up instead of asking you to paste it.",
          },
          {
            type: "ul",
            items: [
              "**All your accounts at once.** Gmail, Outlook, iCloud, and IMAP accounts come through one connector. You don’t set up each one again in Raycast.",
              "**Answers you can check.** When the agent reads a conversation, Terno gives it links that open those emails in Terno.",
              "**Attachments too.** Terno saves the file the agent asks for, such as the PDF on an invoice, on your Mac for it to open.",
              "**Nothing changes by accident.** At **Read only**, the agent has no way to archive, delete, or send through Terno.",
            ],
          },
        ],
      },
      {
        id: "before-you-start",
        heading: "Before you start",
        blocks: [
          {
            type: "p",
            text: "You need [Raycast Agents](https://www.raycast.com/agents), connected to your Claude or ChatGPT subscription. It is a separate download from the Raycast launcher and needs macOS 26 on a Mac with Apple silicon.",
          },
        ],
      },
      {
        id: "install-terno",
        heading: "Step 1: Install Terno",
        blocks: [
          {
            type: "p",
            text: "Already use Terno on this Mac? Go to step 2.",
          },
          {
            type: "ol",
            items: [
              "[Download Terno for Mac](/#download). The free app is enough.",
              "Open the downloaded `.dmg`, drag Terno to your **Applications** folder, and open it from there. The command in step 3 looks for it in that folder.",
              "Add the email accounts you want to ask about: Gmail, Outlook, iCloud, or any IMAP account.",
            ],
          },
          {
            type: "p",
            text: "You have nothing to turn on in Terno. It lets agents on your Mac read your mail, and change nothing, unless you choose otherwise. Leave it open, because the agent reads your mail through the running app.",
          },
        ],
      },
      {
        id: "open-new-connector",
        heading: "Step 2: Open a new connector in Raycast Agents",
        blocks: [
          {
            type: "ol",
            items: [
              "In Raycast Agents, open `Settings → MCP Connectors` and click **Add Connector**.",
              "Click **+** at the top right. Its name is **Add Custom Connector**.",
            ],
          },
          {
            type: "shot",
            name: "raycast-connector",
            narrow: true,
            caption: "The new connector form in Raycast Agents, before you fill it in.",
            callouts: [
              {
                n: 1,
                box: { x: 232, y: 70, w: 308, h: 40 },
                pin: { x: 164, y: 90 },
                tip: { x: 230, y: 90 },
                label: "Name: paste Terno.",
              },
              {
                n: 2,
                box: { x: 431, y: 129, w: 107, h: 36 },
                pin: { x: 362, y: 147 },
                tip: { x: 429, y: 147 },
                label: "Transport: choose Standard Input/Output. The web fields under it are replaced by Command, Arguments, and Environment.",
              },
              {
                n: 3,
                box: { x: 397, y: 597, w: 160, h: 31 },
                pin: { x: 477, y: 560 },
                tip: { x: 477, y: 595 },
                label: "Add Connector: click it when the command is in.",
              },
            ],
          },
        ],
      },
      {
        id: "fill-in-the-form",
        heading: "Step 3: Paste these into the form",
        blocks: [
          { type: "p", text: "In **Name**, paste:" },
          { type: "code", label: "Name", copyable: true, code: "Terno" },
          { type: "p", text: "In **Transport**, choose **Standard Input/Output**. A **Command** field appears. Paste this in it:" },
          { type: "code", label: "Command", copyable: true, code: "/Applications/Terno.app/Contents/Resources/bin/terno-mcp" },
          { type: "p", text: "In **Description**, you can paste this, or leave it empty:" },
          { type: "code", label: "Description (optional)", copyable: true, code: "Search and read my email from all my accounts in Terno" },
          {
            type: "p",
            text: "Leave **Arguments** and **Environment** empty and click **Add Connector**. Terno then shows up under **Installed** in `Settings → MCP Connectors`.",
          },
        ],
      },
      {
        id: "ask-about-your-mail",
        heading: "Step 4: Ask about your mail",
        blocks: [
          {
            type: "p",
            text: "Start a thread, type `@`, and choose **Terno** under **MCP Connectors**. Raycast can also pick it without the `@` when your request is about email. Some requests to try:",
          },
          {
            type: "ul",
            items: [
              "“@Terno Find every invoice from the last 30 days in all my accounts. List the sender, amount, and due date.”",
              "“@Terno What did Priya ask for in her last three emails? Give me a checklist.”",
              "“@Terno Find my flight and hotel for next week and put the times and addresses in one note.”",
              "“@Terno Read the three quotes we got this month, PDFs included, and compare them in a table.”",
              "“@Terno I have a call with Northwind in ten minutes. What did we last agree on, and who owes whom a reply?”",
            ],
          },
          {
            type: "callout",
            title: "If Raycast asks for approval",
            text: "Each Raycast thread has its own permission mode, so it may ask before it uses one of Terno’s tools. **Allow** approves it once. **Always Allow** saves the approval for your other threads too.",
          },
        ],
      },
      {
        id: "what-the-agent-can-do",
        heading: "Choose what the agent can do",
        blocks: [
          {
            type: "p",
            text: "You set the limit in Terno, under `Settings → Agents → What agents can do`. If you already raised it for another agent, Raycast gets the same level. It applies to every agent you connect, whatever Raycast’s own permission mode says.",
          },
          {
            type: "table",
            caption: "What Raycast Agents can do in Terno at each level.",
            headers: ["Level", "What it allows"],
            rows: [
              ["Read only (default)", "Search, read emails and attachments, and list your filters and drafts"],
              ["Read and organize", "Also archive, mark, categorize, move to Trash or Spam, create filters, and write drafts for you to send"],
              ["Read, organize and send", "Also send email, and add mail to categories that forward it"],
            ],
          },
          {
            type: "p",
            text: "Stay on **Read only** until you want more. If you want help with replies, **Read and organize** lets the agent save a draft that you read and send yourself.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does this need Terno Pro?",
        a: "No. Connecting agents is part of the free email app. Raycast Agents uses your own Claude or ChatGPT subscription. The one tool that depends on Terno AI is the list of what needs you, which is empty without Terno Pro, your own AI key, or a local model.",
      },
      {
        q: "Who can see the emails the agent reads?",
        a: "Terno passes them to Raycast Agents on your Mac, and they never go through Terno’s servers. What the agent reads becomes part of your conversation with Claude or ChatGPT, so the terms of the account you use there apply.",
      },
      {
        q: "Why isn’t Terno in Raycast’s list of connectors?",
        a: "Terno isn’t in that list today, so you add it as a custom connector. The steps above take about a minute, and you only do them once.",
      },
      {
        q: "Raycast says it can’t reach my email. What should I check?",
        a: "Open Terno and check that **Allow agents** is on in `Settings → Agents`, then ask again. If Terno isn’t in your Applications folder, move it there, or copy the `command` path shown under **Other apps** on that same page. If you run Terno with a second profile, also copy `TERNO_USER_DATA` and its value from there into **Environment**.",
      },
      {
        q: "Does it work in the Raycast launcher too?",
        a: "Yes, but you set it up separately. Run the **Install MCP Server** command in Raycast, choose **Standard Input/Output**, and paste the same name and command. Raycast’s manual lists MCP in the launcher as a Raycast Pro feature.",
      },
      {
        q: "How do I disconnect it?",
        a: "Uninstall the connector in Raycast’s `Settings → MCP Connectors`. To cut off every agent at once, turn off **Allow agents** in Terno.",
      },
    ],
    related: ["10-ways-to-use-ai-agents-with-email", "safe-read-only-ai-agent-email-access", "connect-claude-code-to-email-mcp"],
  },

  {
    slug: "what-is-local-first-email",
    title: "What Does “Local-First Email” Mean?",
    description: "Plain-English guide to direct computer-to-server syncing, why storing mail locally makes search instant and private, and what crosses the network.",
    cluster: "privacy",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "inbox-atelier",
      caption: "Terno syncs Gmail, Outlook, iCloud, and IMAP directly to SQLite on your computer.",
    },
    tldr: "In a local-first email app, your mail syncs straight between your computer and your own mail servers (Gmail, Outlook, iCloud, or IMAP). None of it passes through the app maker’s servers. Your messages, search index, and drafts live on your disk, so the app stays private and works offline.",
    sections: [
      {
        id: "cloud-proxy-vs-local",
        heading: "Two ways email apps are built",
        blocks: [
          {
            type: "p",
            text: "Many email apps work as a cloud proxy. When you sign in, their servers store your OAuth tokens, copy your emails into their database, index them in the cloud, and stream them to your laptop. That makes push features easier for the vendor, but another company now holds a copy of every message you receive.",
          },
          {
            type: "p",
            text: "A **local-first** email client cuts out that extra server. Your Mac or Linux computer talks straight to Gmail, Microsoft, or your IMAP/SMTP server and keeps a local database on your disk.",
          },
          {
            type: "table",
            caption: "How local-first desktop mail compares to cloud-proxied mail apps.",
            headers: ["Area", "Cloud-proxied email app", "Local-first email app (Terno)"],
            rows: [
              ["Where your mail lives", "Vendor’s cloud database + your mail server", "Your computer + your own mail server (0 Terno servers storing mail)"],
              ["App account required", "Usually requires signing up with the vendor", "No Terno account and no card to use the email app"],
              ["Offline search and triage", "Limited or broken without internet", "Full search, reading, archiving, and queued replies offline"],
              ["Search latency", "Network round-trip per query", "Typical ~0.7 ms backend RPC across 50,000+ messages; ~9 ms p50 to paint"],
            ],
          },
        ],
      },
      {
        id: "what-lives-on-your-computer",
        heading: "What Terno stores on your computer",
        blocks: [
          {
            type: "p",
            text: "Terno stores your synced messages, opened attachments, addresses, drafts, rules, and search index in a local SQLite database on your machine. Your passwords and tokens stay encrypted in your profile, with your operating system holding the key (macOS Keychain or your Linux keyring). On Linux with no keyring running, Electron falls back to a weaker built-in key.",
          },
          {
            type: "shot",
            name: "storage-detail",
            caption: "Settings → Storage shows exactly how much disk space your local mailbox takes on your computer.",
            callouts: [
              {
                n: 1,
                box: { x: 12, y: 10, w: 256, h: 30 },
                pin: { x: 356, y: 25 },
                tip: { x: 270, y: 25 },
                label: "Exact local disk space used on your computer, with nothing copied to a Terno mail server.",
              },
            ],
          },
          {
            type: "p",
            text: "On a warm launch, the Mac app paints your first mail in about **0.5 seconds**. Your inbox is already on disk, so it does not wait on a server.",
          },
        ],
      },
      {
        id: "what-crosses-the-network",
        heading: "What crosses the network and what stays local",
        blocks: [
          {
            type: "p",
            text: "A local-first app still talks to the internet for mail and updates, so every outbound connection should be easy to verify:",
          },
          {
            type: "ul",
            items: [
              "**Mail sync:** connects directly from your computer to your mail servers (Gmail, Outlook, iCloud, or IMAP/SMTP).",
              "**Remote mail images:** blocked by default so tracking pixels cannot report when you opened an email, unless you load them per message or turn them on.",
              "**Website icons, updates, and Pro pricing:** Terno checks for app updates and Pro pricing. It also fetches a company’s favicon straight from its own website (one request per domain, cached locally, never in Spam, and optional in `Settings → Appearance`).",
              "**Terno Pro AI (optional):** with Terno Pro, each AI feature sends only the text it needs to Anthropic, OpenAI, or TypeSafe AI through Terno’s zero-retention relay. Under their API terms, Anthropic, OpenAI, and TypeSafe AI do not train on it. You can also turn off **Use AI with this account** for any account in `Settings → Accounts`.",
              "**Local AI or own keys:** without Pro, point `Settings → AI` at Ollama or LM Studio on your own machine, or add your own Anthropic or OpenAI key. A local model sends no mail to cloud AI unless you separately turn on TypeSafe AI categorization.",
              "**Local MCP agents:** connected tools like Claude Code read through Terno only while Terno is open, starting **Read only**.",
            ],
          },
          {
            type: "p",
            text: "You do not have to take our word for it. Terno is **source-available** under the Business Source License 1.1 (moving to AGPL-3.0 three years after each release). You can read the code on [GitHub](https://github.com/luisiacc/terno) and check our [Privacy policy](/privacy/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "If my mail is stored locally, does my phone still stay in sync?",
        a: "Yes. Every archive, read state, folder move, and sent reply syncs directly with your mail server (Gmail, Outlook, iCloud, or IMAP), so your phone stays in step.",
      },
      {
        q: "Does Terno ask for access to my Google Contacts?",
        a: "No. Terno asks Google only for your profile and Gmail access. Autocomplete works locally from the addresses in your own synced mail.",
      },
      {
        q: "Can I read Terno’s source code?",
        a: "Yes. Terno is source-available on [GitHub](https://github.com/luisiacc/terno) under the Business Source License 1.1. It is free for personal or work email at an organization of any size, and each release moves to GNU AGPL-3.0 after three years.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "search-emails-by-date-sender-attachment", "icloud-mail-imap-smtp-setup"],
  },

  {
    slug: "email-snippets-and-templates-guide",
    title: "How to Use Email Snippets and Templates for Replies You Write Every Week",
    description: "Stop retyping scheduling links, invoice nudges, and onboarding notes. Insert reusable snippets with one shortcut and fill in the person’s name automatically.",
    cluster: "writing",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "shot",
      name: "snippets",
      caption: "Opening Snippets over an inline reply with ⌘; keeps your context in view.",
    },
    tldr: "Save the 5 to 10 replies you write every week as snippets with a `{first_name}` placeholder. In Terno, press `⌘;` inside any reply to search your snippets and insert one in two keystrokes. It is free, works offline, and uses no AI.",
    sections: [
      {
        id: "the-five-replies",
        heading: "Start with the five emails you rewrite every week",
        blocks: [
          {
            type: "p",
            text: "Look at the last thirty emails in your Sent folder. Most people rewrite the same handful of replies every week: booking an intro call, nudging on an invoice, confirming files arrived, sharing an address, or sending out-of-office notes.",
          },
          {
            type: "p",
            text: "Keeping those replies in a separate notes app breaks your train of thought. Keeping them one shortcut away inside the composer turns a 90-second reply into a 3-second one.",
          },
        ],
      },
      {
        id: "insert-with-one-shortcut",
        heading: "Insert a snippet with `⌘;` (name already filled in)",
        blocks: [
          {
            type: "p",
            text: "While writing a reply in Terno, press `⌘;` to open the Snippets picker right over the composer. Type a couple of letters of the snippet name and press `Enter`.",
          },
          {
            type: "shot",
            name: "snippets-detail",
            caption: "Pressing ⌘; opens the Snippets picker with live previews and automatic {first_name} variables.",
            callouts: [
              {
                n: 1,
                box: { x: 62, y: 24, w: 204, h: 28 },
                pin: { x: 318, y: 38 },
                tip: { x: 268, y: 38 },
                label: "Filter by snippet name as you type, with no mouse needed.",
              },
              {
                n: 2,
                box: { x: 318, y: 102, w: 80, h: 26 },
                pin: { x: 472, y: 68 },
                tip: { x: 396, y: 101 },
                label: "{first_name} automatically fills with the person you are replying to.",
              },
              {
                n: 3,
                box: { x: 24, y: 238, w: 170, h: 36 },
                pin: { x: 288, y: 256 },
                tip: { x: 196, y: 256 },
                label: "Create a new snippet right from the picker whenever you catch yourself retyping.",
              },
            ],
          },
        ],
      },
      {
        id: "ready-to-use-templates",
        heading: "Three simple snippets worth saving today",
        blocks: [
          {
            type: "code",
            label: "Intro call",
            copyable: true,
            code: "Thanks, {first_name}. I would love to hear more. Does a 20-minute call on Tuesday or Thursday morning work for you?",
          },
          {
            type: "code",
            label: "Received, thanks",
            copyable: true,
            code: "Got it, thank you {first_name}. I will review this and get back to you by Friday.",
          },
          {
            type: "code",
            label: "Invoice follow-up",
            copyable: true,
            code: "Hi {first_name}, quick check on the invoice from last month. Let me know if you need a fresh PDF or any updated details.",
          },
        ],
      },
      {
        id: "pair-with-keyboard-shortcuts",
        heading: "Pair snippets with everyday keyboard shortcuts",
        blocks: [
          {
            type: "p",
            text: "Snippets feel faster once everyday navigation stays on the keyboard. Press `?` anywhere in Terno to open the full shortcut list, or start with these six:",
          },
          {
            type: "keys",
            items: [
              { keys: ["J", "K"], join: "or", label: "Move down or up through conversations" },
              { keys: ["E"], label: "Archive the current conversation" },
              { keys: ["R"], label: "Reply inline right below the message" },
              { keys: ["⌘", ";"], join: "chord", label: "Insert a reusable snippet" },
              { keys: ["⌘", "K"], join: "chord", label: "Open the command palette for any action" },
              { keys: ["/"], label: "Jump straight to instant search" },
            ],
          },
          {
            type: "shot",
            name: "shortcuts-detail",
            caption: "Press ? at any time in Terno to view the full keyboard shortcuts sheet.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Are snippets included in the free version of Terno?",
        a: "Yes. Snippets, the `⌘K` command palette, and all everyday keyboard shortcuts are part of the free email app on Mac and Linux.",
      },
      {
        q: "What happens if a sender has no display name on their email address?",
        a: "Terno lets you edit the inserted text inline right away before sending, and replies are always composed inline so nothing is lost if you switch conversations.",
      },
    ],
    related: ["track-emails-waiting-for-reply", "archive-all-emails-from-one-sender", "search-emails-by-date-sender-attachment"],
  },

  {
    slug: "icloud-mail-imap-smtp-setup",
    title: "iCloud Mail IMAP and SMTP Settings: Complete Setup Guide (Plus App-Specific Passwords)",
    description: "Verified iCloud Mail IMAP and SMTP hostnames, ports, TLS settings, and steps to generate an Apple app-specific password.",
    cluster: "providers",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "iCloud Mail · Verified Server Settings",
      subtitle: "Works on macOS and Linux with an Apple app-specific password",
      rows: [
        { label: "Incoming (IMAP)", value: "imap.mail.me.com : 993", note: "SSL/TLS" },
        { label: "Outgoing (SMTP)", value: "smtp.mail.me.com : 587", note: "STARTTLS" },
        { label: "Authentication", value: "account.apple.com", note: "16-char app-specific password" },
      ],
    },
    tldr: "To connect iCloud Mail (`@icloud.com`, `@me.com`, or `@mac.com`) to a desktop email app, use `imap.mail.me.com` on port **993** (SSL/TLS) and `smtp.mail.me.com` on port **587** (STARTTLS). Sign in with an **app-specific password** from `account.apple.com`, because Apple rejects your regular Apple Account password.",
    sections: [
      {
        id: "verified-settings",
        heading: "Verified iCloud Mail IMAP and SMTP settings",
        blocks: [
          {
            type: "p",
            text: "Use these exact settings in any standard desktop mail client. If you add an `@icloud.com` or `@me.com` address in Terno, these hosts and ports fill in automatically.",
          },
          {
            type: "table",
            caption: "Official Apple iCloud Mail server settings for third-party email apps.",
            headers: ["Setting", "Incoming (IMAP)", "Outgoing (SMTP)"],
            rows: [
              ["Server hostname", "`imap.mail.me.com`", "`smtp.mail.me.com`"],
              ["Port", "`993`", "`587`"],
              ["Security / Encryption", "SSL/TLS (implicit TLS)", "STARTTLS"],
              ["Username", "Your full Apple email (e.g. `you@icloud.com`)", "Your full Apple email (e.g. `you@icloud.com`)"],
              ["Password", "16-character Apple app-specific password", "The same app-specific password"],
            ],
          },
        ],
      },
      {
        id: "app-specific-password",
        heading: "How to generate an Apple app-specific password",
        blocks: [
          {
            type: "p",
            text: "Apple requires two-factor authentication on your Apple Account and blocks your main password on IMAP and SMTP. Making an app-specific password takes about a minute:",
          },
          {
            type: "ol",
            items: [
              "Sign in at `account.apple.com` with your Apple Account.",
              "Open **Sign-In and Security**, then choose **App-Specific Passwords**.",
              "Click **Generate an app-specific password** and give it a clear label such as `Terno on MacBook`.",
              "Copy the generated 16-character password (`xxxx-xxxx-xxxx-xxxx`) and paste it into your email app’s password field.",
            ],
          },
          {
            type: "callout",
            title: "Using a custom domain with iCloud+?",
            text: "Keep the same `imap.mail.me.com` and `smtp.mail.me.com` servers. Apple checks IMAP and SMTP logins against your primary `@icloud.com` address. Because Terno’s IMAP form uses the account email field as both your login username and sender address, enter your primary `@icloud.com` address during setup.",
          },
        ],
      },
      {
        id: "common-errors",
        heading: "Fixing the three most common iCloud IMAP errors",
        blocks: [
          {
            type: "ul",
            items: [
              "**Authentication failed / invalid credentials:** Paste an app-specific password instead of your regular Apple Account password, and check for extra spaces at the start or end.",
              "**SMTP hangs or times out:** Set the outgoing port to **587** with **STARTTLS**, not port 465 or unencrypted port 25.",
              "**Missing older folders or messages:** Let the first sync finish. If you want older mail available for offline search, widen your sync window in `Settings → Accounts`.",
            ],
          },
        ],
      },
      {
        id: "connect-in-terno",
        heading: "Adding iCloud Mail beside Gmail and Outlook in Terno",
        blocks: [
          {
            type: "p",
            text: "In Terno, click **Add account** in the sidebar, choose IMAP, enter your `@icloud.com` or `@me.com` address and your app-specific password, and confirm. Terno fills in `imap.mail.me.com` (993) and `smtp.mail.me.com` (587) automatically. Mail syncs directly between your computer and Apple’s servers, so your iPhone and iPad stay in step.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does iCloud Mail work with desktop email clients on Linux as well as Mac?",
        a: "Yes. Because iCloud Mail uses standard IMAP (`imap.mail.me.com:993`) and SMTP (`smtp.mail.me.com:587`) with an app-specific password, it works identically on macOS and Linux.",
      },
      {
        q: "Will connecting iCloud Mail to Terno break Mail on my iPhone?",
        a: "No. IMAP syncs every read state, archive, and sent message back to Apple’s servers, so your iPhone, iPad, and any other mail app stay in step.",
      },
      {
        q: "Can I revoke an app-specific password later?",
        a: "Yes. Sign in at `account.apple.com`, open **App-Specific Passwords**, and revoke that single label without affecting your other devices or changing your main Apple password.",
      },
    ],
    related: ["what-is-local-first-email", "search-emails-by-date-sender-attachment", "archive-all-emails-from-one-sender"],
  },
];
