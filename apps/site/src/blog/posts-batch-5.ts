import type { BlogPost } from "./types";

/** Role workflow & Mac/Linux/Themes guides (plan 361, batch 5). */
export const POSTS_BATCH_5: readonly BlogPost[] = [
  {
    slug: "email-workflow-for-software-engineers",
    title: "Handling Email as a Software Engineer: GitHub Alerts, On-Call, and MCP",
    description: "Keep GitHub, CI, and Sentry noise out of your human inbox. Triage with Vim-style keys, match your editor palette, and wire Claude Code or Codex over local MCP.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 6,
    hero: {
      type: "shot",
      name: "palette-nord",
      caption: "Terno with the Nord dark palette, keeping automated dev alerts separate from human threads.",
    },
    tldr: "Send GitHub, CI, and monitoring alerts into separate categories with plain rules so your Inbox holds mail from real people. Use single-key shortcuts (`J`/`K`/`E`) to clear threads fast, and connect Claude Code or Codex over Terno’s local MCP server to pull bug reports straight into your terminal.",
    sections: [
      {
        id: "engineer-inbox-failure-modes",
        heading: "Automated alerts bury real engineering threads",
        blocks: [
          {
            type: "p",
            text: "Most engineering inboxes are 80 percent automated alerts. GitHub review pings, failed CI runs, Dependabot PRs, Sentry spikes, Datadog alerts, and Jira comments pile up fast. When they land next to an RFC question from a staff engineer or an incident note from an SRE, real messages vanish within half an hour.",
          },
          {
            type: "p",
            text: "Turning email notifications off completely backfires later when you need an audit trail or a link to an old incident. A better setup keeps automated mail synced and searchable locally in SQLite while moving it out of your main Inbox on arrival.",
          },
        ],
      },
      {
        id: "filter-rules-for-dev-alerts",
        heading: "Plain filter rules for GitHub, CI, and on-call mail",
        blocks: [
          {
            type: "p",
            text: "Start with four plain rules in Terno, with no AI required. File one message from each sender and press `1` on the similar-mail bar, or add them in `Settings → Filters`:",
          },
          {
            type: "table",
            caption: "Plain filter rules that separate developer alerts from human mail.",
            headers: ["Source", "Match condition", "Action"],
            rows: [
              ["GitHub / GitLab PRs", "`from:notifications@github.com` or `from:gitlab@`", "Move to category **Code Reviews**, skip Inbox"],
              ["CI & deploy logs", "`from:circleci.com,github-actions,vercel.com,cloudflare.com`", "Move to category **Builds**, mark read unless subject has `failed`"],
              ["Error & paging tools", "`from:sentry.io,pagerduty.com,datadoghq.com`", "Move to category **On-Call**; keep starred or Inbox only during on-call week"],
              ["Cloud billing & domains", "`from:aws.amazon.com,stripe.com,registrar`", "Move to category **Infra Receipts**, skip Inbox"],
            ],
          },
          {
            type: "callout",
            title: "Keep direct @mentions visible if you rely on email",
            text: "GitHub uses separate CC addresses (`mention@noreply.github.com` vs `subscribed@noreply.github.com`). Archive `subscribed@` right away, and let `mention@` or `review_requested@` land unread in **Code Reviews**.",
          },
        ],
      },
      {
        id: "search-and-shortcuts",
        heading: "Fast local search and keyboard triage",
        blocks: [
          {
            type: "p",
            text: "Your synced mail sits locally on your Mac or Linux machine, so `/` searches every work and personal account in under a millisecond, even on a flight. Here are two queries engineers use every week:",
          },
          {
            type: "code",
            label: "Find human emails without mailing lists or automated alerts",
            copyable: true,
            code: "is:unread -is:bulk -from:github.com,sentry.io,linear.app",
          },
          {
            type: "code",
            label: "Locate a stack trace, log file, or spec PDF across all folders and archive",
            copyable: true,
            code: "in:all has:attachment log,trace,spec after:30d",
          },
          {
            type: "p",
            text: "A comma (`,`) means *any of* (`OR` is not an operator). `-is:bulk` skips mailing lists, and `in:all` searches every synced folder except Spam and Trash.",
          },
          {
            type: "keys",
            items: [
              { keys: ["J", "K"], join: "or", label: "Move down or up through threads without leaving home row" },
              { keys: ["E"], label: "Archive the selected thread right away" },
              { keys: ["L"], label: "Move to a category (On-Call, Code Reviews, Infra)" },
              { keys: ["⌘", "K"], join: "chord", label: "Open the command palette for any folder, filter, or setting" },
              { keys: ["/"], label: "Jump to instant local search across all accounts" },
            ],
          },
        ],
      },
      {
        id: "engineer-snippets",
        heading: "Two snippets that cut repetitive typing",
        blocks: [
          {
            type: "p",
            text: "Save common technical replies as snippets. Press `⌘;` inside a reply to insert one with `{first_name}` filled in:",
          },
          {
            type: "code",
            label: "Bug triage: asking for minimal repro details",
            copyable: true,
            code: "Hi {first_name}, thanks for flagging this. To reproduce it locally, could you share the exact request ID (or timestamp in UTC) and which browser or OS version you saw it on? Once I have that I will dig into the logs.",
          },
          {
            type: "code",
            label: "Incident follow-up: closing the loop after a deploy",
            copyable: true,
            code: "Hi {first_name}, the fix went out in build [hash] at [time] UTC and error rates have returned to baseline. I will share the short postmortem doc by Friday afternoon.",
          },
        ],
      },
      {
        id: "mcp-and-editor-themes",
        heading: "Wire Claude Code or Codex over local MCP",
        blocks: [
          {
            type: "p",
            text: "Skip copying customer bug threads or vendor error reports into your terminal. Open `Settings → Agents` and click **Add** next to **Claude Code** or **Codex**. Access starts **Read only** by default, so agents can call `search_emails`, `get_thread`, or `wait_for_new_mail` (useful when testing staging emails) without touching your mailbox.",
          },
          {
            type: "shot",
            name: "agents-detail",
            caption: "Settings → Agents connects Claude Code, Codex, and Claude Desktop to your local mailbox in one click, read-only by default.",
          },
          {
            type: "p",
            text: "To match your editor, pick Nord, Dracula, Catppuccin, Gruvbox, Solarized, or Tokyo Night from Terno’s twenty-four contrast-checked color themes. See our [developer color themes guide](/blog/developer-color-themes-email-client/) for previews.",
          },
        ],
      },
      {
        id: "daily-schedule",
        heading: "Three short checks around deep work",
        blocks: [
          {
            type: "ol",
            items: [
              "**9:00 AM (5 min):** Scan Inbox for human messages and check **On-Call** if you hold the pager. Archive cleared threads with `E`, then close the window.",
              "**1:30 PM (5 min):** Do a quick pass after lunch for review questions, vendor replies, and login codes (copied in one click from the row).",
              "**5:00 PM (5 min):** Clear **Code Reviews** noise in bulk, answer any open teammate question, and empty Inbox before shutting down.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does this developer setup require Terno Pro?",
        a: "No. Plain filter rules, archive-similar sweeps, Vim-style shortcuts, snippets, developer themes, and the local MCP server for Claude Code and Codex are all part of the free email app on Mac and Linux.",
      },
      {
        q: "How can an AI coding agent wait for a staging test email without burning tokens?",
        a: "Terno’s MCP server includes `wait_for_new_mail`. It blocks until a matching email arrives or times out, so your agent does not need a polling loop.",
      },
      {
        q: "Can I run Terno on Linux as well as macOS?",
        a: "Yes. Terno ships native `.deb` packages for Ubuntu and Debian and `.rpm` packages for Fedora and RHEL for both x86-64 and arm64.",
      },
    ],
    related: ["connect-claude-code-to-email-mcp", "developer-color-themes-email-client", "essential-email-keyboard-shortcuts"],
  },

  {
    slug: "email-workflow-for-startup-founders",
    title: "Running Five Startup Inboxes Without Dropping a Promise",
    description: "Handle investor updates, customer support, hiring, and personal mail in one desktop app without missed commitments or wrong-address replies.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 6,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-what-matters",
      caption: "What matters gathers overdue commitments, investor and customer questions waiting on your answer, and folds newsletters into one row.",
    },
    tldr: "Put your founder address, `support@`, `billing@`, and personal mail into one desktop inbox where every row shows its account label. Start your morning in **What matters** so overdue promises and real people sit above receipts and SaaS alerts, then check **People** before calls.",
    sections: [
      {
        id: "five-hats-problem",
        heading: "Five browser tabs break down fast",
        blocks: [
          {
            type: "p",
            text: "Most early-stage founders watch four or five addresses at once: personal Gmail, `you@company.com`, `support@`, `billing@`, and maybe a hiring alias. Running them in separate webmail tabs leads to two classic mistakes. Either a customer issue sits unread for two days, or you reply to an investor from a personal address.",
          },
          {
            type: "p",
            text: "Terno syncs every account directly to one local SQLite database on your Mac or Linux laptop. Each row shows a clear account tag, so you know which hat you are wearing before you press `R`.",
          },
        ],
      },
      {
        id: "founder-filter-rules",
        heading: "Four filter rules that clear out routine SaaS mail",
        blocks: [
          {
            type: "table",
            caption: "Plain rules that keep routine SaaS alerts out of a founder’s Inbox.",
            headers: ["Mail type", "Match rule", "Destination"],
            rows: [
              ["Stripe, Mercury, Brex alerts", "`from:stripe.com,mercury.com,brex.com`", "Category **Finance** (leave dispute or failed-payout subjects in Inbox)"],
              ["Weekly SaaS analytics", "`from:posthog.com,mixpanel.com,plausible.io`", "Category **Metrics**, skip Inbox"],
              ["Cold sales pitches", "Archive one and sweep domain when clear, or use **Archive similar**", "Archived; searchable if ever needed"],
              ["Legal & cap table notices", "`from:carta.com,pulley.com,docusign.net`", "Category **Legal & Board**, keep unread"],
            ],
          },
        ],
      },
      {
        id: "what-matters-and-people",
        heading: "Let What matters and People hold your open loops",
        blocks: [
          {
            type: "p",
            text: "Founders make quick promises in passing all day: “I will send the deck tonight,” “Let me introduce you to our CTO tomorrow,” “We will ship a fix by Thursday.” Once you archive a sent thread, those promises disappear unless you copy them into a task list by hand.",
          },
          {
            type: "p",
            text: "With AI turned on, **What matters** puts missed deadlines and your own sent-mail promises at the top. Below them, it lists people waiting on your reply along with how long they have waited. Before an investor check-in or enterprise call, open **People** to see everything open on both sides.",
          },
          {
            type: "shot",
            name: "ai-people",
            caption: "People sorts everyone with an open loop longest waiting first, combining what you owe them, what you promised, and replies they owe you.",
          },
          {
            type: "callout",
            title: "How AI runs for founders (and keeping personal mail out)",
            text: "What matters, promise tracking, Follow-ups, and People come ready in **Terno Pro** (US$11.99/month or US$94.99/year, covering all your accounts). You can also use your own Claude/OpenAI API key or a local Ollama/LM Studio model in `Settings → AI`, and exclude any personal or legal account in `Settings → Accounts`.",
          },
        ],
      },
      {
        id: "founder-snippets-and-search",
        heading: "Snippets and cross-account queries for busy days",
        blocks: [
          {
            type: "code",
            label: "Double opt-in intro request (insert with ⌘;)",
            copyable: true,
            code: "Hi {first_name}, quick check before I connect you two. [Name] is building [short context] and asked for an intro regarding [topic]. Open to a brief email introduction?",
          },
          {
            type: "code",
            label: "Customer bug acknowledgement",
            copyable: true,
            code: "Hi {first_name}, thanks for writing in and sorry for the snag. I am looking into this with the team now and will follow up with an update by [time/day].",
          },
          {
            type: "code",
            label: "Search: find signed docs or decks across every account",
            copyable: true,
            code: "in:all has:attachment safe,deck,agreement,invoice after:90d",
          },
          {
            type: "code",
            label: "Search: unread customer mail without automated alerts",
            copyable: true,
            code: "account:support is:unread -is:bulk",
          },
        ],
      },
      {
        id: "founder-daily-rhythm",
        heading: "A three-block founder email schedule",
        blocks: [
          {
            type: "ol",
            items: [
              "**8:30 AM (15 min):** Open **What matters**. Clear overdue promises, urgent customer replies, and active hiring threads. Press `D` as each item finishes.",
              "**1:00 PM (10 min):** Check **People** for anyone waiting more than 48 hours and send quick nudges using **Follow-ups** drafts.",
              "**5:30 PM (10 min):** Sweep `support@` and **Finance**, archive cleared threads, and queue evening investor replies with Send Later for tomorrow morning.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does one Terno Pro subscription cover all five of my startup and personal accounts?",
        a: "Yes. Terno Pro (US$11.99/month or US$94.99/year) covers every email account you connect on your computer, with no per-account fee.",
      },
      {
        q: "Can I keep a support@ or billing@ inbox synced without flooding my main view?",
        a: "Yes. You can hide secondary accounts from your unified Inbox and check them on their own schedule while keeping them searchable with `/`.",
      },
      {
        q: "Will Terno ever send an automated follow-up to an investor or customer?",
        a: "No. Terno never sends mail on its own. Follow-up buttons open an inline draft for you to edit and send yourself.",
      },
    ],
    related: ["stop-forgetting-to-reply-to-emails", "track-promises-made-in-sent-emails", "manage-multiple-email-accounts-one-place"],
  },

  {
    slug: "email-workflow-for-freelancers",
    title: "Managing Client Email as a Freelancer or Independent Consultant",
    description: "Keep client domains separate without cross-sending, reuse scope and invoice snippets, track quiet proposals, and search contracts offline.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "snippets-detail",
      caption: "Reusable snippets drop scope terms, booking links, or polite invoice checks straight into an inline reply with ⌘;.",
    },
    tldr: "Give each client account its own signature, sort active projects and billing with cross-account categories, and save scope, onboarding, and invoice templates as snippets (`⌘;`). Keep a **Waiting** category (or turn on **Follow-ups**) so sent proposals never fade into Sent mail.",
    sections: [
      {
        id: "freelancer-bottlenecks",
        heading: "Three client domains in one workday",
        blocks: [
          {
            type: "p",
            text: "Independent consultants often juggle three addresses at once: a studio domain (`you@studio.com`), a client-issued Google Workspace or Microsoft 365 login (`contractor@client.com`), and personal mail. That setup creates three easy traps: replying to Client A from Client B’s address, retyping onboarding steps every month, and forgetting to follow up when a proposal goes quiet.",
          },
          {
            type: "p",
            text: "Terno’s free app supports unlimited Gmail, Outlook, iCloud, and IMAP accounts locally. Every thread row shows an account badge, and each account keeps its own signature, so you can work in one window without mixing clients.",
          },
        ],
      },
      {
        id: "categories-and-rules",
        heading: "Categories and rules that span client accounts",
        blocks: [
          {
            type: "table",
            caption: "A simple category layout for independent consultants.",
            headers: ["Category", "What goes in", "Rule or habit"],
            rows: [
              ["**Active Clients**", "Current project approvals, briefs, and deliverables", "Move by dragging or pressing `L` once a client kicks off"],
              ["**Invoices & Tax**", "Stripe, Wise, PayPal, bank wires, and software receipts", "Plain rules on `from:wise.com,stripe.com,paypal.com,quickbooks.com`"],
              ["**Waiting**", "Sent proposals, quotes, and overdue invoices", "Tag on send and review every Tuesday and Friday morning"],
              ["**Leads**", "Inbound inquiries and referral introductions", "Keep in Inbox until scheduled or politely declined"],
            ],
          },
        ],
      },
      {
        id: "freelancer-snippets",
        heading: "Three reusable snippets every freelancer needs",
        blocks: [
          {
            type: "p",
            text: "Press `⌘;` inside any inline reply to insert a snippet with `{first_name}` filled from the recipient:",
          },
          {
            type: "code",
            label: "New inquiry: qualifying scope and timeline",
            copyable: true,
            code: "Hi {first_name}, thanks for reaching out. I have availability starting [date]. To give you a useful estimate, could you share a brief outline of the deliverables, your target launch window, and an approximate budget range?",
          },
          {
            type: "code",
            label: "Proposal check-in (5 days after sending)",
            copyable: true,
            code: "Hi {first_name}, checking in on the proposal I sent over on [day]. Let me know if you want to adjust the scope or walk through any line items on a quick 15-minute call.",
          },
          {
            type: "code",
            label: "Polite invoice reminder (past Net 15 or Net 30)",
            copyable: true,
            code: "Hi {first_name}, quick note that Invoice #[number] for [amount] was due on [date]. I have reattached the PDF here for convenience. Please let me know if accounting needs anything else to process it.",
          },
        ],
      },
      {
        id: "tracking-proposals-and-searching",
        heading: "Catch silent proposals and pull tax records fast",
        blocks: [
          {
            type: "p",
            text: "If you prefer zero AI, checking your **Waiting** category twice a week catches silent clients reliably. Turn on AI (via **Terno Pro**, your own API key, or a local model) and **Follow-ups** watches sent proposals for you. When a thread goes quiet, it comes back with an inline draft ready to edit.",
          },
          {
            type: "shot",
            name: "ai-followups",
            caption: "Optional AI Follow-ups brings unanswered proposals back after a few days with a one-click inline draft button.",
          },
          {
            type: "code",
            label: "Search: pull all Q1 invoices and receipts for your accountant",
            copyable: true,
            code: "in:all has:attachment invoice,receipt after:2026-01-01 before:2026-04-01",
          },
          {
            type: "code",
            label: "Search: find every signed contract across all client accounts",
            copyable: true,
            code: "in:all has:attachment contract,sow,agreement,nda",
          },
          {
            type: "p",
            text: "Your synced archive lives locally in SQLite. You can search past contracts and project briefs offline on trains or in client offices with spotty Wi-Fi.",
          },
        ],
      },
      {
        id: "weekly-freelancer-routine",
        heading: "A light daily and Friday-admin schedule",
        blocks: [
          {
            type: "ol",
            items: [
              "**Daily (9:00 AM & 2:00 PM):** Answer client questions first, archive finished threads with `E`, and get back to billable work.",
              "**Tuesday morning (10 min):** Review **Waiting** (or **Follow-ups**) and nudge open proposals or missing client assets.",
              "**Friday afternoon (15 min):** Open **Invoices & Tax**, confirm payments landed, send next week’s status notes, and clear receipts.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I set a different email signature for my studio address and each client account?",
        a: "Yes. Terno supports separate signatures per account in `Settings → Accounts`, and every row in the unified inbox labels which account received the thread.",
      },
      {
        q: "Do I need Terno Pro to use snippets, categories, and offline search?",
        a: "No. Snippets, unlimited accounts, cross-account categories, plain filter rules, and offline SQLite search are all included in the free email app.",
      },
      {
        q: "What happens when a client offboards me and turns off their contractor account?",
        a: "Removing that account from `Settings → Accounts` clears its local sync data cleanly while leaving your own studio account and categories untouched.",
      },
    ],
    related: ["email-snippets-and-templates-guide", "track-emails-waiting-for-reply", "email-signatures-per-account"],
  },

  {
    slug: "email-workflow-for-recruiters",
    title: "Keeping Candidate Replies Ahead of ATS Alerts for Recruiters",
    description: "Stop candidate replies from getting buried under ATS alerts with plain rules, longest-waiting views, scheduling snippets, and fast search.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "ai-people",
      caption: "People puts candidates and hiring managers with open threads at the top, ordered by who has been waiting the longest.",
    },
    tldr: "Route automated ATS digests and calendar accepts out of your Inbox with plain filter rules so real candidate replies stand out right away. Use `⌘;` snippets with `{first_name}` for interview scheduling, and review waiting candidates longest-first so strong applicants never go cold.",
    sections: [
      {
        id: "recruiting-inbox-trap",
        heading: "Good candidates slip behind ATS noise",
        blocks: [
          {
            type: "p",
            text: "During an active hiring push, automated alerts take over the inbox. Scorecard reminders from Greenhouse, Lever, or Ashby, calendar accepts, LinkedIn pings, and scheduling bounces arrive non-stop. A candidate writing “Tuesday at 2 PM works great” drops below twenty automated notices within an hour.",
          },
          {
            type: "p",
            text: "Separating human replies from ATS alerts is the fastest way to cut candidate wait times.",
          },
        ],
      },
      {
        id: "ats-filter-rules",
        heading: "Plain filter rules for ATS and calendar mail",
        blocks: [
          {
            type: "table",
            caption: "Rules that move recruiting tool alerts out of your candidate inbox.",
            headers: ["Sender group", "Filter condition", "Action"],
            rows: [
              ["ATS automated digests", "`from:no-reply@greenhouse.io,notifications@lever.co,notifications@ashbyhq.com`", "Move to category **ATS Alerts**, skip Inbox"],
              ["Calendar accepts / declines", "`subject:\"Accepted:\",\"Declined:\",\"Tentative:\"`", "Move to category **Calendar**, mark read"],
              ["Job board notifications", "`from:linkedin.com,indeed.com,wellfound.com`", "Move to category **Sourcing**, skip Inbox"],
              ["Agency & vendor outreach", "Archive one and run **Archive similar** by domain", "Keep Inbox clean for direct applicants"],
            ],
          },
        ],
      },
      {
        id: "recruiter-snippets",
        heading: "Snippets that keep candidate replies warm and fast",
        blocks: [
          {
            type: "p",
            text: "Most recruiting messages follow a few repeatable beats. Save them as snippets and press `⌘;` to drop them in with `{first_name}` filled out, then tweak the specific details inline:",
          },
          {
            type: "shot",
            name: "snippets",
            caption: "Opening the snippets picker over an inline reply lets you preview and drop a template in two keystrokes.",
          },
          {
            type: "code",
            label: "Intro call scheduling",
            copyable: true,
            code: "Hi {first_name}, thanks for applying for the [Role] position. I would love to set up a 25-minute intro call to talk through your recent work and share what the team is building. Do any of these times work for you?\n\n- [Day 1, window + time zone]\n- [Day 2, window + time zone]",
          },
          {
            type: "code",
            label: "Quick status check when hiring managers are slow",
            copyable: true,
            code: "Hi {first_name}, quick update so you are not left guessing. The team is finishing up interview debriefs for [Role] this week, and I will have concrete next steps for you by [day].",
          },
          {
            type: "code",
            label: "Clear, respectful pass after an interview",
            copyable: true,
            code: "Hi {first_name}, thank you for taking the time to speak with our team about the [Role] position. We have decided to move forward with another candidate whose experience matches our current roadmap more closely. I appreciate the care you put into the conversations and wish you the best in your search.",
          },
        ],
      },
      {
        id: "search-and-longest-waiting",
        heading: "Find resumes fast and spot silent threads",
        blocks: [
          {
            type: "code",
            label: "Find unread human candidate mail (no ATS or bulk mail)",
            copyable: true,
            code: "is:unread -is:bulk -from:greenhouse.io,lever.co,ashbyhq.com",
          },
          {
            type: "code",
            label: "Search resumes and portfolios received in the last 30 days",
            copyable: true,
            code: "in:all has:attachment resume,cv,portfolio after:30d",
          },
          {
            type: "p",
            text: "With AI turned on (via **Terno Pro**, your own API key, or a local model), **People** puts everyone with an open loop in longest-waiting order. A candidate who wrote three days ago stays visible above this morning’s internal chatter. Without AI, a **Waiting on HM** category reviewed each morning gives you the same check.",
          },
        ],
      },
      {
        id: "daily-recruiting-cadence",
        heading: "Two daily hiring inbox passes",
        blocks: [
          {
            type: "ol",
            items: [
              "**9:00 AM (15 min):** Answer direct candidate replies first using `⌘;` scheduling snippets, then nudge hiring managers who owe feedback.",
              "**2:30 PM (10 min):** Clear **ATS Alerts** and **Sourcing** in one sweep and archive finished interviews with `E`. Use Send Later for after-hours rejections so no candidate gets a pass at 10 PM.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Are candidate snippets and ATS filter rules available in the free version of Terno?",
        a: "Yes. Unlimited snippets with `{first_name}`, plain filter rules, categories, Send Later, and instant offline search are all free on Mac and Linux.",
      },
      {
        q: "How do I avoid sending a candidate update from the wrong recruiting alias?",
        a: "Every conversation row in Terno shows the account badge clearly, and replies default to the account that received the message.",
      },
      {
        q: "Can I keep confidential compensation or HR accounts out of AI features?",
        a: "Yes. Open `Settings → Accounts`, pick the sensitive account, and switch off **Use AI with this account**.",
      },
    ],
    related: ["see-everything-open-with-one-person", "email-snippets-and-templates-guide", "track-emails-waiting-for-reply"],
  },

  {
    slug: "email-workflow-for-product-managers",
    title: "Staying on Top of Stakeholder Email as a Product Manager",
    description: "Read 30-message stakeholder chains faster, track promises made in replies, and verify past product decisions with source-linked Ask your mail.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-summary",
      caption: "A short summary above a long thread highlights the decision, open action item, and deadline before you scroll through thirty replies.",
    },
    tldr: "Route tool alerts (Linear, Jira, Figma, Docs) into categories so your Inbox holds real stakeholder questions. Use thread summaries on long chains, sent-mail promise tracking for “I will check with engineering” replies, and **Ask your mail** (`⇧⌘K`) to verify past decisions with clickable citations.",
    sections: [
      {
        id: "pm-inbox-challenge",
        heading: "Forwarded chains and between-meeting promises",
        blocks: [
          {
            type: "p",
            text: "Product managers sit between engineering, design, sales, support, and leadership. Half the inbox is 20-message forwards starting with “Looping in PM, thoughts?” The other half is automated comment pings from Figma, Google Docs, and Linear.",
          },
          {
            type: "p",
            text: "The second trap is quick promises typed between meetings: “I will check with backend and get back to you Thursday.” Without a reminder, Thursday passes and the stakeholder has to ping you twice.",
          },
        ],
      },
      {
        id: "pm-rules-and-categories",
        heading: "Separate doc comments from stakeholder decisions",
        blocks: [
          {
            type: "table",
            caption: "Plain filter rules that keep tool pings out of a PM’s decision inbox.",
            headers: ["Tool / Source", "Match rule", "Action"],
            rows: [
              ["Google Docs / Notion comments", "`from:comments-noreply@docs.google.com,notify@mail.notion.so`", "Move to category **Doc Comments**, skip Inbox"],
              ["Figma & issue trackers", "`from:figma.com,notifications@linear.app,jira@`", "Move to category **Product Tools**, skip Inbox"],
              ["Customer feedback digests", "`from:intercom.io,zendesk.com,canny.io`", "Move to category **Customer Voice**, review twice a week"],
              ["Launch approvals & legal", "`subject:\"launch review\",\"security review\",\"privacy review\"`", "Keep in Inbox, tag **Approvals**"],
            ],
          },
        ],
      },
      {
        id: "summaries-promises-and-ask",
        heading: "Read long threads faster and verify past decisions",
        blocks: [
          {
            type: "p",
            text: "Open a long stakeholder chain in Terno with AI turned on, and a short summary sits at the top. It lists what was decided, what is still open, and any dates mentioned, while skipping short notes and spam. When you reply with a promise (“I will send the updated timeline Tuesday”), **What matters** logs it for Tuesday automatically.",
          },
          {
            type: "p",
            text: "Two months later, when someone asks why a feature missed Q3, press `⇧⌘K` to open **Ask your mail** and ask in plain English. Terno runs local searches on your computer first, then returns an answer with numbered links to the exact emails so you can check every date before quoting it in a spec.",
          },
          {
            type: "shot",
            name: "ai-ask",
            caption: "Ask your mail combines details across multiple threads and links every fact back to its source message.",
          },
          {
            type: "callout",
            title: "Requires AI (Terno Pro, own key, or local model)",
            text: "Thread summaries, What matters, promise tracking, and Ask your mail come with **Terno Pro** (US$11.99/month or US$94.99/year). You can also use your own Claude/OpenAI key or a local Ollama/LM Studio model in `Settings → AI`.",
          },
        ],
      },
      {
        id: "pm-snippets-and-queries",
        heading: "PM snippets and search queries to keep handy",
        blocks: [
          {
            type: "code",
            label: "Clear scope pushback (insert with ⌘;)",
            copyable: true,
            code: "Hi {first_name}, thanks for raising this. To keep [Current Milestone] on track for [date], I am going to log this for the next planning cycle rather than folding it into this release. Let me know if there is a hard external deadline I missed.",
          },
          {
            type: "code",
            label: "Weekly launch status update",
            copyable: true,
            code: "Hi {first_name}, quick update on [Project]:\n\n- Status: On track for [date]\n- Done this week: [item]\n- Needs a decision: [question + owner]",
          },
          {
            type: "code",
            label: "Search: pull every spec or PRD shared in the last 60 days",
            copyable: true,
            code: "in:all subject:prd,spec,roadmap,launch after:60d",
          },
          {
            type: "code",
            label: "Search: unread stakeholder mail without tool notifications",
            copyable: true,
            code: "is:unread -is:bulk -from:docs.google.com,figma.com,linear.app",
          },
        ],
      },
      {
        id: "pm-daily-cadence",
        heading: "Fitting email between meetings",
        blocks: [
          {
            type: "ol",
            items: [
              "**8:45 AM (15 min):** Open **What matters**. Knock out promises due today and unblock engineering or design questions first.",
              "**12:30 PM (10 min):** Skim **Doc Comments** and **Customer Voice** in one pass. Copy key customer quotes as plain text into your spec.",
              "**4:45 PM (10 min):** Close open loops from afternoon meetings and press `D` on finished items so tomorrow starts clean.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Ask your mail send my entire work mailbox to an AI server?",
        a: "No. Terno turns your question into targeted local SQLite searches on your computer first. It sends only passages from up to 30 matching messages (never Spam or Trash) to write the cited answer.",
      },
      {
        q: "Can I copy an email thread cleanly into a PRD or Linear ticket?",
        a: "Yes. You can copy a conversation as clean plain text without broken HTML tables or triple-nested reply quotes.",
      },
      {
        q: "What if my company restricts cloud AI for sensitive product mail?",
        a: "You can turn AI off per account in `Settings → Accounts`, or point `Settings → AI` at a local model running on your own machine.",
      },
    ],
    related: ["summarize-long-email-threads", "ask-questions-about-your-emails", "track-promises-made-in-sent-emails"],
  },

  {
    slug: "email-workflow-for-lawyers-privacy",
    title: "Private, Local-First Email for Lawyers and Legal Teams",
    description: "Keep client mail off third-party clouds, block tracking pixels by default, turn AI off per account, search matter archives offline, and export clean PDFs.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 6,
    hero: {
      type: "shot",
      name: "storage-detail",
      caption: "Settings → Storage shows your local SQLite mailbox size on your Mac or Linux computer, with no Terno server holding your client mail.",
    },
    tldr: "For privileged client mail, use a local-first app that talks straight to your firm’s mail server, blocks remote tracking images by default, and lets you leave AI off. Pair matter categories with sub-millisecond local search and clean PDF exports for case files.",
    sections: [
      {
        id: "confidentiality-architecture",
        heading: "How your email app’s design affects client confidentiality",
        blocks: [
          {
            type: "p",
            text: "Many modern email apps route your messages and OAuth tokens through the vendor’s cloud servers to run push alerts, search, or snoozing. For lawyers handling M&A drafts, litigation strategy, or sensitive client records, adding an extra third-party mail proxy creates real compliance risk.",
          },
          {
            type: "p",
            text: "Terno is local-first. Your Mac or Linux computer connects straight to Microsoft 365, Google Workspace, or your firm’s IMAP/SMTP server. Messages, addresses, and the search index stay locally in SQLite. Credentials are encrypted using a key held by your macOS Keychain or Linux keyring. Remote images stay blocked by default, so opposing counsel cannot tell when or where you opened a message.",
          },
        ],
      },
      {
        id: "zero-ai-controls",
        heading: "Keeping AI off (or limited to non-client accounts)",
        blocks: [
          {
            type: "p",
            text: "Terno’s core email app is free and runs with zero AI out of the box. You need no Terno account or subscription, and no bytes go to any AI provider. If you turn AI on for a personal or marketing account, you can exclude every firm and client account in `Settings → Accounts`.",
          },
          {
            type: "shot",
            name: "ai-account",
            caption: "Per-account AI switches let you verify that a firm or client account never sends mail to any AI provider.",
          },
          {
            type: "callout",
            title: "Verify every network boundary before onboarding",
            text: "Terno is source-available under the Business Source License 1.1 (moving to AGPL-3.0 after three years). Your firm’s IT or security team can inspect what talks to the network: your mail servers, optional website icons, and only the features you turn on yourself.",
          },
        ],
      },
      {
        id: "matter-categories-and-rules",
        heading: "Matter categories and plain filing rules",
        blocks: [
          {
            type: "table",
            caption: "A clean filing setup for legal teams without cloud automation.",
            headers: ["Category / Rule", "Match pattern", "Purpose"],
            rows: [
              ["Active Matters (e.g. `M-2041 Acme`)", "Manual drag or `L`, or plain rule on matter number in subject", "Keeps every client, opposing counsel, and court email in one view"],
              ["Court & ECF notices", "`from:ecf.,courts.gov,pacer.gov`", "Files automated docket notices while keeping unread for daily review"],
              ["CLE, Bar & newsletters", "Archive one and press `1` to sweep sender + future mail", "Stops non-billable mail from crowding urgent client deadlines"],
              ["Time & billing", "`from:clio.com,bill.com,accounting@firm`", "Category **Firm Admin**, skip Inbox"],
            ],
          },
        ],
      },
      {
        id: "legal-search-and-pdf",
        heading: "Instant multi-year search and clean PDF exports for case files",
        blocks: [
          {
            type: "p",
            text: "During a call or deposition prep, waiting ten seconds for webmail search breaks your train of thought. Across 50,000+ synced messages, Terno’s local SQLite search replies in under a millisecond as you type, even offline in a courthouse:",
          },
          {
            type: "code",
            label: "Find every redline or executed agreement from opposing counsel",
            copyable: true,
            code: "in:all from:counsel-firm.com has:attachment redline,executed,amendment",
          },
          {
            type: "code",
            label: "Pull emails on a matter within an exact date range",
            copyable: true,
            code: "in:all \"Matter 2041\" after:2026-01-01 before:2026-04-01",
          },
          {
            type: "p",
            text: "When you need to save a thread to a document management system or exhibit binder, use Terno’s clean print-to-PDF export (see our [clean PDF email guide](/blog/save-print-email-as-clean-pdf/)). It keeps clear headers and readable type without clipped HTML tables. Press `⌘F` inside a long thread to jump right to a clause or date.",
          },
        ],
      },
      {
        id: "legal-snippets",
        heading: "Two concise snippets for everyday client email",
        blocks: [
          {
            type: "code",
            label: "Confirming receipt of executed documents",
            copyable: true,
            code: "Hi {first_name}, confirming receipt of the executed copy. We have logged it to the matter file and will follow up with the next step by [day/time].",
          },
          {
            type: "code",
            label: "Setting clear turnaround times on a contract review",
            copyable: true,
            code: "Hi {first_name}, received, thank you. I have placed the draft in our review queue and plan to return comments by [day] at [time] [time zone]. Let me know if the closing schedule moves earlier.",
          },
        ],
      },
      {
        id: "daily-legal-routine",
        heading: "Three daily filing checkpoints",
        blocks: [
          {
            type: "ol",
            items: [
              "**8:30 AM (10 min):** Check **Court & ECF notices** first, put filing deadlines on your calendar right away, then read urgent client replies.",
              "**12:30 PM (10 min):** File morning messages into active matter categories with `L` so nothing sits unlabeled.",
              "**5:30 PM (10 min):** Export executed threads to PDF for your DMS, check raw headers (`Show original`) on any unexpected wire instructions, and close mail.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno store copies of my firm’s emails or OAuth tokens on Terno servers?",
        a: "No. Your computer connects straight to your firm’s mail servers (Microsoft 365, Google Workspace, or IMAP). Synced mail and the search index stay in a local database in your user profile. Passwords, OAuth tokens, and AI keys are stored encrypted using a key held by your macOS Keychain or Linux keyring.",
      },
      {
        q: "Can my firm use the free Terno email app for commercial legal work?",
        a: "Yes. Terno’s desktop email app is free for personal or work use at an organization of any size, with no account or card required.",
      },
      {
        q: "How does Terno protect against email open-tracking pixels?",
        a: "Remote images are blocked by default across every message. You can load images on one trusted email with a single click without exposing the rest of your inbox.",
      },
    ],
    related: ["what-is-local-first-email", "ai-per-account-email-settings", "save-print-email-as-clean-pdf"],
  },

  {
    slug: "email-workflow-for-sales-and-account-executives",
    title: "Keeping Deals Moving in Email for Account Executives",
    description: "Catch silent prospects with automatic follow-ups, prep before calls in People view, reuse crisp recap snippets, and time replies for your buyer’s morning.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-followups",
      caption: "Follow-ups brings quiet prospect threads back after a few days with a one-click button to open an inline nudge.",
    },
    tldr: "Keep CRM notifications and internal alerts out of your Inbox with plain filter rules, then let **Follow-ups** watch every sent proposal or question. Check **People** two minutes before a call to see every open item on both sides, and use **Send Later** so replies land at 9:00 AM in the buyer’s time zone.",
    sections: [
      {
        id: "sales-inbox-leaks",
        heading: "Mid-funnel deals stall in the Sent folder",
        blocks: [
          {
            type: "p",
            text: "Account executives rarely lose a deal by forgetting a big quarter-end negotiation. Deals leak in the middle of the funnel. A champion asks a security question you promised to answer by Friday, or a pricing email sits quiet for six days during back-to-back demos.",
          },
          {
            type: "p",
            text: "Manually BCC-ing a CRM or scanning your Sent folder every Friday eats up time and still misses half the threads during a busy week.",
          },
        ],
      },
      {
        id: "sales-filter-rules",
        heading: "Filter rules that keep buyer replies front and center",
        blocks: [
          {
            type: "table",
            caption: "Plain rules that separate sales tools from real prospect replies.",
            headers: ["Source", "Match rule", "Action"],
            rows: [
              ["CRM & Gong / Chorus digests", "`from:salesforce.com,hubspot.com,gong.io`", "Move to category **CRM Alerts**, skip Inbox"],
              ["DocuSign / PandaDoc status", "`from:docusign.net,pandadoc.com`", "Category **Contracts**; keep `Completed` or `Action Required` unread"],
              ["Calendar invites & updates", "`subject:\"Accepted:\",\"Updated invitation:\"`", "Move to category **Calendar**, mark read"],
              ["Marketing blasts & newsletters", "Archive one and press `1` to sweep sender + future mail", "Archived out of active selling view"],
            ],
          },
        ],
      },
      {
        id: "followups-and-people-prep",
        heading: "Automatic follow-ups and 60-second pre-call prep",
        blocks: [
          {
            type: "p",
            text: "With AI turned on in Terno (through **Terno Pro**, your own API key, or a local model), you can archive a sent proposal right after hitting Send. If the prospect stays quiet for a few days, **Follow-ups** brings the thread back with an inline **Write a follow-up** button. You review and send it yourself, and Terno never emails a buyer on its own.",
          },
          {
            type: "p",
            text: "Two minutes before a discovery or renewal call, open **People** and click the prospect’s name. You see what you promised, what they asked, and which threads are still open across every account you use.",
          },
          {
            type: "shot",
            name: "ai-people",
            caption: "People puts every open ask, promise, and unanswered thread with a prospect right beside their conversation history.",
          },
        ],
      },
      {
        id: "sales-snippets-and-queries",
        heading: "High-reply snippets and quick deal searches",
        blocks: [
          {
            type: "p",
            text: "Save short, plain-spoken templates as snippets (`⌘;` fills `{first_name}` for you). Pair them with **Send Later** when writing recaps at night so they land at 8:45 AM in your buyer’s time zone:",
          },
          {
            type: "code",
            label: "Post-discovery recap",
            copyable: true,
            code: "Hi {first_name}, good speaking today. Here is a quick recap of what we covered:\n\n- Goal: [primary outcome]\n- Next step: [owner + date]\n- Open item on my side: [document or answer I am sending by day]\n\nLet me know if I missed anything.",
          },
          {
            type: "code",
            label: "Crisp 5-day follow-up (no empty filler)",
            copyable: true,
            code: "Hi {first_name}, quick check on the pricing breakdown from [day]. Is this still on track for your [month] timeline, or did priorities shift?",
          },
          {
            type: "code",
            label: "Search: pull every active proposal, MSA, or order form",
            copyable: true,
            code: "in:all has:attachment proposal,msa,order,quote after:60d",
          },
          {
            type: "code",
            label: "Search: unread prospect mail without bulk lists or CRM pings",
            copyable: true,
            code: "is:unread -is:bulk -from:salesforce.com,hubspot.com,gong.io",
          },
        ],
      },
      {
        id: "ae-daily-cadence",
        heading: "A daily schedule that protects demo blocks",
        blocks: [
          {
            type: "ol",
            items: [
              "**8:30 AM (20 min):** Open **What matters** and **Follow-ups**. Answer active buyers first, then send quick, personal nudges on quiet threads.",
              "**Between calls (2 min each):** Check **People** for the next buyer’s open promises, and send post-call recaps inline with `⌘;` while notes are fresh.",
              "**5:00 PM (15 min):** Clear **Contracts** and **CRM Alerts**, queue next-morning outreach with Send Later, and leave Inbox clean.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno ever email a prospect automatically without my approval?",
        a: "No. Terno never sends mail on its own. Follow-ups and drafted replies always open inline so you can check every number, name, and date before pressing Send.",
      },
      {
        q: "Does Terno add tracking pixels to my sales emails?",
        a: "No. Terno never inserts hidden tracking pixels into outgoing mail and blocks remote tracking pixels on incoming mail by default.",
      },
      {
        q: "How much does Terno Pro cost for Follow-ups and People?",
        a: "Terno Pro is US$11.99/month or US$94.99/year and covers all your accounts. You can also bring your own Claude/OpenAI key or local Ollama/LM Studio model in `Settings → AI`.",
      },
    ],
    related: ["track-emails-waiting-for-reply", "see-everything-open-with-one-person", "schedule-email-send-later"],
  },

  {
    slug: "email-workflow-for-designers-and-agencies",
    title: "Organizing Client Projects and Proofs for Designers and Agencies",
    description: "Run client accounts in a clean typographic workspace, route Figma and vendor noise into categories, find attachments fast, and keep revision rounds on track.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "inbox-atelier",
      caption: "Terno’s Atelier design gives studio and agency email a clean typographic layout with clear per-row account badges.",
    },
    tldr: "Put your studio address and client accounts into one desktop inbox styled in **Atelier** or **Graphite**. Route Figma and vendor alerts out of your human list, and file each client into a cross-account category so briefs, sign-offs, and PDFs stay one keystroke away.",
    sections: [
      {
        id: "studio-inbox-friction",
        heading: "Cluttered webmail breaks visual focus",
        blocks: [
          {
            type: "p",
            text: "Designers and small studios switch all day between visual work and client threads. Opening a crowded browser tab full of Figma comment pings, font-foundry promos, stock-photo receipts, and four client accounts drains focus before you even open the brief.",
          },
          {
            type: "p",
            text: "Terno keeps layout separate from color. Pair editorial **Atelier** or neutral **Graphite** with any of twenty-four WCAG AA-checked themes and any installed system font, so your inbox reads like a clean workspace instead of an ad portal.",
          },
        ],
      },
      {
        id: "agency-categories-and-rules",
        heading: "Cross-account categories and rules for studio mail",
        blocks: [
          {
            type: "p",
            text: "When one client writes to `studio@` and another uses a separate client login, per-account folders split your project history. Cross-account categories in Terno hold every message for a client or project together:",
          },
          {
            type: "shot",
            name: "filed-detail",
            caption: "Filing one recurring sender into a category immediately offers to file every matching thread and future mail in one step.",
          },
          {
            type: "table",
            caption: "Practical categories and plain filter rules for design studios.",
            headers: ["Category", "Rule / Match", "Why it helps"],
            rows: [
              ["Client projects (e.g. `Client · Northwind`)", "Drag threads in or press `L` (moves cleanly to one home per thread)", "Keeps feedback, print specs, and approvals together across accounts"],
              ["**Design Tools**", "`from:figma.com,framer.com,adobe.com,linear.app`", "Stops 40 comment alerts from burying a client sign-off"],
              ["**Assets & Licenses**", "`from:myfonts.com,fontspring.com,pangrampangram.com,gumroad.com`", "Keeps font licenses and stock receipts searchable without inbox clutter"],
              ["**Print & Vendors**", "`from:printerdomain.com,fedex.com,ups.com`", "Tracks proof deliveries and paper samples in one place"],
            ],
          },
        ],
      },
      {
        id: "studio-snippets-and-search",
        heading: "Snippets for revision rounds and fast asset search",
        blocks: [
          {
            type: "code",
            label: "Sharing a review round with clear feedback expectations",
            copyable: true,
            code: "Hi {first_name}, Round [number] for [Project] is ready here: [link]. To keep us on schedule for [delivery date], please share consolidated feedback in one reply by [day] at [time].",
          },
          {
            type: "code",
            label: "Polite note on an out-of-scope addition",
            copyable: true,
            code: "Hi {first_name}, happy to explore that direction. Since it sits outside the two revision rounds in our current scope, I can add it as a quick [hours/fee] add-on and deliver it by [day]. Let me know if you want me to go ahead.",
          },
          {
            type: "code",
            label: "Search: find brand guides, PDFs, SVGs, or zipped assets offline",
            copyable: true,
            code: "in:all has:attachment pdf,svg,zip,brand,spec after:180d",
          },
          {
            type: "code",
            label: "Search: unread client replies without design-tool alerts",
            copyable: true,
            code: "is:unread -is:bulk -from:figma.com,adobe.com,linear.app",
          },
        ],
      },
      {
        id: "studio-daily-rhythm",
        heading: "Two daily mail windows around studio work",
        blocks: [
          {
            type: "ol",
            items: [
              "**9:30 AM (15 min):** Answer client approvals and vendor proofs, file each settled thread into its client category with `L`, then quit or minimize mail.",
              "**4:00 PM (15 min):** Send end-of-day review links using `⌘;` snippets, clear **Design Tools** in bulk, and set a reminder on any thread waiting for client feedback.",
            ],
          },
          {
            type: "p",
            text: "For automatic tracking of revision promises (“I will send the print-ready PDF Thursday”), turn on optional AI. **What matters** and **Follow-ups** work with **Terno Pro**, your own API key, or a local model.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno let me pick my own installed font for the interface and reading view?",
        a: "Yes. Beyond Terno’s six built-in designs (including Atelier’s serif titles and Graphite’s neutral hairlines), you can choose any font installed on your Mac or Linux system.",
      },
      {
        q: "How do I view an HTML client proof or brand email in its original light colors while using dark mode?",
        a: "Terno adapts HTML mail cleanly for dark mode without inverting photos, and gives you a one-click toggle on any message to inspect the original light rendering.",
      },
      {
        q: "Are multiple client accounts and Atelier/Graphite designs free?",
        a: "Yes. Unlimited accounts, all six designs, all twenty-four color themes, snippets, and local search are part of the free email app.",
      },
    ],
    related: ["email-client-layout-density-typography", "organize-email-categories-multiple-accounts", "manage-multiple-email-accounts-one-place"],
  },

  {
    slug: "email-workflow-for-executives",
    title: "Handling High-Volume Email in Two Passes for Executives",
    description: "Check email twice a day from a short list of decisions put first, fold 30+ newsletters into one digest, and send crisp replies in seconds.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    requiresAi: true,
    hero: {
      type: "shot",
      name: "ai-digest",
      caption: "Today’s newsletters fold into one scannable page with a single line per issue and one button to archive them all.",
    },
    tldr: "Set **What matters** as the screen Terno opens on so missed deadlines, leadership asks, and your own promises sit at the top. Fold industry newsletters into a single daily digest row, and use inline AI reply drafts or short delegation snippets to clear decisions in two 20-minute passes.",
    sections: [
      {
        id: "executive-inbox-reality",
        heading: "Chronological lists bury five key decisions",
        blocks: [
          {
            type: "p",
            text: "Executives and Chiefs of Staff routinely get 150 to 300 messages a day. Most are CC’d status threads, 30+ market and investor newsletters, travel bookings, and calendar updates. Buried among them are five high-stakes decisions blocking teams until you reply. Reading top to bottom turns twenty minutes into ninety.",
          },
          {
            type: "p",
            text: "You do not need to read every email. You need to see the handful of decisions waiting on your call, act cleanly, and close the app.",
          },
        ],
      },
      {
        id: "open-on-what-matters",
        heading: "Open straight to decisions and fold newsletters",
        blocks: [
          {
            type: "p",
            text: "Set **What matters** as your opening screen in Terno. Overdue items sit at the top, followed by requests due today and people waiting on your reply. Routine newsletters collapse into one digest row at the bottom. Skim one line per issue, open the one or two worth reading, and archive the rest in a single click.",
          },
          {
            type: "p",
            text: "When a message asks for a clear call (“Approve Option A or Option B”, “Push launch to Monday or cut scope”), Terno’s inline reply draft lays out direct choices in your voice. You pick, edit, and send.",
          },
          {
            type: "shot",
            name: "ai-reply",
            caption: "An inline reply ready under the conversation presents direct choices when a decision needs your call. Nothing sends without you.",
          },
          {
            type: "callout",
            title: "Executive privacy and AI governance",
            text: "Your mailbox stays on your Mac or Linux computer, never on a Terno cloud server. With **Terno Pro** (US$11.99/month or US$94.99/year), AI requests go through a zero-retention relay under API non-training terms. You can also use your company’s Claude/OpenAI key or a local Ollama/LM Studio model in `Settings → AI`, and exclude board or personal accounts in `Settings → Accounts`.",
          },
        ],
      },
      {
        id: "executive-filter-rules",
        heading: "Plain filter rules for CC loops and travel logistics",
        blocks: [
          {
            type: "table",
            caption: "Simple rules that keep operational updates out of the decision list.",
            headers: ["Mail stream", "Rule / Setup", "Action"],
            rows: [
              ["Calendar responses", "`subject:\"Accepted:\",\"Declined:\",\"Tentative:\"`", "Move to category **Calendar**, mark read"],
              ["Travel & itineraries", "`from:united.com,delta.com,aa.com,tripit.com,airbnb.com`", "Move to category **Travel**, pin active trip"],
              ["Automated BI reports", "`from:looker.com,tableau.com,snowflake.com`", "Category **Reports**, review Monday morning"],
              ["Board & legal counsel", "Keep in Inbox + **What matters**", "Always shows up first; never auto-archived"],
            ],
          },
        ],
      },
      {
        id: "executive-snippets-and-queries",
        heading: "Short delegation snippets and fast executive searches",
        blocks: [
          {
            type: "code",
            label: "Clean handoff to Chief of Staff or functional owner (⌘;)",
            copyable: true,
            code: "Hi {first_name}, looping in [Owner] to take this forward. They have full context and will follow up with next steps by [day].",
          },
          {
            type: "code",
            label: "Crisp decision sign-off",
            copyable: true,
            code: "Hi {first_name}, approved. Go ahead with Option [A/B], and please share a quick note once it is live.",
          },
          {
            type: "code",
            label: "Search: unread direct messages skipping newsletters and bulk alerts",
            copyable: true,
            code: "is:unread -is:bulk in:inbox",
          },
          {
            type: "code",
            label: "Search: pull board decks or quarterly financials across accounts",
            copyable: true,
            code: "in:all has:attachment board,q1,q2,q3,q4,budget after:180d",
          },
          {
            type: "keys",
            items: [
              { keys: ["J", "K"], join: "or", label: "Step through What matters items" },
              { keys: ["D"], label: "Mark an item Done once handled" },
              { keys: ["R"], label: "Reply inline directly beneath the message" },
              { keys: ["E"], label: "Archive cleared threads out of Inbox" },
            ],
          },
        ],
      },
      {
        id: "executive-two-window-schedule",
        heading: "The two-window daily schedule",
        blocks: [
          {
            type: "ol",
            items: [
              "**8:15 AM (20 min):** Open **What matters**. Make pending decisions, delegate with `⌘;`, press `D` as each item clears, then skim the one-page newsletter digest.",
              "**4:15 PM (15 min):** Check **People** for anyone waiting more than two days, clear urgent asks, and schedule non-urgent notes with Send Later so teams do not get late-night pings.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can a Chief of Staff and an Executive keep separate accounts organized cleanly?",
        a: "Yes. Terno supports unlimited accounts in one desktop app, with clear per-row account badges, per-account signatures, and the option to hide secondary or shared accounts from the main unified Inbox.",
      },
      {
        q: "Does marking an item Done in What matters delete the email from my server?",
        a: "No. Pressing `D` moves the item down to Earlier inside What matters while leaving your underlying server folders and Archive intact.",
      },
      {
        q: "Can I turn off AI on a confidential personal or board account while keeping it on my main inbox?",
        a: "Yes. Open `Settings → Accounts`, pick the account, and toggle off **Use AI with this account** and **Show in “What matters”**.",
      },
    ],
    related: ["daily-newsletter-digest-email", "stop-forgetting-to-reply-to-emails", "ai-email-replies-in-your-voice"],
  },

  {
    slug: "email-workflow-for-adhd",
    title: "A Low-Clutter Email Setup for ADHD and Distractible Brains",
    description: "Strip your list down to sender and subject, sweep recurring promos in one pass, turn reminders into a safety net, and break inbox paralysis.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Low-Distraction Inbox Setup",
      subtitle: "Four built-in Terno settings that cut visual noise before you read a single email",
      rows: [
        { label: "Preview lines", value: "0 lines", note: "Show only sender and subject until you choose to open" },
        { label: "Animation speed", value: "0 ms", note: "Turn UI motion completely off (0 / 50 / 75 / 100 ms)" },
        { label: "Noise sweeps", value: "E → 1", note: "Archive one recurring promo, sweep past + future mail in one key" },
        { label: "Out-of-sight safety", value: "Remind me", note: "Snooze non-urgent threads so they return right when you can act" },
      ],
    },
    tldr: "Cut visual overload first: set preview lines to `0`, turn animations to `0 ms`, and sweep store promos out with one-key rules. Replace “mark as unread” habits with **Remind me** (free) or an optional one-line **What matters** list so out of sight never means forgotten.",
    sections: [
      {
        id: "why-inboxes-trigger-overload",
        heading: "Visual noise triggers inbox avoidance",
        blocks: [
          {
            type: "p",
            text: "Opening an inbox with 47 unread messages, three lines of preview text per row, and a mix of bank alerts, overdue bills, and friendly notes hits your attention from every side. You skim five subjects, feel guilty about one you meant to answer last Tuesday, open another tab to escape, and close mail without replying to anyone.",
          },
          {
            type: "p",
            text: "A workable ADHD email setup makes two changes: strip visual clutter before you start, and keep every triage choice fast and simple.",
          },
        ],
      },
      {
        id: "four-visual-settings",
        heading: "Four visual settings to change on day one",
        blocks: [
          {
            type: "ul",
            items: [
              "**Set preview lines to 0:** Reading half a sentence from twenty different emails pulls your brain into twenty half-started tasks. Sender plus subject alone is far easier to scan.",
              "**Turn motion down to 0 ms:** Set animation timing to `0`, `50`, `75`, or `100 ms` (Terno also follows your system reduced-motion setting). Zero motion removes sliding distractions while you triage.",
              "**Pick a quiet, high-contrast theme:** All twenty-four themes in Terno pass WCAG AA contrast checks. Neutral **Graphite** or warm **Lumen** stays easy to read without visual noise.",
              "**Hide secondary accounts from the main list:** If a billing or side-project inbox adds background static, keep it synced and searchable without mixing it into your main Inbox.",
            ],
          },
        ],
      },
      {
        id: "one-pass-noise-removal",
        heading: "Clear recurring clutter without a giant folder tree",
        blocks: [
          {
            type: "p",
            text: "Complicated 30-folder setups rarely survive past week two. Instead, archive one store promo or automated notice (`E`) and press `1` when the similar-mail bar offers to archive past and future mail from that sender. If you over-sweep, press `Z` right away. One undo brings the batch back and removes the rule.",
          },
          {
            type: "shot",
            name: "triage-detail",
            caption: "Filing or archiving one recurring sender lets you clear every past copy and route future ones automatically with a single key.",
          },
          {
            type: "table",
            caption: "A three-bucket system simple enough to keep using on low-energy days.",
            headers: ["Bucket", "Shortcut / Tool", "When to use it"],
            rows: [
              ["Done / Receipt", "`E` (Archive)", "Anything you read or do not need to act on. Stays searchable locally in under 1 ms"],
              ["Later, not today", "**Remind me** (Snooze)", "Boarding passes, bills due Friday, or replies you need focus for tomorrow morning"],
              ["Needs 2 minutes now", "`R` (Inline reply)", "Quick answers you can finish right inside the thread without opening a popup modal"],
            ],
          },
        ],
      },
      {
        id: "snippets-for-stuck-replies",
        heading: "Two simple snippets for breaking reply paralysis",
        blocks: [
          {
            type: "p",
            text: "Half of inbox avoidance comes from feeling like you owe a long apology for replying late. Save two short, neutral templates (`⌘;` inserts them with `{first_name}` filled in) so you never stare at a blank reply box:",
          },
          {
            type: "code",
            label: "Buying breathing room without ghosting",
            copyable: true,
            code: "Hi {first_name}, got this, thank you. I need a little focus time to give you a proper answer, so I have set a reminder to reply on [day].",
          },
          {
            type: "code",
            label: "Answering a late thread without over-apologizing",
            copyable: true,
            code: "Hi {first_name}, thanks for your patience while I got back to this. Here is where things stand:\n\n- [Direct answer]\n- [Next step]",
          },
          {
            type: "code",
            label: "Search: show only unread messages from real people this week",
            copyable: true,
            code: "is:unread -is:bulk after:7d",
          },
          {
            type: "code",
            label: "Search: pull every starred thread across folders and archive",
            copyable: true,
            code: "is:starred in:all",
          },
        ],
      },
      {
        id: "timer-routine-and-optional-ai",
        heading: "A 10-minute timed habit (and where optional AI helps)",
        blocks: [
          {
            type: "ol",
            items: [
              "**Set a visible 10-minute timer once a day.** Open your Inbox (or run `is:unread -is:bulk after:7d` to hide newsletters right away).",
              "**Touch each email once:** archive (`E`), set **Remind me** for a day you have energy, or type a two-line reply inline (`R`).",
              "**Stop when the timer ends.** Leaving mail closed the rest of the day prevents task-switching spirals.",
            ],
          },
          {
            type: "callout",
            title: "Optional AI for one-line task lists",
            text: "Everything above (`0` preview lines, `0 ms` motion, archive-similar sweeps, inline replies, snippets, and Remind me) is free in Terno. If turning long paragraphs into clear tasks is the hardest part, optional AI powers **What matters**. It works with **Terno Pro** (US$11.99/month or US$94.99/year), your own API key, or a local Ollama/LM Studio model. Incoming asks and sent promises become one plain line each that you clear with `D`.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno let me hide message preview snippets completely?",
        a: "Yes. You can set preview lines down to `0` lines in Settings so your list shows only sender, subject, and time.",
      },
      {
        q: "What if I start writing a reply and get distracted halfway through?",
        a: "Composing in Terno happens inline inside the conversation and autosaves locally as you type. Switching threads or closing the window never loses your draft.",
      },
      {
        q: "Can I use Terno without notifications popping up all day?",
        a: "Yes. You can mute notifications globally or per account so email stays a place you visit on purpose instead of an interruption.",
      },
    ],
    related: ["snooze-email-set-reminder", "email-client-layout-density-typography", "clean-up-crowded-email-inbox"],
  },

  {
    slug: "email-workflow-for-indie-hackers",
    title: "Running Support and Billing Mail as a Solo SaaS Maker",
    description: "Run support@, billing@, and personal mail in one free desktop app with quick support snippets, one-click 2FA copy, and local MCP hooks for Claude Code.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "unified-detail",
      caption: "Support, billing, product, and personal mailboxes side by side in one unified list with clear account badges.",
    },
    tldr: "Put `support@`, `billing@`, custom-domain aliases, and personal mail into one free local desktop inbox with no per-seat helpdesk bill. Filter payment and server alerts into categories, answer repeat questions with `⌘;` snippets, copy 2FA codes from the row, and link Claude Code over local MCP to inspect bug reports while coding.",
    sections: [
      {
        id: "solo-maker-stack",
        heading: "Skip the $50/month helpdesk on day one",
        blocks: [
          {
            type: "p",
            text: "When you ship a solo SaaS product, you are developer, support agent, billing clerk, and marketer at once. Paying US$50 a month for a separate ticket dashboard while watching three Gmail or Fastmail tabs adds extra clicks and splits customer mail away from the rest of your inbox.",
          },
          {
            type: "p",
            text: "Terno’s desktop email app is free for personal or work use at an organization of any size, with unlimited accounts and no sign-up. Bring `support@yourapp.com`, `billing@yourapp.com`, and personal mail into one fast local window.",
          },
        ],
      },
      {
        id: "maker-filter-rules",
        heading: "Filter rules for Stripe, cloud alerts, and signups",
        blocks: [
          {
            type: "table",
            caption: "Plain rules that keep automated SaaS pings separate from real paying users.",
            headers: ["Source", "Match rule", "Action"],
            rows: [
              ["Stripe / Paddle / Lemon Squeezy", "`from:stripe.com,paddle.com,lemonsqueezy.com`", "Move to category **Revenue**, keep dispute or refund alerts in Inbox"],
              ["Hosting & uptime monitors", "`from:cloudflare.com,fly.io,render.com,hetzner.com,betterstack.com`", "Category **Infra**; keep `down` or `failed` subjects unread"],
              ["New signup notifications", "`subject:\"New user signed up\",\"New trial\"`", "Move to category **Signups**, skip Inbox so you review once a day"],
              ["Cold SEO / link-exchange spam", "Archive one and sweep domain with `1`", "Clears repeat cold outreach permanently"],
            ],
          },
        ],
      },
      {
        id: "2fa-codes-and-snippets",
        heading: "One-click 2FA codes and three support snippets",
        blocks: [
          {
            type: "p",
            text: "Running a solo product means signing into Stripe, Cloudflare, Apple Developer, AWS, and domain registrars all week. When a fresh 6-digit login code lands in any connected account, Terno shows a copy pill right on the list row (for up to two hours). Click once, paste, and stay in your terminal or browser.",
          },
          {
            type: "shot",
            name: "code-detail",
            caption: "One-click verification code copy directly on the inbox row across every connected account.",
          },
          {
            type: "code",
            label: "Support: quick bug report reply (insert with ⌘;)",
            copyable: true,
            code: "Hi {first_name}, thanks for writing in and sorry you hit this. I checked your account and am looking into the cause now. Could you confirm which browser or OS version you were on when it happened? I will reply as soon as the fix is live.",
          },
          {
            type: "code",
            label: "Billing: clean refund confirmation",
            copyable: true,
            code: "Hi {first_name}, no problem at all. I have canceled the subscription and issued a full refund for the recent charge. It usually shows back on your statement within 5 to 7 business days. Thanks for giving [Product] a try.",
          },
          {
            type: "code",
            label: "Feature request: honest reply without false promises",
            copyable: true,
            code: "Hi {first_name}, appreciate you sharing how you use [Product]. I have logged this on my feature list with your use case. I cannot promise a specific ship date yet, though I will drop you a note if it makes an upcoming release.",
          },
        ],
      },
      {
        id: "mcp-for-solo-makers",
        heading: "Pull support threads directly into Claude Code or Codex",
        blocks: [
          {
            type: "p",
            text: "Connect Claude Code or Codex in one click from `Settings → Agents` (read-only by default). While debugging in your terminal, ask your coding agent to pull the exact error details a customer emailed to `support@`. You can also use `wait_for_new_mail` while testing password-reset and onboarding emails.",
          },
          {
            type: "code",
            label: "Search: unread user support mail skipping automated notices",
            copyable: true,
            code: "account:support is:unread -is:bulk",
          },
          {
            type: "code",
            label: "Search: all refund, bug, or invoice threads from the last 30 days",
            copyable: true,
            code: "in:all refund,bug,invoice,crash after:30d",
          },
        ],
      },
      {
        id: "solo-maker-schedule",
        heading: "Keep support under 20 minutes a day",
        blocks: [
          {
            type: "ol",
            items: [
              "**Morning (10 min):** Answer `support@` first using `⌘;` snippets. Copy real bug threads into your issue tracker (or read them from Claude Code via MCP), and archive solved tickets with `E`.",
              "**Evening (10 min):** Skim **Revenue** and **Signups**, check **Infra** for warnings, and close mail so coding blocks stay unbroken.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I use Terno’s free app for my paid SaaS business support@ inbox?",
        a: "Yes. Terno’s desktop email app is free for personal or work use at an organization of any size, with unlimited accounts, snippets, 2FA code copy, and local MCP.",
      },
      {
        q: "Can I send from a custom domain alias hosted on Fastmail, Migadu, or Cloudflare Email Routing + SMTP?",
        a: "Yes. Terno works with Gmail, Outlook, and any standard IMAP/SMTP account on Mac and Linux, with per-account sender names and signatures.",
      },
      {
        q: "Does connecting Claude Code over MCP let the agent email my customers?",
        a: "Not by default. Agents start in **Read only** mode so they can search and read bug reports without changing or sending any mail unless you raise the permission level yourself.",
      },
    ],
    related: ["copy-2fa-verification-codes-from-email", "connect-claude-code-to-email-mcp", "manage-multiple-email-accounts-one-place"],
  },

  {
    slug: "email-workflow-for-remote-workers",
    title: "Async Email Across Time Zones for Remote Teams",
    description: "Run an async inbox across continents using Send Later, Remind Me handoffs, fast keyboard triage, and full offline access on trains or flights.",
    cluster: "workflows",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "search",
      caption: "Local SQLite search works at full speed offline, handy when catching up on overnight threads from a train, flight, or cafe.",
    },
    tldr: "Treat email as your steadiest async layer across time zones. Clear overnight threads with single-key shortcuts (`J`/`K`/`E`), and use **Send Later** so replies land during teammates’ working hours. Set **Remind me** for next-morning handoffs, and count on a local mailbox that works completely offline.",
    sections: [
      {
        id: "timezone-inbox-friction",
        heading: "Overnight threads and late-night pings",
        blocks: [
          {
            type: "p",
            text: "When half your team works in Europe and the other half in California or Asia, your inbox fills while you sleep and keeps pinging during dinner. Replying at 9:30 PM pressures teammates to stay online too. Leaving everything until morning without a plan makes handoffs slip by a full 24 hours.",
          },
          {
            type: "p",
            text: "Async email works best when you write on your own schedule and deliver on your teammate’s schedule. Keeping your synced archive offline also lets you catch up from anywhere with spotty Wi-Fi.",
          },
        ],
      },
      {
        id: "async-filter-rules",
        heading: "Filter rules for overnight automated chatter",
        blocks: [
          {
            type: "table",
            caption: "Plain rules so your morning catch-up shows human teammates before automated digests.",
            headers: ["Overnight mail", "Match rule", "Action"],
            rows: [
              ["Slack / Teams / Zoom digests", "`from:slack.com,zoom.us,teams.mail.microsoft`", "Move to category **Chat Digests**, skip Inbox"],
              ["HR, travel & expense tools", "`from:deel.com,rippling.com,expensify.com,ramp.com`", "Move to category **Remote Admin**, review Friday"],
              ["Calendar invite churn", "`subject:\"Updated invitation:\",\"Accepted:\",\"Canceled event:\"`", "Move to category **Calendar**, mark read"],
              ["Project tracker mentions", "`from:linear.app,asana.com,notion.so,atlassian.net`", "Category **Project Updates**, batch-check after human mail"],
            ],
          },
        ],
      },
      {
        id: "send-later-remind-offline",
        heading: "Three controls distributed teams lean on",
        blocks: [
          {
            type: "ul",
            items: [
              "**Send Later for teammates’ working hours:** Write your answer at 6:00 PM in Lisbon while context is fresh, then schedule delivery for 9:00 AM Eastern. It lands near the top of your colleague’s morning inbox instead of buzzing their phone at night.",
              "**Remind me for handoff checkpoints:** When you pass a deliverable to APAC before signing off, set **Remind me** for 9:00 AM the next day. You check their reply first thing without leaving the thread in your Inbox all evening.",
              "**Full offline reading, search, and queueing:** Terno stores synced mail in local SQLite on your Mac or Linux laptop. Read 40-message threads, search attachments, archive, and queue replies on a flight or train, and everything syncs once Wi-Fi returns.",
            ],
          },
          {
            type: "shot",
            name: "shortcuts-detail",
            caption: "Single-key triage shortcuts make clearing an overnight batch fast without reaching for the trackpad.",
          },
          {
            type: "keys",
            items: [
              { keys: ["J", "K"], join: "or", label: "Scan overnight threads quickly" },
              { keys: ["E"], label: "Archive FYI updates you have read" },
              { keys: ["R"], label: "Write an inline async reply" },
              { keys: ["⌘", ";"], join: "chord", label: "Insert a handoff or scheduling snippet" },
            ],
          },
        ],
      },
      {
        id: "remote-snippets-and-queries",
        heading: "Async handoff snippets and morning queries",
        blocks: [
          {
            type: "code",
            label: "End-of-day handoff across time zones (⌘;)",
            copyable: true,
            code: "Hi {first_name}, handing this off before I sign off for the day:\n\n- Completed: [summary + link]\n- Ready for your review: [specific question]\n- No rush tonight. I will pick up any notes at [your start time + time zone] tomorrow.",
          },
          {
            type: "code",
            label: "Time-zone-clear scheduling note",
            copyable: true,
            code: "Hi {first_name}, happy to hop on a quick call to unblock this. Two overlap windows that work on my side:\n\n- [Day] · [Time] UTC ([Local 1] / [Local 2])\n- [Day] · [Time] UTC ([Local 1] / [Local 2])\n\nOr we can keep it async in this thread if you prefer.",
          },
          {
            type: "code",
            label: "Search: human emails from the last 48 hours skipping bulk lists",
            copyable: true,
            code: "after:2d -is:bulk in:inbox",
          },
          {
            type: "code",
            label: "Search: locate handoff docs or PDFs shared by a teammate",
            copyable: true,
            code: "in:all from:teammate has:attachment after:30d",
          },
        ],
      },
      {
        id: "remote-daily-schedule",
        heading: "Start-up, overlap, and shutdown steps",
        blocks: [
          {
            type: "ol",
            items: [
              "**Start of day (15 min):** Answer overnight questions that unblock other time zones first. Archive read FYI threads with `E`, and check any **Remind me** threads that returned this morning.",
              "**Overlap window (5 min):** Do a quick check before live calls. With optional AI (**Terno Pro**, your own key, or a local model), thread summaries let you skim a 25-message overnight chain in ten seconds.",
              "**Shutdown (10 min):** Send async handoffs with `⌘;` and schedule tomorrow’s notes with Send Later. Leave Terno running if exact delivery time matters: Send Later runs locally on your computer, so if you quit Terno completely, due messages go out on the next launch.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "If I queue a Send Later email while offline on a flight, when does it go out?",
        a: "Queued and scheduled sends stay safely on your computer and deliver once your laptop reconnects and reaches the scheduled time.",
      },
      {
        q: "Does offline search work across all my synced accounts?",
        a: "Yes. Every account within your local sync window is indexed in SQLite on your computer, so `/` search works identically offline across Gmail, Outlook, iCloud, and IMAP.",
      },
      {
        q: "Are Send Later, Remind Me, and offline access included in the free email app?",
        a: "Yes. Send Later, Remind me, snippets, keyboard shortcuts, and full offline local search are all part of the free Terno desktop app on Mac and Linux.",
      },
    ],
    related: ["schedule-email-send-later", "read-and-search-email-offline", "snooze-email-set-reminder"],
  },

  {
    slug: "email-client-setup-ubuntu-debian",
    title: "How to Set Up a Fast, Local Email Client on Ubuntu and Debian (.deb Guide)",
    description: "Download and install Terno’s .deb package on Ubuntu, Debian, or Linux Mint for x86-64 or arm64, verify keyring storage, and connect Gmail, Outlook, or IMAP.",
    cluster: "platforms",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Ubuntu, Debian & Mint · .deb Packages",
      subtitle: "Verified install commands from /download/linux/ for x86-64 and arm64",
      rows: [
        { label: "Check CPU type", value: "uname -m", note: "x86_64 → amd64 · aarch64 → arm64" },
        { label: "Install (x86-64)", value: "sudo apt install ./Terno-*-linux-amd64.deb", note: "Intel and AMD processors" },
        { label: "Install (arm64)", value: "sudo apt install ./Terno-*-linux-arm64.deb", note: "ARM processors" },
      ],
    },
    tldr: "Check your processor type with `uname -m` and grab the matching `.deb` from [/download/linux/](/download/linux/). Install it with `sudo apt install ./Terno-*-linux-amd64.deb` (x86-64) or `sudo apt install ./Terno-*-linux-arm64.deb` (arm64). Launch Terno, connect Gmail, Outlook, or IMAP directly from your computer, and install future `.deb` releases the same way.",
    sections: [
      {
        id: "check-architecture",
        heading: "Step 1: Check your processor type",
        blocks: [
          {
            type: "p",
            text: "Terno ships two `.deb` packages for Debian, Ubuntu, and Linux Mint: one for Intel and AMD chips (`x86-64`) and one for ARM machines (`arm64`). If you are unsure which your computer uses, run this in a terminal:",
          },
          {
            type: "code",
            label: "Print your Linux CPU type",
            copyable: true,
            code: "uname -m",
          },
          {
            type: "ul",
            items: [
              "`x86_64` means **x86-64**: download the `amd64` `.deb` package.",
              "`aarch64` means **arm64**: download the `arm64` `.deb` package.",
            ],
          },
        ],
      },
      {
        id: "download-and-install-deb",
        heading: "Step 2: Download and install the .deb package",
        blocks: [
          {
            type: "p",
            text: "Grab the latest `.deb` from Terno’s [Linux downloads page](/download/linux/). Open it in your desktop software center, or install it from `~/Downloads` with `apt` so system dependencies install automatically:",
          },
          {
            type: "code",
            label: "Install on Intel / AMD (x86-64)",
            copyable: true,
            code: "cd ~/Downloads && sudo apt install ./Terno-*-linux-amd64.deb",
          },
          {
            type: "code",
            label: "Install on ARM (arm64)",
            copyable: true,
            code: "cd ~/Downloads && sudo apt install ./Terno-*-linux-arm64.deb",
          },
          {
            type: "callout",
            title: "Already have an older .deb in ~/Downloads?",
            text: "If your Downloads folder still has an older Terno `.deb` file, replace the `*` wildcard with the exact filename of the new package so `apt` installs only the new release.",
          },
        ],
      },
      {
        id: "keyring-and-credential-storage",
        heading: "Step 3: Keyring storage and local privacy on Linux",
        blocks: [
          {
            type: "p",
            text: "Terno keeps your synced mailbox, contacts, and search index locally on your Linux machine, never on a Terno server. Account tokens and IMAP/SMTP passwords stay encrypted inside your user profile using a key held by your desktop keyring (such as GNOME Keyring or KWallet).",
          },
          {
            type: "p",
            text: "On standard Ubuntu Desktop, Debian GNOME, KDE, or Mint sessions, the keyring opens on its own at login. On minimal window-manager setups (like sway, i3, or Hyprland) with no keyring daemon running, Terno falls back to a weaker built-in encryption layer. Running `gnome-keyring-daemon` or KWallet is recommended on work machines.",
          },
          {
            type: "shot",
            name: "inbox-lumen",
            caption: "Terno running on desktop with Gmail, Outlook, iCloud, and IMAP accounts unified in one fast local inbox.",
          },
        ],
      },
      {
        id: "connect-accounts-and-default-handler",
        heading: "Step 4: Connect accounts and set Terno as your default mailto app",
        blocks: [
          {
            type: "p",
            text: "Launch **Terno** from your app launcher (or run `terno` in a terminal). Add Gmail or Outlook with OAuth, or connect Fastmail, iCloud, Proton Mail Bridge, or any IMAP/SMTP host. To open `mailto:` links in Terno, pick it under **Settings → Default Applications → Mail** in GNOME or KDE, or check with `xdg-settings`:",
          },
          {
            type: "code",
            label: "Check your current default mailto handler",
            copyable: true,
            code: "xdg-settings get default-url-scheme-handler mailto",
          },
        ],
      },
      {
        id: "updating-on-linux",
        heading: "How updates work on Ubuntu and Debian",
        blocks: [
          {
            type: "p",
            text: "Terno cannot update itself on Linux yet. When a new version ships, download the latest `.deb` from [/download/linux/](/download/linux/) and run `sudo apt install ./Terno-*-linux-amd64.deb` (or `arm64`) again. Your local mailbox, accounts, filters, snippets, and settings stay put.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Is Terno free on Ubuntu and Debian?",
        a: "Yes. The desktop email app is free for personal or work use at an organization of any size on Linux and Mac, with no account and no card. Optional AI features work with Terno Pro (US$11.99/month or US$94.99/year), your own Claude/OpenAI key, or a local Ollama/LM Studio model in `Settings → AI`.",
      },
      {
        q: "Does installing a new .deb overwrite my synced mail or snippets?",
        a: "No. Upgrading the package updates only the application binaries. Your local SQLite mailbox, accounts, rules, snippets, and theme preferences live in your user profile directory.",
      },
      {
        q: "Can I connect Claude Code or Codex to Terno on Linux?",
        a: "Yes. Open `Settings → Agents` in Terno to connect local MCP clients to all of your synced email accounts, starting in Read only mode.",
      },
    ],
    related: ["email-client-setup-fedora-rpm", "what-is-local-first-email", "switch-email-apps-safely-without-losing-mail"],
  },

  {
    slug: "email-client-setup-fedora-rpm",
    title: "How to Set Up a Fast, Local Email Client on Fedora and RPM Linux (.rpm Guide)",
    description: "Install Terno’s .rpm package on Fedora and RHEL for x86-64 or aarch64, verify OS keyring security, set mailto links, and sync accounts locally.",
    cluster: "platforms",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Fedora & RHEL · .rpm Packages",
      subtitle: "Verified install commands from /download/linux/ for x86-64 and aarch64",
      rows: [
        { label: "Check CPU type", value: "uname -m", note: "x86_64 → x86_64 · aarch64 → aarch64" },
        { label: "Install (x86-64)", value: "sudo dnf install ./Terno-*-linux-x86_64.rpm", note: "Intel and AMD processors" },
        { label: "Install (arm64)", value: "sudo dnf install ./Terno-*-linux-aarch64.rpm", note: "ARM processors" },
      ],
    },
    tldr: "Run `uname -m` to confirm `x86_64` or `aarch64`, download the matching `.rpm` package from [/download/linux/](/download/linux/), and install it with `sudo dnf install ./Terno-*-linux-x86_64.rpm` (or `aarch64`). Terno syncs Gmail, Outlook, and IMAP straight to local SQLite with no middleman cloud server.",
    sections: [
      {
        id: "fedora-architecture-check",
        heading: "Step 1: Confirm your processor type",
        blocks: [
          {
            type: "p",
            text: "Fedora Workstation, Fedora KDE Plasma Desktop, and RHEL-family systems run on both x86-64 machines and ARM (`aarch64`) hardware. Check which build you need in one command:",
          },
          {
            type: "code",
            label: "Confirm your CPU type on Fedora or RHEL",
            copyable: true,
            code: "uname -m",
          },
          {
            type: "p",
            text: "If `uname -m` prints `x86_64`, download the `x86_64` `.rpm`. If it prints `aarch64`, download the `aarch64` `.rpm`.",
          },
        ],
      },
      {
        id: "fedora-dnf-install",
        heading: "Step 2: Download and install the .rpm with DNF",
        blocks: [
          {
            type: "p",
            text: "Download your package from Terno’s [Linux downloads page](/download/linux/). Open it in GNOME Software or Discover, or install it from your terminal so `dnf` handles dependencies:",
          },
          {
            type: "code",
            label: "Install on Intel / AMD (x86-64)",
            copyable: true,
            code: "cd ~/Downloads && sudo dnf install ./Terno-*-linux-x86_64.rpm",
          },
          {
            type: "code",
            label: "Install on ARM (aarch64)",
            copyable: true,
            code: "cd ~/Downloads && sudo dnf install ./Terno-*-linux-aarch64.rpm",
          },
          {
            type: "callout",
            title: "Keep one package per wildcard match",
            text: "If `~/Downloads` still holds an older Terno `.rpm` file, type the full filename of the new package instead of `*` so `dnf` installs only the newest version.",
          },
        ],
      },
      {
        id: "fedora-desktop-and-keyring",
        heading: "Step 3: Keyring encryption, themes, and desktop polish",
        blocks: [
          {
            type: "p",
            text: "On Fedora Workstation (GNOME) and Fedora KDE, your login session starts GNOME Keyring or KWallet automatically. Terno encrypts your account credentials inside your user profile using a key held by that OS keyring. If you use a tiling window manager with no keyring daemon running, Terno falls back to a weaker built-in layer, so starting a keyring service at login is worth doing.",
          },
          {
            type: "p",
            text: "Pair Terno’s six designs (such as neutral **Graphite** or warm **Lumen**) with twenty-four WCAG AA-checked themes, including Nord, Dracula, Catppuccin, Gruvbox, and Solarized. You can also pick any system font installed via `fontconfig`, like Inter, Cantarell, or IBM Plex.",
          },
          {
            type: "shot",
            name: "inbox-graphite",
            caption: "Terno in the Graphite design: crisp hairlines, neutral greys, and clear typography across multiple synced accounts.",
          },
        ],
      },
      {
        id: "fedora-mailto-and-updates",
        heading: "Step 4: Default mailto links and manual upgrades",
        blocks: [
          {
            type: "p",
            text: "Connect your Gmail, Outlook, iCloud, Fastmail, Proton Mail Bridge, or IMAP/SMTP accounts. Then set Terno as your default mail app in **GNOME Settings → Apps → Default Apps → Mail** (or **System Settings → Default Applications** on KDE).",
          },
          {
            type: "p",
            text: "Terno does not auto-update on Linux yet. When a new build ships, download the fresh `.rpm` from [/download/linux/](/download/linux/) and run the same `sudo dnf install` command. All local messages, rules, categories, and snippets stay intact.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does Terno work on Fedora Atomic / Silverblue or Kinoite?",
        a: "Standard Workstation and KDE installs use `sudo dnf install`. On rpm-ostree systems, you can layer the local `.rpm` package with `rpm-ostree install ./Terno-*-linux-x86_64.rpm` and reboot.",
      },
      {
        q: "Why does Terno use local SQLite instead of keeping everything on the server?",
        a: "Local SQLite storage lets `/` search finish in under a millisecond across 50,000+ messages and keeps mail readable offline. It also makes sure no Terno server sits between your Fedora machine and your mail provider.",
      },
      {
        q: "Can I use Ollama or LM Studio on Fedora for local AI features?",
        a: "Yes. Leave AI off to use the free email app as-is, or subscribe to Terno Pro (US$11.99/month or US$94.99/year). You can also point `Settings → AI` at your own Claude/OpenAI key or a local Ollama/LM Studio server.",
      },
    ],
    related: ["email-client-setup-ubuntu-debian", "developer-color-themes-email-client", "switch-email-apps-safely-without-losing-mail"],
  },

  {
    slug: "apple-silicon-vs-intel-mac-email-setup",
    title: "Apple Silicon vs. Intel Mac: How to Pick the Right Desktop Build (and Why Native Speed Matters)",
    description: "Check About This Mac (“Chip” vs. “Processor”), pick the native Terno build for macOS 13+, skip Rosetta overhead, and set your default mail app.",
    cluster: "platforms",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 4,
    hero: {
      type: "spec",
      title: "macOS 13+ · Two Native Mac Builds",
      subtitle: "Pick the build that matches your Mac so every keystroke and SQLite query runs natively",
      rows: [
        { label: "Mac with Apple chip", value: "M1 or later", note: "Most Macs from 2021 on · About This Mac lists “Chip”" },
        { label: "Mac with Intel processor", value: "x86-64", note: "Most Macs from before 2021 · About This Mac lists “Processor”" },
        { label: "Minimum OS", value: "macOS 13+", note: "Free app · no account or card required" },
      ],
    },
    tldr: "Open **Apple menu → About This Mac**. If it lists **Chip** (M1 or later), download **Mac with Apple chip**. If it lists **Processor**, download **Mac with Intel processor**. The native build for macOS 13+ skips Rosetta translation, keeping startup, SQLite search, and battery use lean.",
    sections: [
      {
        id: "how-to-check-your-mac",
        heading: "How to tell which Mac you have in ten seconds",
        blocks: [
          {
            type: "p",
            text: "You do not need to memorize model years or hardware names. Check right from the top-left corner of your screen:",
          },
          {
            type: "ol",
            items: [
              "Click the **Apple menu** in the top-left corner of your menu bar.",
              "Choose **About This Mac**.",
              "Look at the first hardware line under your Mac’s name.",
            ],
          },
          {
            type: "table",
            caption: "Matching About This Mac to the exact Terno download.",
            headers: ["What About This Mac shows", "Your Mac", "Download to choose"],
            rows: [
              ["**Chip** (e.g. Apple M1, M2, M3, M4)", "M1 or later · most Macs from 2021 on", "**Mac with Apple chip**"],
              ["**Processor** (e.g. Intel Core i5, i7, i9)", "Most Macs from before 2021", "**Mac with Intel processor**"],
            ],
          },
        ],
      },
      {
        id: "why-native-builds-matter",
        heading: "Why two native builds beat a translated or fat bundle",
        blocks: [
          {
            type: "p",
            text: "An email app stays open all workday. Running an Intel binary under Rosetta 2 on a Mac with an Apple chip translates code nonstop, takes more RAM, and drains extra battery during large syncs.",
          },
          {
            type: "p",
            text: "Shipping separate native builds for **Mac with Apple chip** and **Mac with Intel processor** also cuts the download size in half compared to a fat universal bundle. Terno’s local SQLite search runs at native speed: around **0.7 ms** typical backend search over 50,000+ messages, with about **0.5 s** for a warm start on an M-series Mac.",
          },
          {
            type: "shot",
            name: "inbox-macos",
            caption: "Terno in the macOS design, combining native desktop speed with compact spacing and SF typography.",
          },
        ],
      },
      {
        id: "install-and-default-mail-app",
        heading: "Clean macOS install and setting your default mail app",
        blocks: [
          {
            type: "ol",
            items: [
              "Download the matching installer for macOS 13+ from [terno.app](/).",
              "Open the `.dmg` and drag **Terno** into your **Applications** folder (running from Downloads blocks clean background updates).",
              "Open Terno and connect your Gmail, Outlook, iCloud, or IMAP accounts. Credentials are encrypted using a key held by macOS Keychain.",
              "When you are ready for Terno to handle `mailto:` links across macOS, set it as your default mail app in macOS settings or in Terno’s settings.",
            ],
          },
          {
            type: "callout",
            title: "Need to test first without breaking anything?",
            text: "Install Terno and sync your accounts alongside your current mail app or browser tabs. IMAP, Gmail, and Outlook stay in sync across your Mac, iPhone, and iPad the whole time. See our [safe email-switching guide](/blog/switch-email-apps-safely-without-losing-mail/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "What happens if I accidentally install the Intel build on a Mac with an Apple chip?",
        a: "macOS may ask to install Rosetta 2 or run the app translated with higher memory use. Quit Terno, download the **Mac with Apple chip** build, and drag it into Applications to replace the app bundle. Your local mailbox and settings stay intact.",
      },
      {
        q: "Which versions of macOS does Terno support?",
        a: "Terno requires **macOS 13 (Ventura) or later** on both Mac with Apple chip and Mac with Intel processor.",
      },
      {
        q: "Is Terno free on Mac?",
        a: "Yes. The email app is free for Mac and Linux, for personal or work use at an organization of any size, with no account or card. Terno Pro (US$11.99/month or US$94.99/year) is optional and adds Terno AI.",
      },
    ],
    related: ["why-email-apps-feel-slow", "email-app-battery-and-memory-usage", "switch-email-apps-safely-without-losing-mail"],
  },

  {
    slug: "developer-color-themes-email-client",
    title: "How to Make Your Email Client Match Your Code Editor (Nord, Dracula, Catppuccin, Gruvbox & Solarized)",
    description: "Match your inbox to your editor with Terno’s twenty-four WCAG AA-checked themes (Nord, Dracula, Catppuccin, Gruvbox, Solarized, Tokyo Night) plus custom JSON themes.",
    cluster: "platforms",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "palette-dracula",
      caption: "Terno with Dracula in dark mode: high-contrast text, clear unread markers, and zero glaring white chrome.",
    },
    tldr: "Terno ships **twenty-four color themes**, including Nord, Dracula, Catppuccin (Latte and Mocha), Gruvbox (Light and Dark), Solarized Light, Tokyo Night, Monokai, and GitHub. Every built-in theme passes WCAG AA contrast checks. Pick separate light and dark themes, import a custom JSON theme, and use any system font installed on your computer.",
    sections: [
      {
        id: "why-editor-palettes-fail-in-email",
        heading: "Why dark email themes often strain your eyes",
        blocks: [
          {
            type: "p",
            text: "Developers spend hours dialing in a terminal, Neovim, or VS Code palette. Then they Alt-Tab into a blinding white webmail tab, or a muddy dark theme where unread markers and muted timestamps are hard to read.",
          },
          {
            type: "p",
            text: "In Terno, every color token in every built-in theme is tested against **WCAG AA contrast** ratios for both text and category badges. You also choose your light theme and dark theme separately, so your inbox switches cleanly with your OS appearance.",
          },
        ],
      },
      {
        id: "popular-developer-palettes",
        heading: "Built-in developer palettes up close",
        blocks: [
          {
            type: "shot",
            name: "palette-nord",
            caption: "Nord in dark mode: cool arctic slate surfaces with crisp frost accents that match terminal setups.",
          },
          {
            type: "shot",
            name: "palette-catppuccin",
            caption: "Catppuccin: soft Latte in light mode paired with deep Mocha in dark mode.",
          },
          {
            type: "shot",
            name: "palette-gruvbox",
            caption: "Gruvbox: warm retro paper and charcoal tones with legible amber and sage accents.",
          },
          {
            type: "shot",
            name: "palette-solarized",
            caption: "Solarized Light paired with Tokyo Night in dark mode. Mix any light and dark theme independently.",
          },
        ],
      },
      {
        id: "all-24-themes-table",
        heading: "All twenty-four built-in color themes",
        blocks: [
          {
            type: "table",
            caption: "Terno’s twenty-four built-in palettes (11 light and 13 dark), usable with any of the six designs.",
            headers: ["Category", "Light themes", "Dark themes"],
            rows: [
              ["Editor & terminal classics", "Solarized Light, Gruvbox Light, Catppuccin Latte, GitHub Light", "Nord, Dracula, Catppuccin Mocha, Gruvbox Dark, Tokyo Night, Monokai, GitHub Dark"],
              ["Default & system-inspired", "Terno Light, Apple", "Terno Dark"],
              ["Design-matched palettes", "Lumen, Atelier, Luma, Graphite, Relief", "Lumen, Atelier, Luma, Graphite, Relief"],
            ],
          },
        ],
      },
      {
        id: "custom-json-and-fonts",
        heading: "Custom JSON themes, system fonts, and HTML mail in dark mode",
        blocks: [
          {
            type: "ul",
            items: [
              "**Bring your own theme:** If your editor uses a palette like Rose Pine, Kanagawa, or Everforest, import a custom JSON theme in Settings. Terno computes hover states and category tints for you while keeping text readable.",
              "**Any installed system font:** Keep SF Pro or Inter, switch to a humanist serif, or pick any font installed on your Mac or Linux machine.",
              "**Adaptive HTML emails:** Receipts and newsletters are notorious for bright white boxes in dark mode. Terno adapts HTML email backgrounds cleanly without inverting photos, and gives you a one-click toggle to inspect the original light email.",
            ],
          },
          {
            type: "callout",
            title: "Layout and color stay completely separate",
            text: "Pair **Dracula** or **Nord** with any of Terno’s **six designs** (`Lumen`, `Atelier`, `Graphite`, `Luma`, `Relief`, `macOS`). See how each design changes density and typography in [our six-design guide](/blog/email-client-layout-density-typography/).",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Are all twenty-four color themes and custom JSON themes free?",
        a: "Yes. Every built-in design, all twenty-four color themes, custom JSON themes, and system font selection are included in the free email app on Mac and Linux.",
      },
      {
        q: "Can I use one theme during the day and a different developer palette at night?",
        a: "Yes. Pick your Light theme and Dark theme separately (for example, Solarized Light or Catppuccin Latte by day, and Nord, Dracula, or Tokyo Night at night). Terno follows your system appearance automatically.",
      },
      {
        q: "Do dark themes break contrast on category labels or unread dots?",
        a: "No. Terno computes badge ink and unread markers from each theme’s surfaces and runs automated WCAG AA contrast checks across all twenty-four themes.",
      },
    ],
    related: ["email-client-layout-density-typography", "read-html-emails-in-dark-mode", "email-workflow-for-software-engineers"],
  },

  {
    slug: "email-client-layout-density-typography",
    title: "Six Ways an Email Client Can Look: Choosing Layout Density and Typography for How You Read",
    description: "Compare Terno’s six designs (Lumen, Atelier, Graphite, Luma, macOS, Relief), preview-line density, custom system fonts, and 0–100 ms motion controls.",
    cluster: "platforms",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "shot",
      name: "inbox-lumen",
      caption: "Lumen (Terno’s default design): warm paper tones, generous breathing room, and clear hierarchy.",
    },
    tldr: "Color alone does not make an inbox comfortable to scan for hours. Terno separates layout from color with **six designs** (`Lumen`, `Atelier`, `Graphite`, `Luma`, `Relief`, and `macOS`). You also get adjustable preview lines (down to `0`), any installed system font, and motion speeds of `0`, `50`, `75`, or `100 ms`.",
    sections: [
      {
        id: "structure-vs-color",
        heading: "Why layout matters separately from dark mode",
        blocks: [
          {
            type: "p",
            text: "Usually, an email app gives you a light/dark switch and maybe one “compact” toggle. Yet two people with the same inbox read very differently. One wants tight rows to scan 80 messages at once, while another prefers editorial type and generous spacing for long client threads.",
          },
          {
            type: "p",
            text: "In Terno, a **design** sets typography, row density, corner radius, borders, and control shape. **Color themes** (twenty-four built-in, plus custom JSON) stay separate, so every design works in light and dark mode with every palette.",
          },
        ],
      },
      {
        id: "six-designs-compared",
        heading: "Terno’s six designs side by side",
        blocks: [
          {
            type: "table",
            caption: "Comparing typography, density, and visual feel across Terno’s six built-in designs.",
            headers: ["Design", "Visual character", "Best fit for"],
            rows: [
              ["**Lumen**", "Warm paper, clean sans typography, balanced default density", "Everyday all-around reading and triage"],
              ["**Atelier**", "Editorial serif headings on paper with generous margins", "Long-form writers, designers, and thoughtful reading"],
              ["**Graphite**", "Neutral greys, crisp hairlines, pill buttons, minimal decoration", "Low-distraction scanning and zero visual clutter"],
              ["**Luma**", "Inter typography, softer rounded geometry, clear blue accent", "Modern web-app clarity with desktop speed"],
              ["**macOS**", "Compact desktop density, native-feeling proportions, SF on Mac", "High-volume inboxes where seeing more rows at once wins"],
              ["**Relief**", "Tactile raised pills, recessed tracks, and soft shadows", "Users who like clear physical separation between controls"],
            ],
          },
          {
            type: "shot",
            name: "inbox-atelier",
            caption: "Atelier: serif display titles and editorial spacing built for comfortable long reading.",
          },
          {
            type: "shot",
            name: "inbox-graphite",
            caption: "Graphite: neutral monochrome hairlines and pill controls that keep focus strictly on your mail.",
          },
          {
            type: "shot",
            name: "inbox-luma",
            caption: "Luma: Inter typography and rounded surfaces sitting cleanly between Lumen and macOS.",
          },
          {
            type: "shot",
            name: "inbox-macos",
            caption: "macOS: compact rows and familiar desktop proportions for scanning high-volume mail quickly.",
          },
          {
            type: "shot",
            name: "inbox-relief",
            caption: "Relief: tactile grey surfaces with subtle recessed tracks and raised controls.",
          },
        ],
      },
      {
        id: "preview-lines-fonts-and-motion",
        heading: "Fine-tuning density, fonts, and motion speed",
        blocks: [
          {
            type: "ul",
            items: [
              "**Preview lines (including 0 lines):** Show two preview lines to read short notes without opening them, one line for balanced scanning, or `0` lines for sender-and-subject triage.",
              "**Any installed system font:** Swap a design’s default typeface for any font installed on your Mac or Linux computer, from SF Pro and Inter to IBM Plex Sans or a readable serif.",
              "**Animation cap (`0`, `50`, `75`, or `100 ms`):** Every built-in transition stays under 100 ms so the UI never makes you wait. Tighten it to `50 ms` or set it to `0 ms` (Terno also turns animations off when your OS enables Reduced Motion).",
            ],
          },
        ],
      },
      {
        id: "recommended-pairings",
        heading: "Three practical starting setups",
        blocks: [
          {
            type: "ol",
            items: [
              "**Fast high-volume triage:** `macOS` design + `1` preview line + `50 ms` motion.",
              "**Distraction-free focus:** `Graphite` design + `0` preview lines + `0 ms` motion.",
              "**Editor-matched dark workspace:** `Lumen` or `Luma` design + `Nord`, `Dracula`, or `Catppuccin Mocha` color theme.",
            ],
          },
        ],
      },
    ],
    faq: [
      {
        q: "Can I combine any of the six designs with any of the twenty-four color themes?",
        a: "Yes. Designs and color themes are completely separate settings, so you can run Atelier with Gruvbox Dark, macOS with Nord, or Graphite with Solarized Light.",
      },
      {
        q: "Does switching designs or themes reload my mailbox?",
        a: "No. Switching designs, color themes, preview lines, or fonts updates right in place without re-syncing or losing your open conversation.",
      },
      {
        q: "Are all six designs and customization controls free?",
        a: "Yes. Every design, all twenty-four color themes, preview-line controls, custom fonts, and animation settings are included in the free Terno email app.",
      },
    ],
    related: ["developer-color-themes-email-client", "email-workflow-for-designers-and-agencies", "email-workflow-for-adhd"],
  },

  {
    slug: "switch-email-apps-safely-without-losing-mail",
    title: "How to Switch Email Apps Safely Without Losing Drafts, Folders, or Phone Sync",
    description: "Test a new desktop email client side-by-side for a week while your phone and old app stay in sync, and know what moves automatically vs. what stays local.",
    cluster: "platforms",
    publishedAt: "2026-12-07",
    updatedAt: "2026-12-07",
    readMinutes: 5,
    hero: {
      type: "spec",
      title: "Zero-Risk Switch Checklist",
      subtitle: "How IMAP, Gmail, and Outlook keep your old app and phone in sync during a parallel trial",
      rows: [
        { label: "Synced automatically", value: "Mail, folders, archive, stars", note: "Stays identical across webmail, phone, and desktop" },
        { label: "Check before removing old app", value: "Local drafts & queued sends", note: "Unsent local drafts and app-only rules stay in the old app" },
        { label: "Default mailto handler", value: "Switch last", note: "Only change after 5–7 days when you feel completely at home" },
      ],
    },
    tldr: "You do not have to delete or log out of your current email app to try a new one. Connect your Gmail, Outlook, iCloud, or IMAP accounts in Terno side-by-side. Every read state, archive, folder, and sent email stays synced with your phone and old app, so you only move signatures and local rules once you are ready.",
    sections: [
      {
        id: "why-switching-is-safe",
        heading: "Why trying a new desktop email app will not break your phone or old app",
        blocks: [
          {
            type: "p",
            text: "People stay in slow webmail tabs for years out of a fair worry: “If I switch email apps, will my folders vanish, or will my phone stop syncing?” With Gmail API, Microsoft 365 / Outlook, and IMAP/SMTP, your mail server stays the source of truth.",
          },
          {
            type: "p",
            text: "When you connect an account to Terno, your Mac or Linux machine syncs a local copy straight from your mail provider. Archive a message in Terno and it archives on your phone; reply on your phone and it shows up in Terno seconds later. Your old desktop app and webmail keep working untouched while you test.",
          },
          {
            type: "shot",
            name: "unified-detail",
            caption: "Add Gmail, Outlook, iCloud, and IMAP accounts side by side without touching your existing phone or webmail setup.",
          },
        ],
      },
      {
        id: "what-syncs-vs-what-is-local",
        heading: "What syncs automatically vs. what stays inside your old app",
        blocks: [
          {
            type: "table",
            caption: "Exact breakdown of what transfers from your mail server vs. what you should check manually.",
            headers: ["Item", "Syncs via server?", "What to do"],
            rows: [
              ["Inbox, Sent, Archive, folders & Gmail labels", "Yes", "Appears automatically as your sync window downloads"],
              ["Read/unread state & stars", "Yes", "Stays in step across phone, webmail, and desktop"],
              ["Server-saved drafts", "Yes", "Syncs cleanly via Gmail, Outlook, and IMAP Drafts"],
              ["Unsent local-only drafts & scheduled sends", "No (app-local)", "Send or finish queued messages in your old app before uninstalling it"],
              ["Signatures & reusable templates/snippets", "No (app-local)", "Copy your top 1–2 signatures and 3–5 snippets into Terno"],
              ["Client-only filter rules", "No (app-local)", "Server rules (Gmail/Outlook/Fastmail web) keep running; recreate only client-side rules"],
            ],
          },
        ],
      },
      {
        id: "five-step-parallel-switch",
        heading: "The 5-step side-by-side switch plan",
        blocks: [
          {
            type: "ol",
            items: [
              "**Add one or two accounts first (keep your old app installed).** Install Terno on Mac (Apple chip or Intel, macOS 13+) or Linux (`.deb` or `.rpm`) and connect your primary work and personal accounts. No Terno account or card is needed.",
              "**Check your sync window in `Settings → Accounts`.** Recent mail arrives first so you can work right away while older history fills in behind the scenes. Widen the sync window if you want multi-year offline search immediately.",
              "**Copy your signatures and top three snippets.** Paste your per-account signature into `Settings → Accounts`, and save the 3–5 replies you type every week as snippets (`⌘;`).",
              "**Run a 30-second round-trip test.** Archive one harmless newsletter in Terno and confirm it leaves Inbox on your phone. Send a test message between two of your accounts and check the From name and signature.",
              "**Switch your default `mailto:` handler after a week.** Once Terno feels natural, set it as your default email app in macOS or Linux settings, finish any old local drafts, and close your old app for good.",
            ],
          },
          {
            type: "callout",
            title: "Server rules vs. local rules: avoid running duplicates",
            text: "If you already set up automatic filters in Gmail web settings, Outlook rules, or Fastmail Sieve scripts, those keep running on the server on their own. You do not need to copy them into Terno. Recreate only the rules that lived inside an old desktop client.",
          },
        ],
      },
      {
        id: "clean-exit-if-you-change-mind",
        heading: "What if you decide not to switch?",
        blocks: [
          {
            type: "p",
            text: "Removing an account in Terno deletes only the local SQLite copy and credentials stored on your computer. It never deletes mail from Gmail, Outlook, iCloud, or your IMAP server. Your phone and webmail keep running as if nothing happened.",
          },
        ],
      },
    ],
    faq: [
      {
        q: "Does connecting Gmail or IMAP to Terno delete emails from my server?",
        a: "No. Terno syncs via Gmail API, Outlook, and standard IMAP, never POP3 delete-on-download. Your mail stays on your provider’s servers and synced across all your devices.",
      },
      {
        q: "Will I lose my Gmail labels or IMAP folders when I switch?",
        a: "No. Your existing folders and labels stay intact on the server and appear in Terno’s sidebar. Cross-account categories in Terno sit cleanly alongside them.",
      },
      {
        q: "Can I try Terno with all my accounts before deciding whether to add AI?",
        a: "Yes. The full desktop email app is free for Mac and Linux with unlimited accounts. Use it with AI off forever, or try Terno Pro (US$11.99/month or US$94.99/year, 14-day guarantee). You can also plug in your own Claude/OpenAI key or a local Ollama/LM Studio model whenever you want.",
      },
    ],
    related: ["what-is-local-first-email", "keep-local-copy-of-gmail-and-imap", "multiple-gmail-accounts-mac-linux"],
  },
];

