import { PRO_PRICE, usd, YEARLY_MONTH, YEARLY_SAVING } from "../pro-price.mjs";
import type { Lang } from "../site";
import { isLater, POLICY_DATES, type WindowsCopy } from "./windows";

/** The site's copy (plan 97), English (the source language). `es.ts` must match this shape: the type check says so. */
export const en = {
  lang: "en" as Lang,
  meta: {
    // the social card's headline (shots/social.ts), and the card in words; plain strings: the catalog is data (plan 97)
    socialHeadline: "One inbox.\nAll accounts.\nPrivate.",
    imageAlt: "Terno in light and dark modes. One inbox. All accounts. Private.",
    title: "Terno: email down to what matters",
    description:
      "Terno is an email app for Mac and Linux that shows what matters: see what needs you, then close it. The email app is free and keeps your mailbox on your computer. Terno Pro adds the AI behind “What matters”.",
  },
  skip: "Skip to content",
  horizon: {
    desktop: "Get Terno for desktop",
    providers: "Works with the accounts you already have.",
    keep: "Keep your email address. Keep your provider. Just change your email app.",
    headings: {
      replies: "Your words. A little faster.",
      promises: "Never lose the thread.",
      ask: "Just ask your inbox.",
      people: "Every conversation. In context.",
    },
    privacy: {
      title: "Your email stays yours.",
      local: { title: "Stored on your computer", body: "Terno syncs directly with your email provider and keeps a searchable copy on your computer." },
      optional: { title: "AI is optional", body: "Use Terno without AI, or choose which accounts AI can access." },
      choice: { title: "Your choice of AI", body: "Use Terno Pro, your own API key, or a compatible local model. Cloud AI receives the text it needs for each task." },
      source: "Read the source code",
    },
    personalize: "Make it yours.",
    everyday: "Everyday email, built in.",
    tools: {
      search: { title: "Search everything. Instantly.", body: "Search synced mail across all your accounts, even offline." },
      accounts: { title: "Unlimited accounts", body: "Read work and personal mail in one inbox or separately." },
      archive: { title: "Smart archiving", body: "Archive similar mail together. Choose whether to include future messages." },
      rules: { title: "Categories and rules", body: "Sort incoming mail by sender or subject." },
      snippets: { title: "Reusable snippets", body: "Save the phrases you type most and insert them into replies." },
      shortcuts: { title: "Keyboard shortcuts", body: "Move through your inbox, reply and archive without the mouse." },
    },
    closing: "Give your inbox",
    platforms: "Free for Mac, Windows and Linux.",
    platformsWithoutWindows: "Free for Mac and Linux.",
    followups: {
      "ai-promise": { to: "Sent to Daniel Brooks", lead: "“", highlight: "I’ll call you tomorrow", end: " to go over the details.”" },
      "ai-followups": { to: "Sent to Leo Martins", lead: "“Could you send over ", highlight: "the raw files", end: " from the workshop shoot?”" },
    },
    gallery: { title: "Color themes", previous: "Previous theme", next: "Next theme", ternoLight: "Terno Light", ternoDark: "Terno Dark" },
    transcript: "Transcript",
    recordings: {
      "demo-ask": "What did Isabella say about the payment?\n\nIsabella said on 18 October that Larch and Pine would pay the invoice in two halves: $4,200 that month, and the rest once the product pages are live [1]. On 27 October she wrote that the first $4,200 went out that morning by bank transfer and should reach you by Friday, with the second half following when the product pages go live [2].\n\n[1] Isabella Grant · Re: Invoice 2026-044 · Oct 18\n[2] Isabella Grant · First payment is on its way · Oct 27",
      "demo-draft": "Theo Park · Dinner on Friday\nI booked a table for Friday. Leo thinks it’s just the two of us, so the party’s still a surprise!\n\n“Thank him and say I remember what he told me last week.”\n\nHi Theo,\n\nThanks for booking the table! I remember what you told me last week. Leo thinks it’s just the two of you. Can’t wait!\n\nSam",
    },
    replay: "Replay",
    title: "Email with",
    emphasis: "room to breathe.",
    subtitle: "A beautiful email app for all your accounts. Terno puts what matters first, drafts replies in your voice, and reminds you when to follow up.",
    get: "Get Terno free",
    tour: "See how it works",
  },
  /**
   * The calm home page (plan 341), Letter's and Lumen's: one word, calm, and one outcome, open your mail, see what
   * needs you, close it. Few words, no hype, no rival named. The order and pictures are parts/calm.ts's. Midnight (a
   * preview) still renders the keys after this one: hero, whatMatters, features, pro, keys, stats and closing.
   */
  calm: {
    hero: {
      title: "See what needs you. Then close it.",
      /** a free reason to try it, right under the promise (the twelfth round): search, on the computer, even offline */
      subtitle: "All your accounts in one inbox on your computer, searchable as you type, even offline. Add Terno Pro, and it filters out the noise and shows you what matters.",
      /**
       * two short lines under the buttons (the thirteenth round): trying it beside your own app, with what it works with
       * (iCloud is one of the IMAP presets); then what's free and what's Pro (the price is pricing's alone), with pricing
       * and Windows' waitlist (its own page)
       */
      tryIt: "Add Gmail, Outlook, iCloud or IMAP beside your current app; your phone’s mail stays in step.",
      note: "The email app is free; Terno Pro adds the AI.",
      windows: "Windows waitlist",
    },
    /** a phone: Terno is a desktop app, so the first thing it offers is the link, the downloads below it */
    phone: {
      lead: "Terno is for Mac and Linux. Open terno.app on your computer to download it.",
      copy: "Copy download link",
      copied: "Link copied",
    },
    /**
     * Pain first, then how Terno ends it (the eleventh round), a title and at most two short sentences between pictures.
     * The twelfth round: “What matters” told as one story (it lists what needs you, you open it, you press D), who can read
     * your mail right after it, then the rest of the AI, fewer and stronger, then the free app.
     */
    problem: {
      title: "43 unread. Only 3 need you.",
      body: "Real requests get buried under receipts and newsletters. “What matters” lists what needs you, one line each; open one, and when it’s handled, mark it Done.",
      ai: "Runs on AI, with Terno Pro.",
      aiLink: "What AI sends",
    },
    /** the quiet note under each part that runs on AI */
    pro: "With Terno Pro.",
    reasons: {
      replies: {
        title: "Half of email is staring at a blank reply.",
        body: "Say what you mean in a few words, and Terno writes the reply, in your style once it has learned it, ready to edit. Nothing is sent until you send it.",
      },
      promises: {
        title: "Promises slip. Replies go quiet.",
        body: "Terno reads what you send for promises and lists each on the day you gave, or with a reminder in a few days. When you’re waiting on a reply, Follow-ups reminds you, a follow-up one click away.",
      },
      people: {
        title: "Before you write back, know what’s still open.",
        body: "What you owe someone, and the replies you’re waiting on from them, gather on one page under their name, the longest open first.",
      },
      ask: {
        title: "You know the answer is in there somewhere.",
        body: "You remember what was said, not where. Ask in plain words and get the answer, with links to the emails it cites.",
      },
      archive: {
        title: "Stop clearing the same store out of your inbox.",
        body: "Archive one promotion, and when there are more from that sender, Terno offers to archive them and the ones still to come. A plain rule, not AI.",
      },
      search: {
        title: "Finding one receipt shouldn’t mean checking every account.",
        body: "Search every account and your archive as you type. The mail Terno has synced is on your computer, so it’s fast, even offline.",
      },
      agents: {
        title: "Stop pasting emails into your AI tools.",
        body: "Add Terno to Claude Code, Codex or Claude Desktop in one click, then restart the tool. They read your mail through Terno, on this computer, and change nothing unless you allow it.",
      },
    },
    /** who can read your mail (the eleventh round), right after “What matters” (the twelfth): each in plain words, as the app behaves */
    trust: {
      title: "You should know who can read your mail.",
      rows: {
        sync: { label: "Your mail", text: "syncs between your computer and your provider, never through our servers." },
        pro: { label: "Terno Pro", text: "sends the text a feature needs to the AI provider for that task. Under their API terms, Anthropic, OpenAI and TypeSafe AI don’t train on it. Our server passes it on and keeps none of it." },
        agents: { label: "Local AI tools", text: "you connect read it through Terno, only while Terno is running, and change nothing unless you allow it. Each tool’s own privacy terms apply." },
      },
      privacy: "Privacy policy",
      code: "Read the code on GitHub (Business Source License, free for personal and work email)",
    },
    /** the free app's break: what it looks like, three of its designs and themes large enough to see */
    free: {
      title: "With AI off, it’s still a full email app.",
      body: "Make it look the way you like: seven designs and twenty-six color themes, light or dark, with snippets and keyboard shortcuts for your everyday mail.",
      looks: { graphite: "The Graphite design, light", nord: "The Lumen design in the Nord theme, dark" },
    },
    links: { agents: "What agents can reach" },
    /**
     * the AI tools' connector, drawn (parts/agents-art.tsx): its words, few, and its whole sentence for assistive technology.
     * "Read only" is the app's own level (settings.agents.access.read); "running", not the app's "open": closing the last
     * window leaves Terno running
     */
    agentsArt: {
      label: "Claude Code, Codex and Claude Desktop connect over MCP to Terno on this computer, and through Terno agents can read the mail in your accounts. By default they only read, unless you allow more, and only while Terno is running.",
      computer: "On this computer",
      read: "Read only",
      more: "You can allow more",
      accounts: "Your accounts",
      running: "Only while Terno is running",
    },
    /**
     * the AI tools' part on the home page (parts/agents-ask.tsx, plan 378): a question asked in Claude, then ChatGPT, then
     * Gemini, answered from the showcase's mail through Terno. Each line's `who` leads it in bold; `from` names the
     * showcase's accounts (Personal, Northwind, Studio, Outlook) it came from. The apps' names and the tool's aren't
     * translated; the sentence for assistive technology covers all three
     */
    agentsAsk: {
      label:
        "An AI app on your computer, Claude, ChatGPT or Gemini, answering questions from your mail through Terno: what Marta and Priya asked this week, whether Isabella has paid, what’s due by Friday. It reads through Terno on this computer, read only unless you allow more, and only while Terno is running.",
      foot: "On this computer, only while Terno is running",
      pick: "Example shown",
      chats: {
        claude: {
          question: "What did Marta and Priya ask me for this week?",
          lines: [
            { who: "Marta", text: "asked whether dinner with Alex on Saturday still works.", from: "Personal" },
            { who: "Priya", text: "wants the headline to wrap after “made”, and the third photo swapped for one from the workshop shoot.", from: "Studio" },
          ],
        },
        chatgpt: {
          question: "Has Isabella paid the invoice yet?",
          lines: [{ who: "Half is on its way.", text: "She sent it by bank transfer, due to arrive by Friday. The rest follows when the product pages go live.", from: "Studio" }],
        },
        gemini: {
          question: "What’s due by Friday?",
          lines: [
            { who: "Theo", text: "wants your comments on the Q4 roadmap draft by Friday.", from: "Northwind" },
            { who: "Nadia", text: "needs your onboarding screens before Thursday’s design review.", from: "Northwind" },
          ],
        },
      },
    },
    closing: {
      title: "Your mail, made to measure.",
      body: "The email app is free for Mac and Linux. Terno Pro adds the AI.",
    },
  },
  nav: { features: "Features", pro: "Pro", pricing: "Pricing", faq: "FAQ", privacy: "Privacy", source: "Source", download: "Download", language: "Español", languageHref: "/es/", languageMenu: "Language", sourceOnGithub: "Source code on GitHub", home: "Terno home" },
  hero: {
    title: "The last email client you’ll try.",
    /** its last sentence is the AI, on the user's own key, a local model or Pro (Pro and its price are in their own sections) */
    subtitle: "Unified inbox. Instant search. Archive one email, and every one like it goes too. Fully local, no sign-up. Turn on AI, and Terno keeps track of what needs you: who’s waiting on your answer, what you promised, and who hasn’t replied.",
    /** the link above the title, down to “What matters” in Pro (the owner, 2026-11-23: it belongs in the first lines) */
    news: { tag: "New", text: "“What matters”: only the email that needs you" },
    note: "The email app is free · Mac (Apple chip or Intel) and Linux",
  },
  download: {
    mac: "Download for Mac",
    /** plan 359: the button opens a choice of the two Mac downloads, in Apple's own words (not "Apple silicon") */
    macSub: "Apple chip or Intel · macOS 13+",
    /** the choices: which Macs each one is for, and how to tell from About This Mac */
    apple: "Mac with Apple chip",
    appleSub: "M1 or later · most Macs from 2021 on",
    intel: "Mac with Intel processor",
    intelSub: "Most Macs from before 2021",
    which: "Not sure? Open the Apple menu › About This Mac. A Mac with an Apple chip lists “Chip”; an Intel Mac lists “Processor”.",
    linux: "Download for Linux",
    linuxSub: ".deb · .rpm",
    other: "Windows",
    otherSub: "Join the waitlist",
    /** plan 367: shown once Windows ships (`WINDOWS_STORE`): one button, the Store's installer picks the PC's processor */
    windows: "Download for Windows",
    windowsSub: "Windows 10+ · Microsoft Store",
    /** the owner, 2026-12-11: one main button for the visitor's computer; this menu holds the others, by name */
    others: "Other systems",
    macName: "Mac",
    windowsName: "Windows",
    linuxName: "Linux",
  },
  /**
   * “What matters” (plan 224): the feed of what needs you (plan 210), Terno Pro's lead (it runs on AI). Quoted
   * mid-sentence, bare as a name (the owner's rule).
   */
  whatMatters: {
    name: "What matters",
    title: "Hundreds of emails. A handful need you.",
    body: "“What matters” is a view that reads your email as it arrives and lists only what needs you: the bill due Friday, the client waiting on your answer, the call you said you’d make. One plain sentence each, with when. Your Inbox keeps everything else.",
    benefits: {
      tasks: {
        title: "One plain line each.",
        body: "“Review Joaquín’s draft.” “You said you’d call Emma.” “Javier wrote to you about the payments API.” Each line says what it is and when. Open it, and the email is right there.",
      },
      urgent: {
        title: "The urgent stays on top.",
        body: "What you missed comes first, then what’s due today and who’s waiting on your answer, then the week ahead. The most pressing thing is always the first line.",
      },
      promises: {
        title: "Your promises, kept.",
        body: "Write “I’ll send it Tuesday” in a reply, and it’s on the list for Tuesday, so what you said you’d do doesn’t slip your mind.",
      },
      quiet: {
        title: "The rest stays quiet.",
        body: "Newsletters and routine automated mail fold into one row at the end, and a bill that’s already paid or pays itself gets no line at all.",
      },
    },
    done: "Press D when something’s done, and it moves down to Earlier. When nothing’s left, it tells you: “You’re free until 3:00 PM.”",
    foot: "Make it the screen Terno opens on, or leave an account out of it.",
  },
  features: {
    unified: {
      title: "Every account. One inbox.",
      body: "Gmail, Outlook and any IMAP/SMTP account: one list. Every row shows which account it’s for, so you never reply from the wrong one.",
      points: ["Gmail, Outlook, any IMAP/SMTP", "Unlimited accounts", "Categories across all of them"],
    },
    local: {
      title: "No account. No cloud. Just your computer.",
      body: "Your mail syncs between your computer and your mail servers, never through ours. Your mail, the addresses you write to and the search index live on your computer.",
      points: ["Private from the first launch", "Remote images only when you ask", "Zero tracking"],
      /** the picture of where it all lives (Midnight): your computer, your mail servers, and no server of ours between them */
      map: { computer: "Your computer", kept: { mail: "Mail", contacts: "Addresses", index: "Search index" }, link: "Synced directly", servers: "Your mail servers", providers: "Gmail · Outlook · IMAP", ours: "No Terno server" },
    },
    search: {
      title: "Instant search.",
      body: "Every message, every account, every folder, archive included. Results as you type.",
      points: ["By person, subject or attachment", "Decades of mail, no wait", "Works offline"],
    },
    speed: {
      title: "Nothing waits.",
      body: "Every action lands the moment you press the key. The server catches up in the background.",
      points: ["Opens in under a second", "Light on memory and battery", "Silent when idle"],
    },
    triage: {
      title: "File one. Clear them all.",
      body: "Archive one promotion and Terno offers to clear every one like it, plus whatever comes next. One key. One undo.",
      points: ["By sender, domain or list", "A filter for the future, same step", "One undo for all of it"],
    },
    codes: {
      title: "Sign-in codes, one click.",
      body: "The code shows right on the message. Click, paste, done.",
      points: [],
    },
    themes: {
      title: "Seven designs. Twenty-six palettes.",
      body: "Warm Lumen, editorial Atelier, Apple-Mail-like macOS, rounded Luma, quiet Graphite, tactile Relief or glassy Prism, in any color theme from Solarized to Dracula. Or bring your own.",
      points: ["Light and dark in every one", "All checked for contrast", "Motion you can turn down or off"],
    },
    snippets: {
      title: "Write it once.",
      body: "Save the replies you send every week. ⌘; drops one in, name already filled.",
      points: [],
    },
    palette: {
      title: "⌘K does everything.",
      body: "Every action, folder, setting and snippet, a few letters away. What you use most comes first.",
      points: [],
    },
    agents: {
      title: "Your AI agents, every inbox.",
      body: "Connect Claude Code, Codex, Cursor or another app on your computer that runs local MCP servers, and it can search and read all your accounts through Terno. It’s on from the start, read only, and you decide whether agents may also organize, also send, or not connect at all.",
      points: ["Claude Code, Codex, Cursor, other local MCP apps", "Read only until you allow more", "Read only, organize or send: your call"],
      /** the example session beside it: the setup line, a question, Terno's tool at work, the answer */
      demo: {
        you: "You",
        agent: "Agent",
        ask: "Which invoices haven’t I paid yet? Check every account.",
        query: "invoice",
        found: "4 conversations in 3 accounts",
        answer: "Three are still open: Acme Studio, due Friday; Northwind, in your work account; and the studio rent, in your personal one.",
      },
    },
    keyboard: {
      title: "Never touch the mouse.",
      body: "Move, archive, file, reply and undo from the keyboard. Press ? for every shortcut.",
      points: [],
    },
    open: {
      title: "Don’t take our word for it.",
      body: "Terno’s source is on GitHub, under the Business Source License. See exactly what’s stored and what crosses the network.",
      points: [],
      cta: "Read the source on GitHub",
    },
  },
  /** Terno Pro (plan 97): the AI features, bought in the app. Its own key so `features` keeps one shape. */
  pro: {
    /** plan 307: monthly or yearly (plan 459: $11.99 and $94.99, the owner's prices; plan 462: pro-price.mjs's), and the terms' 14-day refund said where the price is */
    price: `${usd(PRO_PRICE.month)} a month, or ${usd(PRO_PRICE.year)} a year (${usd(YEARLY_MONTH)} a month).`,
    guarantee: "14-day money-back guarantee. [How refunds work](/terms/#refunds)",
    reply: {
      title: "Replies that sound like you.",
      body: "When someone is waiting on you, a reply is ready under their message, in your voice, or a few answers to choose from where only you can decide. Then send.",
      points: ["Learned from the mail you’ve sent", "Marks what only you can decide", "Turn rough notes into an email with ⌘J"],
    },
    ask: {
      title: "Ask your mail.",
      body: "The door code, the renewal date, who said yes. Ask in plain words, and the answer comes with links to the emails it came from. Your mail is already here, so there’s nothing to paste into a chatbot.",
      points: ["Ask a follow-up", "Or ask it to archive old mail, and check the preview first"],
    },
    followups: {
      title: "No answer? It comes back.",
      body: "Ask someone a question, archive it, and hear nothing for a few days: Terno brings it back to you, with a follow-up one click away.",
      points: [],
    },
    /** People (plan 281), shown wide between the pairs (plan 288) */
    people: {
      title: "What’s open with each person.",
      body: "People puts first the ones with something open: what they asked of you, what you promised them, conversations waiting on your answer, replies you’re waiting for in Follow-ups. Then the others you’ve written to. Choose someone to see what’s open between you and your recent conversations.",
      points: ["Longest waiting first, with how long", "Mark items Done or move them to Later, with Undo", "Search by name or address as you type"],
    },
    digest: {
      title: "Every newsletter, one page.",
      body: "Today’s newsletters folded into one page, a line each. Read what matters, then archive them all at once.",
      points: [],
    },
    summaries: {
      title: "The gist, before you read.",
      body: "New mail, except spam, gets a short summary, plus a to-do when it asks something of you. Any older conversation, one click.",
      points: [],
    },
    privacy: "Terno AI turns on by default when Pro starts, and you can keep any account from it in Settings → Accounts. With Pro, each feature sends only the mail details it needs to Claude, OpenAI or TypeSafe AI, through Terno’s relay, which stores none of it. Terno’s AI never sends an email for you.",
    /** Midnight: under Pro's title, beside the link to Pricing */
    seePricing: "See pricing",
    ownKey: "Pro is AI with no keys to set up. Without Pro, you can set up your own Claude or OpenAI key, or a compatible model on your computer, instead; a cloud provider charges for use, and the results depend on the model.",
  },
  /**
   * The owner (2026-11-30): a pricing section that says clearly what's free and what Pro adds, laid out like BoardUI's
   * pricing (a card per plan: who it's for, the price, one button, then what's in it, each with its icon), in the
   * design's own colors. Pro is bought in the app (setup or Settings → My Account), so both buttons lead to the
   * download. Prices are core's PRO_MONTHLY and PRO_YEARLY, and the yearly saving follows them (render.test.ts checks).
   * Each list's order and icons are in parts/pricing.ts.
   */
  pricing: {
    /** the owner (plan 341, honesty): free is the email app, the AI is Pro's; no line justifying the price (2026-12-07) */
    title: "Free to use. Unlock AI with Terno Pro.",
    /** what Pro's AI is (the twelfth round): its routing under Pro sends each job to a model chosen for it, Claude, OpenAI's and, for categorizing, TypeSafe AI's */
    body: "The email app is free. Terno Pro adds the AI: a set of models, each chosen for the work it does best, including the best models from OpenAI and Anthropic. One subscription covers all your accounts.",
    /** the one quiet line for own keys (plan 341: a release build offers them to anyone without Pro, Settings → AI) */
    ownKey: "Without Pro, you can use your own Claude or OpenAI key, or a compatible model on your computer, in Settings → AI. A cloud provider bills you for its use, and results depend on the model.",
    free: {
      name: "Free",
      blurb: "All your accounts in one inbox, on your computer.",
      price: "US$0",
      per: "the email app, without Terno AI",
      note: "for Mac and Linux",
      cta: "Download for free",
      /** under Free's button, as Pro's terms are under its own (the thirteenth round: the cards line up) */
      terms: "No Terno account · No card",
      use: "Free for personal and work email",
      points: {
        accounts: "Unlimited accounts, one inbox",
        search: "Instant search, even offline",
        local: "Mail stored on your computer",
        archive: "Archive similar mail together",
        looks: "Seven designs and twenty-six color themes",
        organize: "Categories and rules",
        shortcuts: "Snippets and keyboard shortcuts",
        agents: "Connect your AI agents (MCP)",
      },
    },
    pro: {
      name: "Pro",
      blurb: "Everything in Free, plus the AI behind “What matters”.",
      save: `Save ${YEARLY_SAVING}% yearly`,
      price: usd(PRO_PRICE.month),
      per: "a month",
      yearly: `or ${usd(PRO_PRICE.year)} a year (${usd(YEARLY_MONTH)} a month)`,
      /** under Pro's button: how it's bought and cancelled, then the guarantee on a line of its own */
      terms: "Subscribe in the app · Cancel anytime",
      guarantee: "[14-day money-back guarantee](/terms/#refunds)",
      cta: "Download and get Pro",
      /** under each plan's button, the other computer (the button follows the visitor's, Mac by default) */
      alsoMac: "Also for Mac",
      alsoLinux: "Also for Linux (.deb · .rpm)",
      /** plan 367: once Windows ships, the other two computers, by the visitor's (the line leads to the downloads) */
      alsoOthers: { mac: "Also for Windows and Linux", windows: "Also for Mac and Linux", linux: "Also for Mac and Windows" },
      points: {
        everything: "Everything in Free",
        /** Pro is on every device at once (the owner, 2026-12-06; apps/cloud/src/codes.ts) */
        devices: "Unlimited devices",
        whatMatters: "“What matters”, with an optional newsletter digest",
        replies: "Replies drafted with AI, in your style",
        followups: "Promises and follow-ups",
        people: "People view",
        ask: "Ask your mail",
      },
    },
  },
  /**
   * The home page's questions (plan 341, the owner's follow-up), after pricing: the topics email apps' own FAQs ask most
   * (who can read my mail, which accounts, devices and phones, cancelling and refunds, what the AI costs), each answer
   * checked in the app's code or the terms. One answer may link (`[words](href)`); FAQPage JSON-LD gives the same words.
   */
  faq: {
    title: "Questions, answered.",
    items: [
      {
        id: "stored",
        q: "Where is my mail kept? Does Terno work offline?",
        a: "On your computer. Terno syncs your mail straight from your provider into a database on this computer; your mailbox is never stored on our servers. What it has synced reads and searches offline, and what you send or archive waits in a queue and is retried when you’re back online.",
      },
      {
        id: "read",
        q: "Can anyone at Terno read my mail? Does the AI train on it?",
        a: "Your mailbox stays on your computer. Once you have Terno Pro, the text an AI feature needs passes through our server to its provider (Anthropic, OpenAI, or TypeSafe AI for sorting), and we don’t keep it. Under their API terms, Anthropic, OpenAI and TypeSafe AI don’t train on it. You can turn AI off for any account. [Privacy policy](/privacy/#ai)",
      },
      {
        id: "accounts",
        q: "Which email accounts work?",
        a: "Gmail, Outlook.com and Microsoft 365 work or school mailboxes, iCloud, and other providers that offer IMAP and SMTP with a password or an app password, such as Fastmail or Yahoo. Shared or delegated Microsoft mailboxes aren’t supported.",
      },
      {
        id: "switch",
        q: "Do I have to stop using my current email app?",
        a: "No. Add one account beside the app you use now. Archiving, folders and labels sync back to your provider, so your phone and other apps stay in step. Remove the account any time, and Terno deletes its copy on this computer.",
      },
      {
        id: "platforms",
        q: "Is there a Windows, iPhone or Android version?",
        a: "Terno runs on Macs with an Apple chip or an Intel processor (macOS 13 or later) and on Linux. Windows has a waitlist. There’s no phone app; your phone’s mail app keeps working with the same accounts. [Windows waitlist](/waitlist/)",
      },
      {
        id: "free",
        q: "What’s free, and what does Terno Pro add?",
        a: "The email app is free, for personal and work email: all your accounts in one inbox, search, rules, the designs and themes, and the connector for AI tools. Terno Pro gives you the AI with nothing to set up: “What matters”, drafted replies, promises and follow-ups, People and Ask. One subscription covers all your accounts and devices.",
      },
      {
        id: "cancel",
        q: "How do I cancel? Can I get a refund?",
        a: "You subscribe to Pro in the app and can cancel any time in Settings → My Account → Manage subscription. If it isn’t for you, email support@terno.app within 14 days of paying and you get your money back. [How refunds work](/terms/#refunds)",
      },
      {
        id: "keys",
        q: "Can I use my own AI key or a local model?",
        a: "Yes, without Pro. In Settings → AI, add your own Claude or OpenAI key, or choose a compatible model running on your computer. A cloud provider bills you for its use, and results depend on the model.",
      },
      {
        id: "code",
        q: "Can I see Terno’s code?",
        a: "Yes. It’s public on GitHub under the Business Source License: anyone can use Terno for personal and work email, and selling it, or paid services built substantially on it, needs our permission. [Read the code](https://github.com/luisiacc/terno)",
      },
      {
        id: "apple",
        q: "Why doesn’t Terno use Apple Intelligence?",
        a: "We tested Apple’s on-device model on Terno’s own tasks (macOS 26, December 2026). In our tests, about half the summaries it wrote held a claim that could make you act wrongly, two in three of its drafts added a fact or a promise you never made, and it put mail in the right category about 3 times in 10. “What matters” didn’t fit in its 4,096-token window at all. A wrong summary is worse than none, so Terno uses the models that did best in our tests. We’ll test it again as it improves.",
      },
    ],
  },
  keys: [
    { keys: ["J", "K"], label: "Next, previous" },
    { keys: ["E"], label: "Archive" },
    { keys: ["L"], label: "File in a category" },
    { keys: ["R"], label: "Reply" },
    { keys: ["/"], label: "Search" },
    { keys: ["⌘", "K"], label: "Command palette" },
    { keys: ["Z"], label: "Undo" },
    { keys: ["?"], label: "Every shortcut" },
  ],
  stats: [
    { value: "Instant", label: "search across every account" },
    { value: "0", label: "Terno servers storing your mail" },
    { value: "26", label: "color themes, in seven designs" },
  ],
  closing: {
    title: "Take back your inbox.",
    body: "The email app is free. No account. No sign-up.",
  },
  waitlist: {
    title: "Windows is coming.",
    body: "Leave your email and we’ll write once, when Terno is ready for your computer. Nothing else.",
    email: "Email",
    placeholder: "you@example.com",
    submit: "Join the waitlist",
    sending: "Joining…",
    thanks: "You’re on the list. We’ll write when it’s ready.",
    invalid: "That email doesn’t look right. Check it and try again.",
    busy: "Too many tries at once. Wait a minute and try again.",
    full: "The list is full for now. Check back soon.",
    error: "Something went wrong on our side. Try again in a moment.",
    note: "We keep your email and platform only to tell you about the release, then delete them.",
  },
  footer: {
    tagline: "The last email client you’ll try.",
    blog: "Blog",
    privacy: "Privacy",
    terms: "Terms",
    source: "Source",
    license: "License",
    copyright: "© 2026 Luisiacc LLC",
  },
  /** the app's designs by name, as its Settings call them */
  designs: { lumen: "Lumen", atelier: "Atelier", macos: "macOS", luma: "Luma", graphite: "Graphite", relief: "Relief", prism: "Prism" },
  alt: {
    flow: "Terno’s full Inbox with 43 unread conversations. What matters picks out three actions: answer Priya about the headline, reply to Marta about dinner with Alex, and comment on Theo’s Q4 roadmap.",
    hero: "Terno’s Inbox with 43 unread conversations beside “What matters”, which lists only the three that need you, each traced back to its conversation in the Inbox",
    inbox: "Terno’s unified inbox: conversations from four accounts in one list, a conversation open beside it",
    "inbox-macos": "Terno in the macOS design, compact and Apple-Mail-like",
    "inbox-atelier": "Terno in the Atelier design, with serif titles on paper",
    "inbox-lumen": "Terno in the Lumen design, the app’s default: warm paper and the brand blue",
    "inbox-luma": "Terno in the Luma design, between Lumen and macOS: Inter, rounded shapes, a blue accent",
    "inbox-graphite": "Terno in the Graphite design: neutral greys, hairlines and pill buttons",
    "inbox-relief": "Terno in the Relief design, tactile greys: raised pills, recessed tracks and soft shadows",
    "inbox-prism": "Terno in the Prism design: clear glass panes with long corners over a soft light",
    code: "A verification code shown on its message in the list, with a copy button",
    search: "Search results for “hopper ride”: more than 100 results, instantly",
    palette: "The command palette open, with archive commands matching what was typed",
    snippets: "The snippets list open over a reply, each with a preview",
    "archive-similar": "After archiving a promotion, Terno offers to archive all 14 more from the same sender",
    "file-similar": "After filing a newsletter in Reading, Terno offers to file all 84 more from it, and its future mail",
    shortcuts: "The keyboard shortcuts sheet",
    "unified-detail": "Four accounts in Terno’s sidebar and their conversations in one list, each row naming its account",
    "code-detail": "A verification code on its message in the list, with a copy button",
    "demo-draft": "“Thank him and say I remember what he told me last week.” Terno drafts a reply to Theo thanking him for booking the table and remembering that Leo thinks it’s dinner for two. The reply stays unsent.",
    "demo-ask": "“What did Isabella say about the payment?” Terno cites her October 18 invoice email and October 27 transfer confirmation. She sent $4,200 and will pay the rest when the product pages go live.",
    "ai-draft": "A reply to Theo written with AI: his message sharing the Q4 roadmap draft and asking for comments by Friday, and under it the composer with the draft that thanks him, says the comments will be in the doc by Thursday and asks whether onboarding includes the new setup step, ready to send",
    "find-detail": "Search for “payment” across accounts: the results from more than one account, each row naming its account, with the matching words highlighted",
    "ai-account": "Settings → Accounts, one account's AI, both switches off: Use AI with this account (its note: off, its mail is never sent to the AI provider) and Show in “What matters”",
    "storage-detail": "Settings → Storage: 8.0 MB used by Terno on this Mac, with a bar of what each mailbox takes",
    "agents-detail": "Settings → Agents: Allow agents on, What agents can do set to Read only, Claude Code set up with Remove, and Codex and Claude Desktop not set up yet, each with Add",
    "raycast-connector": "Raycast Agents’ New MCP Connector form, empty: Name, Transport set to HTTP, URL, HTTP Headers, OAuth Type and Description, the line “Paste a connector’s JSON configuration anywhere in this form to fill it in.”, and the Add Connector button",
    "search-detail": "Search for “hopper ride”: more than 100 results, instantly, with the matching words highlighted",
    "triage-detail": "After filing a newsletter in Reading, Terno offers to file the 84 more from it, and its future mail",
    "filed-detail": "A newsletter just filed in Reading, and under it Terno’s offer to file the 84 more from it, and its future mail",
    "archive-detail": "After archiving a promotion, Terno offers to archive the 14 more from the same sender, and its new mail",
    "palette-detail": "The command palette, with the archive commands that match what was typed",
    "snippets-detail": "The snippets list, each with a preview",
    "shortcuts-detail": "The keyboard shortcuts sheet",
    "palette-dracula": "Terno with the Apple color theme in light mode and Dracula in dark mode",
    "palette-nord": "Terno with its own color theme in light mode and Nord in dark mode",
    "palette-solarized": "Terno with Solarized in light mode and Tokyo Night in dark mode",
    "palette-catppuccin": "Terno with the Catppuccin color theme, Latte in light mode and Mocha in dark mode",
    "palette-gruvbox": "Terno with the Gruvbox color theme",
    "ai-reply": "A conversation open in Terno, with a reply ready under the last message: answers to choose from where only you can decide",
    "ai-ask": "Ask your mail answering “What did Isabella say about the payment?”, with numbered links to the emails it came from",
    "ai-what-matters": "“What matters” on its own, nothing open: its lead says how many you missed and how many are waiting on you, and under it one line each, a promise of yours that was due yesterday, requests due by a day, and people waiting on your answer since when, then today’s newsletter digest in one row",
    "wm-sheet": "“What matters”: 3 waiting on you, one line each: comment on the Q4 roadmap draft by tomorrow, answer Marta about dinner with Alex by Saturday, answer Priya about wrapping the headline, waiting since 9:06 AM; then 21 automated messages in one row",
    "wm-inbox": "Behind it, the Inbox with 43 unread conversations, all faded but the three from Theo, Marta and Priya",
    "people-page": "Isabella Grant’s page in People: what she asked you, a line each with how long it has waited; under them, your three conversations with her: Thursday’s walkthrough, her first payment and invoice 2026-044",
    "people-list": "Behind it, the People list: everyone with something open between you, longest waiting first, Isabella Grant’s row selected",
    "ai-people": "People: the people with something open between you, longest waiting first, each with what’s open and for how long; beside it, one person’s page with the two things open between you and your conversations",
    "ai-promise": "A promise you made, under its conversation, “Quote: letterpress cards”: “Was due yesterday · You said you’d call Daniel to go over the details”, with buttons to mark it done, put it off or change its day",
    "ai-followups": "A question that got no answer, back in Follow-ups with a button to write a follow-up",
    "ai-digest": "Today’s newsletters on one page, one line each, with a button to archive them all",
    "ai-summary": "A short summary above a conversation, with a to-do and a Reply button",
  },
  pages: {
    /** where a download lands when GitHub can't be reached or has no such file (plan 254) */
    download: {
      title: "Get Terno on GitHub",
      body: "We couldn’t reach the newest version just now. Every version of Terno, for Mac and Linux, is on GitHub.",
      releases: "Terno’s releases on GitHub",
    },
    /** the Linux packages (plan 254): the commands are the same in every language, so they're in the page */
    linux: {
      title: "Terno for Linux",
      description: "Download Terno, the fast, private, keyboard-first email client, for Linux: a .deb for Debian and Ubuntu and an .rpm for Fedora and RHEL, for x86-64 and arm64.",
      lead: "Packages for Debian and Ubuntu (.deb) and for Fedora and RHEL (.rpm), for Intel and AMD processors (x86-64) and ARM (arm64).",
      deb: "Debian, Ubuntu and Mint",
      rpm: "Fedora and RHEL",
      x64: "x86-64",
      arm64: "arm64",
      x64Hint: "Intel and AMD processors",
      arm64Hint: "ARM processors",
      download: "Download",
      copy: "Copy the command",
      copied: "Copied",
      install: "Open the file to install it with your software center, or from a terminal in the folder it downloaded to:",
      older: "If that folder holds an older download too, type the new file’s full name instead of the `*`.",
      which: "Not sure which processor? `uname -m` prints `x86_64` for x86-64 and `aarch64` for arm64.",
      updates: "Terno can’t update itself on Linux yet. When a new version is out, download it here and install it the same way.",
      releases: "Every version on GitHub",
      /** shown when a package's download couldn't be reached (the Worker lands on #unavailable) */
      unavailable: "We couldn’t reach that download just now. Try again in a moment, or get it from [every version on GitHub](https://github.com/luisiacc/terno/releases).",
    },
    waitlist: { title: "Join the waitlist" },
    notFound: { title: "This page doesn’t exist", body: "The link may be old or mistyped.", home: "Go to the home page" },
    /** the terms of service (Creem's review, 2026-11-23): use of the app, the site and Pro, and acceptable use of AI */
    terms: {
      title: "Terms of Service",
      intro: "These terms cover using Terno, the email app, its AI features, Terno Pro and this website. They are short, and they say plainly what you can expect from us and what we expect from you.",
      updated: "Last updated: December 14, 2026",
      contents: "On this page",
      sections: [
        {
          id: "agreement",
          title: "Who we are",
          body: [
            "Terno is made by Luisiacc LLC (“we”, “us”). By downloading or using the Terno app, subscribing to Terno Pro or using terno.app, you agree to these terms and to our [Privacy policy](/privacy/). If you use Terno for an organization, you agree for it too. If you don’t agree, don’t use Terno.",
          ],
        },
        {
          id: "license",
          title: "Using the app",
          body: [
            "The Terno app is source-available under the [Business Source License 1.1](https://github.com/luisiacc/terno/blob/main/LICENSE). In short: anyone may use it for free, for personal or business purposes, at an organization of any size; it doesn’t let you sell Terno, or a product or service whose value comes entirely or substantially from it, without our permission. [LICENSING.md](https://github.com/luisiacc/terno/blob/main/LICENSING.md) explains it, and the license’s own words decide. These terms add to that license and never take away a right it gives you.",
            "“Terno” and its logo are trademarks of Luisiacc LLC. A modified version used only inside your own organization may keep the name and icon; one you distribute or offer outside it needs its own. [TRADEMARKS.md](https://github.com/luisiacc/terno/blob/main/TRADEMARKS.md) says how a fork may use them.",
          ],
        },
        {
          id: "your-mail",
          title: "Your mail and your accounts",
          body: [
            "Terno is an app on your computer that connects to mail accounts you already have. Your mail stays yours, and you are responsible for what you send and for following the terms of your mail providers (such as Google, Apple or Microsoft). Terno keeps its copy of your mail on your computer, not on our servers, so we can’t recover anything for you. Mail that reached your provider stays on its servers, but some things can exist only on your computer, such as unsent drafts, mail waiting to be sent, your settings and your rules. Keep that computer secure and backed up.",
          ],
        },
        {
          id: "ai",
          title: "AI features",
          body: [
            "Terno’s AI features (summaries, drafted replies, “What matters”, follow-ups, Ask your mail and others) are optional. They run once Terno has AI to use: a provider or a local model you set up in Settings → AI, or Terno AI, which turns on by default when Terno Pro starts on this computer. From then on, the ones that work in the background (such as “What matters” and follow-ups) read new mail, and some recent mail already in your mailbox, on their own, wherever those features are on; you can keep any account from AI in Settings → Accounts. They run on a provider you choose, on a model on your computer, or, with Pro, on AI that Terno provides through Anthropic or OpenAI. When you use your own provider, its terms and usage policies apply as well as these.",
            "AI can be wrong. Read what it writes before you rely on it or send it. Terno’s AI never sends an email on its own: a drafted reply stays a draft until you send it. Rules you set up (such as forwarding) and AI tools you allow to send through Terno’s connector act for you. You are responsible for the mail sent from your accounts, however it was written.",
            "Terno is an independent product. It is not affiliated with or endorsed by Anthropic, OpenAI, Google, Apple or Microsoft; their names here only say which services Terno works with.",
          ],
        },
        {
          id: "acceptable-use",
          title: "Acceptable use",
          body: [
            "These rules cover everything you do with Terno, and they apply to what you ask its AI to write even if you never send it. You may not use Terno, its AI features, Terno Pro or its connector for AI tools to:",
          ],
          points: [
            "Generate, request or send **illegal content**, or anything meant to help someone break the law.",
            "Generate, request or send **abusive content**: harassment, threats, bullying, defamation, or content that promotes violence, terrorism, self-harm or hatred of people for who they are.",
            "Generate, request or send **sexual, sexually explicit or otherwise NSFW content** of any kind. Content that sexualizes minors is never allowed, and we report it where the law requires.",
            "Harass, stalk or intimidate anyone.",
            "Send spam, phishing, scams or bulk unsolicited mail, or impersonate a person or an organization to deceive someone.",
            "Create or spread malware, or try to get into accounts, systems or mail that aren’t yours.",
            "Collect, track or expose other people’s personal information without their permission or a legal right to.",
            "Infringe anyone’s copyright, trademark, privacy or other rights.",
            "Generate misleading content meant to deceive, such as fake reviews, fake documents or disinformation.",
            "Abuse Terno Pro: share or resell your access, get around its limits, or overload or attack the service Terno uses to provide AI.",
            "Break the usage policies of the AI provider your request goes to ([Anthropic](https://www.anthropic.com/legal/aup), [OpenAI](https://openai.com/policies/usage-policies/)).",
          ],
          after: [
            "If you break these rules, we may suspend or end your Pro subscription, without a refund unless the law requires one, and an AI provider may refuse your requests. If you see Terno being used this way, tell us at [support@terno.app](mailto:support@terno.app).",
          ],
        },
        {
          id: "pro",
          title: "Terno Pro",
          body: [
            "Terno Pro is a subscription that adds AI provided by Terno, with nothing to set up. Every other feature of Terno stays free, and the AI features also work without Pro on your own provider’s key or a model on your computer.",
            "Our [Privacy policy](/privacy/#pro) says what Pro’s AI sends through Terno’s service and what that service keeps.",
          ],
          points: [
            `**Price.** Pro is ${usd(PRO_PRICE.month)} a month, or ${usd(PRO_PRICE.year)} a year. The price, and any tax added for where you live, is shown at checkout before you pay.`,
            "**Payment.** Payments are handled by Creem (Armitage Labs OÜ), our reseller and merchant of record, which is the seller on your receipt and handles taxes, invoices and payment details. We never see your card.",
            "**Renewal.** Pro is billed in advance, monthly or yearly as you choose at checkout. Each billing period starts on the day you subscribed, and Pro renews automatically at the end of each one until you cancel.",
            "**Cancelling.** Cancel at any time from the app or from the link in your receipt. You won’t be charged again, and Pro keeps working until the end of the billing period you paid for.",
            "**AI use.** Pro’s AI has no monthly allowance to keep track of: use it as much as you like. To guard against faults and abuse, it pauses if an account’s use in a month goes far beyond what even heavy everyday use needs (a month of your billing period: on a yearly plan, each month of the year). The app says so when it happens, Pro’s AI resumes when the next month starts, and you can switch to your own provider meanwhile. You are never charged extra automatically.",
            "**Price changes.** If the price changes, we’ll email you at least 30 days before it applies to your subscription, so you can cancel first.",
            "**Business use.** You don’t need Pro to use Terno for work: the app is free at an organization of any size. Pro adds Terno AI.",
          ],
        },
        {
          id: "refunds",
          title: "Refunds",
          body: [
            "If Pro isn’t right for you, email [support@terno.app](mailto:support@terno.app) within 14 days of a payment and we’ll refund that payment in full, unless we ended your Pro for breaking the Acceptable use rules. Creem issues the refund, to the way you paid. After 14 days, payments aren’t refunded, but you can cancel at any time so you aren’t charged again. A refund ends Pro, and never deletes anything on your computer. None of this limits a right to a refund that the law where you live gives you.",
          ],
        },
        {
          id: "site",
          title: "This website",
          body: [
            "You may use terno.app to learn about Terno, download it and join the waitlist. Don’t try to disrupt the site, get around its limits or submit someone else’s email to the waitlist.",
          ],
        },
        {
          id: "warranty",
          title: "No warranty",
          body: [
            "Terno is provided “as is” and “as available”, without warranties of any kind, express or implied, including that it will be error-free or uninterrupted, or fit for a particular purpose, to the extent the law allows. AI features can be wrong, and the services they depend on can be unavailable.",
          ],
        },
        {
          id: "liability",
          title: "Limits on our liability",
          body: [
            "To the extent the law allows, Luisiacc LLC isn’t liable for indirect, incidental, special, consequential or punitive damages, or for lost data, profits or revenue, arising from your use of Terno. Our total liability for any claim about Terno is limited to the greater of what you paid for Terno Pro (including through Creem) in the 12 months before the claim, or US$50. Some places don’t allow these limits, so they may not all apply to you.",
          ],
        },
        {
          id: "ending",
          title: "Ending",
          body: [
            "You can stop using Terno at any time by deleting the app, and cancel Pro as described above. We may suspend or end your access to Pro if you break these terms. Sections that by their nature should last (such as No warranty and Limits on our liability) still apply afterwards.",
          ],
        },
        {
          id: "changes",
          title: "Changes",
          body: [
            "If these terms change, we’ll update this page and its date. If a change matters to a Pro subscription, we’ll email you before it takes effect; keeping Pro after that means you accept the new terms.",
          ],
        },
        {
          id: "contact",
          title: "Contact",
          body: [
            "For help, billing questions or refunds, email Luisiacc LLC at [support@terno.app](mailto:support@terno.app). For privacy questions, [privacy@terno.app](mailto:privacy@terno.app).",
          ],
        },
      ],
    },
    privacy: {
      title: "Privacy",
      intro: "Terno keeps your mailbox on your own computer or phone, and you need no Terno account unless you subscribe to Terno Pro. With Pro on two or more devices, our server also holds what they share, such as messages set to send later, encrypted so that we can’t read it. This page says exactly what the app, Terno Pro and this website do with your data.",
      updated: "Last updated: December 29, 2026",
      contents: "On this page",
      sections: [
        {
          id: "who",
          title: "Who we are",
          body: [
            "Terno is made by Luisiacc LLC (“we”). This policy covers the Terno app on every system it runs on (Mac and Linux), Terno for iPhone, now in private testing, and this website, terno.app. On an iPhone, your mail is kept on the phone, as it is on your computer; if you back the phone up to iCloud, that backup can include it. Terno’s source is public on [GitHub](https://github.com/luisiacc/terno), so you can check everything below.",
          ],
        },
        {
          id: "on-your-computer",
          title: "Your mail stays on your computer",
          body: [
            "Terno downloads your mail from your mail providers and keeps it, with the addresses you write to and hear from and the search index, in a database in your user folder on your computer. Your passwords, sign-in tokens and AI keys are encrypted with a key your system keeps for you: in the Keychain on a Mac, and in your keyring (such as GNOME Keyring or KWallet) on Linux. On a Linux system with no keyring running, that key is one built into the app instead, which protects them less.",
            "On a Mac, if you turn on Photos from Contacts in Settings → Appearance, Terno reads email addresses and photos from the Contacts app, after macOS asks you, to show each person’s photo beside their mail. It keeps them only in memory while it runs, never writes them to disk and never sends them anywhere.",
            "None of this is sent to us, except for Terno Pro: the address of a Google or Outlook account you connect (to check whether it has Pro) or that you buy or confirm Pro with, and, with Terno Pro’s AI, the text a feature needs, which passes through our server on its way to the AI provider and is never kept, and, with Pro on two or more devices, what they share, encrypted so that we can’t read it (see [Terno Pro](#pro)). There are no analytics and no tracking.",
          ],
        },
        {
          id: "connections",
          title: "Who the app talks to",
          body: ["Besides your mail providers, Terno reaches the internet only for these:"],
          points: [
            "**Your mail providers** (Gmail, iCloud, Outlook or any IMAP/SMTP server), and any sending service you add, such as SMTP2GO or Cloudflare, to fetch, send and organize your mail.",
            "**Website icons.** To show a company’s logo next to its mail, Terno asks that company’s own website for its icon. The site sees your IP address and nothing else. On by default; turn it off in Settings → Appearance.",
            "**Remote images in messages** load only when you choose to, for one message or always. The sender’s server then sees your IP address, as with any mail app.",
            "**Updates.** Where Terno can update itself, it checks GitHub for a new version after it opens and every few hours. Nothing about you or your mail is sent. In Settings → About you choose whether new versions download on their own.",
            "**AI**, only if you set up a provider or turn on Terno AI with Pro. See [AI providers](#ai) and [Terno Pro](#pro).",
            "**Terno’s server** (cloud.terno.app), for Terno Pro. When setup or Settings → My Account shows Pro, Terno may ask it for Pro’s current plans and prices, sending only your language, whether or not you’ve bought anything; like any host, the server sees your IP address. When you connect a Google or Outlook account, Terno sends it that account’s sign-in as Google or Microsoft confirmed it, so Pro starts by itself where that address has it. Everything else Terno does there starts only when you buy, restore or confirm Pro. See [Terno Pro](#pro).",
            "**Error reports**, only if you agree. See [Error reports](#errors).",
            "**Unsubscribing.** When you click Unsubscribe, Terno contacts the address the sender gave for it.",
            "**Signature pictures.** When you import a signature from Gmail, Terno fetches its pictures from the sites that host them, which see your IP address.",
            "**Calendar providers.** If you connect Google Calendar or Outlook Calendar, Terno syncs calendars and events directly with that provider. For Outlook, Terno asks Microsoft for `Calendars.ReadWrite` when you connect the calendar. Turning Calendar off pauses sync and keeps your events. Disconnecting removes the local copy of that provider’s calendars. Terno keeps unsynced edits in a Terno calendar.",
          ],
        },
        {
          id: "google",
          title: "Google user data",
          body: [
            "When you connect a Google account, Google asks you to allow Terno to:",
          ],
          points: [
            "**See your name, email address and profile picture**, to identify the account in Terno. Terno uses your name and address, not the picture.",
            "**Read, send, label and delete your Gmail mail** (the `gmail.modify` permission), so you can read, search, send, archive, label and delete your mail in Terno.",
          ],
          after: [
            "If you connect Google Calendar, or choose Email + Calendar when you add the account, Google also asks for permission to list your calendars (`calendar.calendarlist.readonly`), read and change their events (`calendar.events`), and check shared availability (`calendar.events.freebusy`). Terno uses the list to show your calendars and to know which ones you can edit. It keeps a copy of events on your device, syncs changes with Google and sends your invitation answers to Google when you respond.",
            "Terno uses this data only to provide the features you see in the app. It is stored on your computer. We don’t sell it, use it for advertising, use it to build profiles of you, or use it to develop, improve or train general AI models, and no person at Luisiacc LLC reads your mail or events. What Terno learns from how you file your mail stays on your own devices and works only for you. Below is everyone it is [shared with](#sharing), and [how it is protected](#security).",
            "Terno’s use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.",
            "Removing the account in Settings → Accounts deletes its mail and sign-in tokens from your computer and withdraws Terno’s access at Google, for Terno everywhere you use that account. If Google doesn’t confirm it, Terno tells you, and you can remove Terno yourself at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).",
          ],
        },
        {
          id: "sharing",
          title: "Who Google user data is shared with",
          body: [
            "This is everyone Terno shares, transfers or discloses Google user data to: your Gmail messages, your Google Calendar events, your Google account’s name and address, and anything made from them. Each happens only for a feature you use.",
          ],
          points: [
            "**Anthropic, OpenAI and TypeSafe AI**, if you use Terno AI with Pro: the parts of your mail and events each AI feature needs, listed under [AI providers](#ai). Some features run on their own once AI is on; you can turn most of them off one by one, or turn AI off for one account.",
            "**The AI provider you set up yourself**, if you do, with your own key: the same parts, straight from your computer.",
            "**Our server** (cloud.terno.app): this account’s address and Google’s confirmation of it, when you connect it, to check whether it has Terno Pro (this check keeps nothing for an address without Pro); its address again if you buy or confirm Pro with it, which we keep as your Pro account; what an AI feature sends, which passes through on its way to the provider and isn’t kept; and what your devices share when you use Pro on two or more, its contents encrypted so that we can’t read them. See [Terno Pro](#pro).",
            "**Cloudflare**, which runs our server, and whose email service sends your sign-in code if you confirm Pro with this account’s address. It handles this data only to provide those services to us.",
            "**Other mail and calendar services you choose.** If you send from this account through a service you add, such as SMTP2GO, Cloudflare or your own SMTP server, it receives those messages. If you move an event to an Outlook calendar, Microsoft receives it. If you have Ask your mail look for older mail, it searches your other accounts at their providers too, with words, addresses and subjects that can come from this account’s mail.",
            "**AI tools on your computer** that you connect to Terno, such as Claude: what you let them read. See [AI tools on your computer](#agents).",
            "**People and websites you deal with.** The people you write to or invite get what you send, through Google or the sending service you chose. If you set a filter or a category to forward mail, the addresses you gave get every message that matches, with its attachments. A company’s website learns that someone asked for its icon, a sender’s server that you loaded its images or unsubscribed, and a site that hosts a picture in your Gmail signature that you imported it (see [Who the app talks to](#connections)).",
            "**Apple**, only with Terno for iPhone: notifications, encrypted so that Apple can’t read who wrote or what about, and your phone’s iCloud backup, if you use one, which can include the mail and events Terno keeps on it.",
            "**The authorities**, if the law requires it. We can only hand over what our server keeps.",
          ],
          after: [
            "No one else gets it. We never sell it or give it to advertisers, data brokers or anyone who resells information, and it is never used to decide on credit or loans.",
            "**AI training.** Google user data, raw, aggregated, anonymized or derived, is never used to create, train or improve general (non-personalized) AI or machine learning models, by us or by the providers Terno AI uses: Anthropic’s and OpenAI’s API terms and TypeSafe AI’s agreement rule it out. Terno does learn from how you file your mail, to suggest where new mail goes: that stays on your own devices and works only for you. If you set up your own AI provider, choose one that doesn’t train on what you send. From version 1.1.16, Terno asks OpenRouter to use only services that don’t collect your data.",
          ],
        },
        {
          id: "security",
          title: "How we protect your data",
          body: ["These protect all your mail and events, Google user data included:"],
          points: [
            "**On its way.** Terno talks to Google, to our server and to the cloud AI services it knows by name (Anthropic, OpenAI, TypeSafe AI, OpenRouter, Groq and Together) only over encrypted connections (HTTPS, with TLS). Only an AI server whose address you type yourself, such as one on your own network, can be without it: when that address starts with `http://`.",
            "**On your computer.** Your sign-in tokens, passwords and AI keys are encrypted, as [described above](#on-your-computer); on an iPhone, their key is in its Keychain. Your mail and events are in your own user folder, which your system keeps from its other users. Terno doesn’t encrypt that database itself: turn on your system’s disk encryption, such as FileVault on a Mac, so that no one can read it from a lost or stolen computer.",
            "**Between your devices.** The contents of what they share through our server are end-to-end encrypted (AES-256), with keys only your devices hold.",
            "**On our server.** It keeps no mail or events that we can read. Sign-in codes, sessions and installations’ secrets are kept only as one-way hashes, and its logs hold no mail, addresses or names.",
            "**Who can look.** No person at Luisiacc LLC reads your mail or events, and we have no way to read what your devices share. The staff who look after Terno Pro can see your Pro account: its email address, subscription and usage totals. If you send us an email or event yourself, to get help, we use it only for that.",
            "**Only what’s needed.** Terno asks Google for the narrowest permissions its features work with, and for the calendar’s only when you connect a calendar.",
            "**How long it’s kept.** On your computer, until you remove the account or the calendar. Deleting the app alone can leave its data: [Removing your data](#delete) says how to delete all of it. On our server, for the times under [Terno Pro](#pro). With AI providers, for the times in their own terms: Anthropic and OpenAI say up to 30 days for most requests, longer for ones flagged as abuse or where the law requires it; Terno’s account at TypeSafe AI is set to keep none.",
            "**Checked from outside.** In November 2026 an independent lab tested Terno against CASA, the security assessment Google requires of apps that read Gmail, and it passed.",
          ],
          after: ["If you find a security problem, or think your data is at risk, write to [privacy@terno.app](mailto:privacy@terno.app)."],
        },
        {
          id: "ai",
          title: "AI providers",
          body: [
            "AI runs once it has a provider: one you set up in Settings → AI, or Terno AI, which turns on by default when Terno Pro starts on this computer ([below](#pro)). Its background features (such as “What matters” and follow-ups) then read new mail, and some recent mail already in your mailbox, on their own, wherever those features are on, in every account where “Use AI with this account” (Settings → Accounts) is on, as it is from the start. You can choose Anthropic, OpenAI, an OpenAI-compatible service (such as OpenRouter, Groq, Together or Azure OpenAI) or a model running on your computer (Ollama, LM Studio). Your key is stored on your computer and is sent only to that provider, with each request, so it knows the request is yours. With your own provider, requests go straight from your computer to the provider, under its privacy terms; nothing passes through us. With a model on your computer, nothing leaves it, unless you add a TypeSafe AI key for sorting into categories (below). If you choose Anthropic or OpenAI and save a key for both, Terno divides the work between them, so your mail can reach both.",
            "Once AI is on, some features run on their own as mail arrives, marked **automatic** below. You can turn most of them off one by one in Settings → AI (meeting times and files you’re asked for have no switch of their own, and say below how they stop), and turn AI off for one account with “Use AI with this account” in Settings → Accounts. That account’s mail is then never sent, though its name and address can still appear when you write a filter or a typed action. Automatic features never read mail in Spam or Trash. With your own provider, they stop at the monthly limit you set in Settings → AI; with Pro, Terno AI’s own limit in the [Terms](/terms/#pro) applies. Attachments and images are never sent, only file names where noted.",
            "What you may and may not use AI for is in the [Terms: Acceptable use](/terms/#acceptable-use).",
            "What each feature sends:",
          ],
          points: [
            "**Summaries** (automatic for new mail in your Inbox, or when you ask for one): the subject, your name and address, each message’s sender, recipients’ names and date, the newest message’s text, and shorter extracts of the earlier messages in the conversation.",
            "**“What matters”** (automatic for new mail you receive, plus a one-time look at each account’s last 14 days, up to 300 messages): the message’s text without quoted replies, its subject and time, the names of its sender and recipients, and the items already open in that conversation.",
            "**Follow-ups** (automatic for each message you send, plus a one-time look at each account’s last 30 days of sent mail, up to 300 messages): your text without quotes or signature, its subject and time, your recipients’ names, attachment file names, the message you were answering, and the promises and requests already open in that conversation.",
            "**Meeting times** (automatic while Calendar is on, for an email about a time to meet that Terno can’t work out on its own): the subject, the text and time of up to 6 recent messages in the conversation (the first 3,000 characters of each) with their senders’ names, your time zone, and the title, date and time of up to 5 events in your calendar that came from that conversation, whichever calendar they are in. It stops when you turn Calendar off, or AI off for that account.",
            "**Ask your mail** (when you ask): your question, up to three earlier questions with the start of each answer (1,000 characters), today’s date and time zone, your accounts’ names and addresses and your category names; then passages from the messages that match, usually up to 30 and up to 600 when you ask about all of them, each with its sender, date and subject. It can look a second time if the first didn’t answer you. When you ask it to do something, such as reply to an email, also the names and addresses of the people your words match, the subjects, dates and text of the conversations it looks in, and the sender, date and subject of messages its earlier answers named.",
            "**Typed actions** (when you type a command such as “archive the newsletters from last week”): what you typed, today’s date and time zone, your accounts’ names and addresses, and your category and folder names; then, to check what it matches, the sender names, domains and subjects of the matching mail, never its text.",
            "**Writing with AI** (when you ask for a draft): your instruction, the draft so far, its recipients and subject, your signature, writing instructions and style notes, attachment file names, and the conversation you’re answering. With “Learn from my sent mail” on, also a few of your earlier messages to the same person.",
            "**Files you’re asked for** (automatic when you open a reply to someone you’ve sent files): the first 4,000 characters of the message you’re answering, its date, and the names of up to 20 files you’ve sent them, with when you sent each and whether it was in this conversation, so Terno can offer to attach the one they mean. With Terno Pro, this goes to TypeSafe AI. If you added your own TypeSafe AI key, it goes there too, whether or not you use AI to sort into categories, unless your AI is a model on your computer or an OpenAI-compatible service, which then reads it instead. It stops when you turn AI off for that account.",
            "**Reply ready** (off by default): when you open a conversation waiting for your reply, its latest message and your last message there, to decide whether a reply is needed; then what Writing with AI sends.",
            "**Notes on your tone** (when you ask Terno to study your writing, then refreshed from time to time): samples of your sent mail without quotes or signatures, with recipients replaced by anonymous labels.",
            "**Newsletter digest** (off by default, once a day): the sender’s name, the subject and the opening text of up to 40 unread newsletters from the last 3 days.",
            "**Help sorting into categories** (off by default, automatic once on): for a new message Terno can’t sort on its own, the sender’s name and address, the subject, the first 600 characters of the text, your category names, any note you wrote to tell the AI what goes in one, and a few examples of each category (sender name, domain and subject). With Terno Pro, or if you add a TypeSafe AI (JEV) key in Settings → Categories, this goes to TypeSafe AI.",
            "**Writing a filter from your words:** what you typed, today’s date, your accounts’ addresses and names, and your category names.",
          ],
        },
        {
          id: "pro",
          title: "Terno Pro",
          body: [
            "Terno Pro is the subscription that adds Terno AI (see the [Terms](/terms/#pro)). Pro is the one part of Terno that uses a server of ours, at cloud.terno.app, run on Cloudflare, which, like any host, sees the IP address you connect from. That server never stores your mail in a form we can read.",
          ],
          points: [
            "**Buying.** When you start a checkout, our server sends Creem the plan you chose, a purchase reference and the web address to come back to, and keeps a record of the purchase (this installation, Creem’s checkout link and its status), even if you don’t finish. You pay on Creem’s page in your browser. Creem (Armitage Labs OÜ), our merchant of record, collects your name, email address, billing address and payment details under its own privacy policy; we never see your card. Creem then tells our server about your subscription: its ID, your customer ID at Creem, its status, its plan and its billing period. We keep each of those updates’ ID, type and time, so none is applied twice. Once you’ve paid, Terno sends our server the address of one of your mail accounts, and we keep it with the purchase so that you can restore Pro with it. Opening the billing portal or changing plan sends Creem only what that needs.",
            "**This installation.** The first time you start a checkout or ask for a Pro code, our server gives this installation a random ID and secret. Terno keeps the secret; the server keeps only a one-way hash of it, and when it was made. To stop abuse, the server counts new installations per network by a keyed one-way code made from your IP address, never the address itself, and checkouts per installation. Counts older than a day are cleared as new ones come in.",
            "**Your Pro account.** Pro is confirmed with a 6-digit code sent to the address of one of your mail accounts (Terno shows which; it can be a Google account’s address). Terno sends that address to our server, which sends the code through Cloudflare’s email service. A code expires after 10 minutes and is kept only as a one-way hash, with the address and this installation; requests older than a day are cleared as new ones come in. Once you confirm, our server keeps the address as your Pro account, even if it has no subscription yet, with a hashed session for this installation that lasts 90 days from its last use. Signing out of Pro asks our server to end the session, and it keeps a record that it ended.",
            "**Pro from a connected account.** When you connect a Google or Outlook account, Terno asks our server whether that address has Pro, with the sign-in Google or Microsoft gives Terno for it: a token they signed with your address, the account’s id with them and, for Microsoft, its tenant, carrying a one-time value our server made for this installation. Our server checks their signature, uses the token once and keeps none of it; the one-time value stops working after 15 minutes and is deleted within a day. Only an address Google or Microsoft hosts the mailbox of counts (Gmail, a Google Workspace domain Google names, Outlook.com, Hotmail, Live and MSN). If the address has Pro, this installation is signed in to it as with a code, and Terno AI turns on as it does when you restore Pro; if it doesn’t, our server creates no account and keeps no session or address. Signing out of Pro on this computer stops it happening again for that address.",
            "**Checking Pro.** While you’re signed in to Pro, Terno checks your subscription with our server from time to time and keeps a signed proof of it on your computer.",
            "**Terno AI.** It turns on by default when Terno Pro starts on this computer, after you buy Pro or restore it; buying Pro says so first. You can keep any account from it with “Use AI with this account” in Settings → Accounts. Once it’s on, Terno AI runs every AI feature, whatever provider you had set up. Each feature sends what [AI providers](#ai) lists to our server, which checks it and passes it on: to Anthropic (Claude) for drafts, Reply ready’s drafts, notes on your tone, Ask your mail’s answers, typed actions and filters; to OpenAI for what you ask Ask your mail to do, summaries, “What matters”, follow-ups, meeting times, the newsletter digest, Reply ready’s check and reading what you ask a draft to say; to TypeSafe AI for sorting into categories and for files you’re asked for. Our server doesn’t store what passes through it or write it to a log, and we never use it to train AI: its logs hold only a random request ID, the kind of request, its status and how long it took. Each provider handles what it receives under its API terms; Anthropic’s, OpenAI’s and TypeSafe AI’s say they don’t train their models on it.",
            "**Your devices.** When you use Pro on two or more devices, they keep each other in step through our server: the AI’s answers about your mail and what you do with them; pins, reminders and the senders you mute or show; your settings, categories, filters, snippets and signatures, with their pictures; the events in your Terno calendars; and the messages you’ve set to send later, with their attachments. Terno doesn’t copy your Google and Outlook calendars there, but an event you move to a Terno calendar, or a change Terno keeps in one when you disconnect, is shared like any other in it. Your devices encrypt the contents of all of it end to end before it leaves them, with a key our server never gets. We can see which of your devices use it and when, what kind of thing each item is, how big it is and when it changed, how many mail accounts they share (as codes, not addresses), and when a message is due and whether it was sent. While you add a device, we can also see the ID Gmail gave a temporary message Terno uses for that. We never see what any of it says.",
            "**How long that stays.** The AI’s answers expire after 35 days; what you did with them, which can include an item’s words, after 120 days; a message set to send later, a day after its time; and the note that it was sent, 30 days after. Expired items are then cleared in regular sweeps. Settings and calendars stay while you use Pro. After your subscription ends, all of it becomes due for deletion 180 days after your last recorded use of Pro. Settings → My Account has one switch for sharing the AI’s work and one for settings, categories and filters.",
            "**Terno for iPhone.** With Pro, Google or Microsoft can tell our server that a mailbox has something new, so that it can wake your phone. This can turn on when you allow notifications, and you can turn it off in Terno’s Settings on the phone. Google’s notice carries your address and a change number, Microsoft’s an account and message ID; our server discards them and never connects to your mailbox. For this it keeps your phone’s notification token from Apple, for 30 days after the phone last renewed it (it is also how your devices wake the phone to stay in step, so it can outlast turning this off); a code for each mailbox and, for Outlook, the ID of Microsoft’s notices about it; and one-way codes of recent notices, so that none alerts you twice. When your computer sends your phone an alert, the sender and subject are encrypted so that only your phone can read them.",
            "**Usage records.** For each AI request, our server records which feature asked, the provider and model, the tokens used, the cost (or its estimate) and how long it took, never what was sent or answered. Each request’s own record is cleared after a day, as new ones come in; totals by account and month, and for Terno AI as a whole, are kept, to apply Pro’s limit and to see what Terno AI costs.",
            "**Errors.** If our server itself fails, it sends Sentry a report on its own (the app’s error report setting covers the app, not the server): the kind of error, where in our code it happened, which part of the server was asked (such as checkout), a random request ID, the time and the server’s version. Never your mail, your address, your account or your installation.",
            "**Keeping and deleting.** Ending Pro or deleting Terno doesn’t erase what our server keeps: your Pro account, its installations, purchases, subscription and sessions, Creem’s updates about them and the usage totals. To have them deleted, email [privacy@terno.app](mailto:privacy@terno.app), and we’ll delete everything the law doesn’t require us to keep. Creem keeps its own records of your payments, as the law requires of it; ask Creem about those.",
          ],
        },
        {
          id: "agents",
          title: "AI tools on your computer",
          body: [
            "On a Mac and on Linux, Terno includes a connector (MCP) that AI tools on your computer, such as Claude, can use to reach your mail and, while Calendar is on, your calendars and events, Google’s and Outlook’s included. It is on from the start, read only, and Settings → Agents is where you choose what those tools may do: only read, also organize (archive, categorize, filters, drafts and changes to events), or also send, or turn it off. While it is off, nothing listens for them. It can’t be reached from the network: only programs running as you on your computer, holding a key kept in your Terno folder, can use it, the same programs that could open your mail files directly. What those tools do with your mail and events is up to them and their provider.",
          ],
        },
        {
          id: "errors",
          title: "Error reports",
          body: [
            "When something goes wrong, Terno asks before sending a report, and you can see exactly what it holds first. In Settings you can choose Never instead, or Always, which sends each report without asking, along with any from the past week you haven’t decided on. A report holds the error and where in Terno’s code it happened; the steps just before it, as codes (such as which view or dialog was open); the versions of the app and of what runs it; the operating system, its version, the processor type and memory; your language; how many accounts you have of each kind; how long Terno had been running and how often the error repeated; a random ID for that run of Terno; and a random ID for your installation, which you can reset. Some of these are left out when Terno doesn’t know them. It never holds your mail, addresses, names or subjects. Reports go to Sentry, the service we use to track errors.",
            "Terno keeps its own logs on your computer, limited in size. They don’t contain your mail or addresses.",
          ],
        },
        {
          id: "delete",
          title: "Removing your data",
          body: [
            "Removing an account in Settings → Accounts deletes its mail, sign-in tokens and pictures from Terno’s mailbox. To remove everything at once, quit Terno and delete its folder: `~/Library/Application Support/Terno` on a Mac, `~/.config/Terno` on Linux (or `$XDG_CONFIG_HOME/Terno` if you set it). On a Mac, also delete the Keychain item “Terno Safe Storage”; on Linux, Terno’s entry in your keyring. What our server keeps for Terno Pro, and how to have it deleted, is under [Terno Pro](#pro).",
          ],
        },
        {
          id: "site",
          title: "This website",
          body: [
            "This site is served by Cloudflare. It has no cookies and no ads, and only one script that isn’t ours: Cloudflare Web Analytics, which counts page views. For each page you open, it tells Cloudflare things such as the page’s address, the page that led you to it, your country, browser, operating system and kind of device, and how quickly the page loaded and responded. It keeps nothing in your browser, and Cloudflare says it doesn’t use your IP address or browser details to tell you apart from anyone else. Cloudflare keeps these reports for seven days, then only a sample of them. We see totals, such as which pages people read and how fast they load.",
            "It counts downloads. A click on a download button adds one to that day’s count for the file, as a browser’s or, when the request says it’s a bot, a bot’s. When a browser is sent to a file, it also adds one to three separate counts for that file: the country Cloudflare places you in, where the click came from (a page of this site, or a kind of site such as a search engine, never its address) and your kind of computer. Nothing that tells one person from another is stored with those counts: not your IP address, not your browser’s details. The Terno app itself counts nothing.",
            "Besides those counts, it stores only what you give the waitlist: your email address, the platform you chose and the time you joined. That is deleted once we write to tell you Terno is ready for your platform, or sooner if you ask. Your IP address is used for a moment to stop abuse and is not stored, and the server doesn’t log what you submit.",
          ],
        },
        {
          id: "children",
          title: "Children",
          body: ["Terno isn’t directed to children under 13, and we don’t knowingly collect their data."],
        },
        {
          id: "changes",
          title: "Changes",
          body: ["If this policy changes, we’ll update this page and its date. Important changes will also be in the app’s release notes."],
        },
        {
          id: "contact",
          title: "Contact",
          body: ["For questions about privacy, or to have your waitlist entry or your Terno Pro records removed, email Luisiacc LLC at [privacy@terno.app](mailto:privacy@terno.app)."],
        },
      ],
    },
  },
  shot: { appearance: "Picture appearance", light: "Light", dark: "Dark", enlarge: "Enlarge picture", close: "Close" },
  preview: { label: "Design preview", of: "of" },
};

export type SiteCopy = typeof en;

/**
 * Plan 367: what changes once Windows ships (`WINDOWS_STORE`, the day it went live as `since`): every place that names
 * the systems Terno runs on, the policies' Windows facts (plans 365, 366), the waitlist's end, and their dates.
 */
export const enWindows = (since: Date): WindowsCopy => {
  const format = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(since);
  const updated = `Last updated: ${format({ dateStyle: "long" })}`;
  return {
    set: {
      "hero.note": "The email app is free · Mac (Apple chip or Intel), Windows and Linux",
      "pricing.free.note": "for Mac, Windows and Linux",
      ...(isLater(since, POLICY_DATES.terms) && { "pages.terms.updated": updated }),
      ...(isLater(since, POLICY_DATES.privacy) && { "pages.privacy.updated": updated }),
    },
    swaps: [
      ["meta.description", "an email app for Mac and Linux that", "an email app for Mac, Windows and Linux that"],
      ["calm.phone.lead", "Terno is for Mac and Linux.", "Terno is for Mac, Windows and Linux."],
      ["calm.closing.body", "The email app is free for Mac and Linux. Terno Pro adds the AI.", "The email app is free for Mac, Windows and Linux. Terno Pro adds the AI."],
      ["faq.items.4.a", "(macOS 13 or later) and on Linux. Windows has a waitlist.", "(macOS 13 or later), on Windows 10 and later (from the Microsoft Store) and on Linux."],
      ["faq.items.4.a", " [Windows waitlist](/waitlist/)", ""],
      ["pages.terms.sections.7.body.0", "learn about Terno, download it and join the waitlist. Don’t try to disrupt the site, get around its limits or submit someone else’s email to the waitlist.", "learn about Terno and download it. Don’t try to disrupt the site or get around its limits."],
      ["pages.privacy.sections.0.body.0", "on every system it runs on (Mac and Linux)", "on every system it runs on (Mac, Windows and Linux)"],
      ["pages.privacy.sections.1.body.0", "in the Keychain on a Mac, and in your keyring", "in the Keychain on a Mac, by Windows’ data protection for your account on Windows, and in your keyring"],
      // the Store updates what it installs (the Store build leaves self-updating to it)
      ["pages.privacy.sections.2.points.3", "In Settings → About you choose whether new versions download on their own.", "In Settings → About you choose whether new versions download on their own. On Windows, the Microsoft Store updates Terno, as it does its other apps."],
      ["pages.privacy.sections.8.body.0", "On a Mac and on Linux, Terno includes a connector (MCP)", "Terno includes a connector (MCP)"],
      // the folder the Store copy keeps its profile in (plan 368: outside the package, so an uninstall leaves it), as the Mac's and Linux's are named
      ["pages.privacy.sections.10.body.0", "`~/Library/Application Support/Terno` on a Mac, `~/.config/Terno` on Linux", "`~/Library/Application Support/Terno` on a Mac, `%USERPROFILE%\\.terno` on Windows, `~/.config/Terno` on Linux"],
      [
        "pages.privacy.sections.11.body.2",
        "Besides those counts, it stores only what you give the waitlist: your email address, the platform you chose and the time you joined. That is deleted once we write to tell you Terno is ready for your platform, or sooner if you ask. Your IP address is used for a moment to stop abuse and is not stored, and the server doesn’t log what you submit.",
        `Until ${format({ month: "long", year: "numeric" })} the site also had a waitlist, which kept the email address, the platform chosen and the time of joining of each person who joined. It takes no new addresses. Each address we have is used once, to tell that person Terno is ready for the platform they chose, and is then deleted, or sooner if you ask. Your IP address is used for a moment to stop abuse and is not stored. The Windows download button takes you to the Microsoft Store’s installer, on Microsoft’s site and under Microsoft’s own privacy terms.`,
      ],
    ],
  };
};
