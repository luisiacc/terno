/** Plan 292: the committed demo corpus holds every rule, builds the same twice, and has what the AI features need. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { demoCorpusDataset } from "./load";
import { DEMO_CORPUS_DIR, readCorpusSources } from "./node";
import { inertDomain, linkProblems, REAL_BRANDS, REAL_LINK_PATHS, validateBulk, validateThreads, validateWorld } from "./rules";
import type { Seed } from "./types";

const { sources } = readCorpusSources(DEMO_CORPUS_DIR);
const seeds: Seed[] = readdirSync(join(DEMO_CORPUS_DIR, "seeds"))
  .filter((f) => /^batch-\d+\.json$/.test(f))
  .flatMap((f) => JSON.parse(readFileSync(join(DEMO_CORPUS_DIR, "seeds", f), "utf8")) as Seed[]);
const data = demoCorpusDataset(sources);
const anchor = Date.parse(sources.world.anchor);
const DAY = 86_400_000;
const written = data.messages.filter((m) => !m.bulk);

describe("the written demo mailbox (plan 292)", () => {
  it("passes every rule, and every seed was written", () => {
    const errors = [...validateWorld(sources.world), ...validateThreads(sources.world, sources.threads, seeds, sources.lists), ...validateBulk(sources.world, sources.bulk, sources.spam)].filter((i) => i.level === "error");
    expect(errors).toEqual([]);
  });

  it("builds the same mailbox twice", () => {
    expect(JSON.stringify(demoCorpusDataset(sources))).toBe(JSON.stringify(data));
  });

  it("is a real mailbox's size and mix: mostly English, a sixth or so Spanish, most of it machine mail", () => {
    expect(written.length).toBeGreaterThanOrEqual(2_500);
    expect(data.messages.length).toBeGreaterThanOrEqual(6_000);
    const spanish = written.filter((m) => sources.world.accounts[m.accountIndex]!.lang === "es").length / written.length;
    expect(spanish).toBeGreaterThan(0.08);
    expect(spanish).toBeLessThan(0.25);
  });

  it("has his sent mail of the last month for the follow-up scan, and every planted scenario", () => {
    expect(data.messages.filter((m) => m.isSent && anchor - m.date <= 30 * DAY).length).toBeGreaterThanOrEqual(150);
    const written = new Set(sources.threads.map((t) => t.id));
    const planted = seeds.filter((s) => s.plant);
    expect(planted.filter((s) => !written.has(s.id)).map((s) => s.id)).toEqual([]);
    expect(new Set(planted.map((s) => s.plant))).toEqual(new Set(["since", "top", "owner-promise", "promise-to-owner", "awaiting", "deadline", "waiting-on-you", "facts"]));
  });

  it("keeps ids unique: Message-IDs across the corpus, provider ids per account", () => {
    expect(new Set(data.messages.map((m) => m.rfcMessageId)).size).toBe(data.messages.length);
    expect(new Set(data.messages.map((m) => `${m.accountIndex}:${m.providerMsgId}`)).size).toBe(data.messages.length);
  });

  it("puts the demo day's newsletters among the newest, unread and in the Inbox, never in Updates", () => {
    const today = data.messages.filter((m) => m.listId && m.bulk && anchor - m.date < DAY);
    expect(today.length).toBeGreaterThan(0);
    for (const m of today) {
      expect(m).toMatchObject({ isRead: false, inInbox: true });
      expect(m.gmailLabels ?? []).not.toContain("CATEGORY_UPDATES");
    }
  });

  it("names in demo.json only what the mail holds (revision 8)", () => {
    const { manifest } = readCorpusSources(DEMO_CORPUS_DIR);
    expect(manifest).not.toBeNull();
    const p = manifest!.prepare;
    const bySubject = new Map(sources.threads.map((t) => [t.subject, t]));
    const named = [...p.since, p.sinceWhole, ...p.summaries, ...p.spanishReply, ...p.ask.flatMap((a) => a.cites)];
    expect(named.filter((s) => !bySubject.has(s))).toEqual([]);
    // the since conversations end in mail from others, unread, after mail he read
    for (const s of [...p.since, p.sinceWhole]) {
      const t = bySubject.get(s)!;
      expect(t.messages.at(-1)!).toMatchObject({ read: false });
      expect(t.messages.some((m) => m.from !== "me" && m.read)).toBe(true);
    }
    for (const s of p.spanishReply) expect(bySubject.get(s)!.lang).toBe("es");
    for (const a of p.ask) {
      const text = a.cites.map((s) => bySubject.get(s)!.messages.map((m) => m.text).join("\n")).join("\n");
      expect(a.facts.filter((f) => !text.includes(f))).toEqual([]);
    }
    // the starter rule's sender and the learning example's mail exist, and so does the category
    expect(data.messages.some((m) => m.from.email === manifest!.rule.from)).toBe(true);
    expect(data.messages.some((m) => m.from.email === manifest!.learningSender)).toBe(true);
    expect(data.categories.map((c) => c.name)).toContain(manifest!.rule.category);
    expect(data.messages.some((m) => m.from.email.endsWith(`@${p.ruleRequest.split(" ").at(-1)}`))).toBe(true);
  });

  it("reads like people: few em dashes, no message twice", () => {
    expect(written.filter((m) => m.bodyText.split("\n\n")[0]!.includes("—")).length / written.length).toBeLessThan(0.1);
    const bodies = sources.threads.flatMap((t) => t.messages.map((m) => m.text.trim()).filter((s) => s.split(/\s+/).length > 12));
    expect(bodies.length - new Set(bodies).size).toBe(0);
  });
});

describe("real app brands in the written mailbox (plan 329)", () => {
  const { manifest } = readCorpusSources(DEMO_CORPUS_DIR);
  /** a machine message's brand, by its sender (every brand writes from one address) */
  const brandBySender = new Map(sources.world.brands.map((b) => [b.fromEmail, b.id]));
  const brandOf = (m: (typeof data.messages)[number]) => (m.bulk && !m.isSpam ? brandBySender.get(m.from.email) : undefined);
  const realOwner = (host: string) => Object.entries(REAL_BRANDS).find(([, b]) => b.domain === host)?.[0];
  const hostsIn = (text: string) => [...text.matchAll(/(?:https?:)?\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map((x) => x[1]!.toLowerCase());

  it("makes nine app brands real and leaves the rest fictional, 1Password among them", () => {
    const real = sources.world.brands.filter((b) => REAL_BRANDS[b.id]);
    expect(real.map((b) => b.name).sort()).toEqual(["Airbnb", "Calendly", "Deliveroo", "Figma", "GitHub", "Linear", "Strava", "Stripe", "Uber"]);
    for (const b of real) expect(b).toMatchObject({ name: REAL_BRANDS[b.id]!.name, domain: REAL_BRANDS[b.id]!.domain, fromEmail: REAL_BRANDS[b.id]!.sender });
    expect(sources.world.brands.find((b) => b.id === "lockstep")!.domain).toMatch(/\.example$/);
  });

  it("puts a real domain only in its own brand's mail, as its sender and its links; every other address and host is inert", () => {
    const wrong: string[] = [];
    for (const m of data.messages) {
      const brand = brandOf(m);
      for (const a of [m.from, ...m.to, ...m.cc, ...m.bcc]) {
        const domain = a.email.split("@")[1]!;
        if (inertDomain(domain)) continue;
        if (!(brand && REAL_BRANDS[brand] && a === m.from && a.email === REAL_BRANDS[brand]!.sender)) wrong.push(`${m.subject}: address ${a.email}`);
      }
      for (const host of hostsIn(`${m.subject}\n${m.bodyText}\n${m.bodyHtml ?? ""}`)) {
        if (host.endsWith(".example")) continue;
        if (realOwner(host) !== brand || !brand) wrong.push(`${m.subject}: ${host}`);
      }
    }
    expect(wrong).toEqual([]);
    // each real brand's mail is there, from its own sender
    for (const b of Object.values(REAL_BRANDS)) expect(data.messages.some((m) => m.from.email === b.sender), b.name).toBe(true);
  });

  it("links a real domain only to a generic page, by a plain link: nothing on it loads by itself", () => {
    expect(data.messages.flatMap((m) => linkProblems(`${m.subject}\n${m.bodyText}`, m.bodyHtml, brandOf(m)).map((p) => `${m.subject}: ${p}`))).toEqual([]);
    const real = new Set(Object.values(REAL_BRANDS).map((b) => b.domain));
    // scheme, host, path and anything after, as written
    const urls = data.messages.flatMap((m) => [...`${m.bodyText}\n${m.bodyHtml ?? ""}`.matchAll(/(https?):\/\/([^/\s"'<>?#]+)([^\s"'<>?#]*)([^\s"'<>]*)/g)]);
    const onReal = urls.filter((u) => real.has(u[2]!.toLowerCase()));
    expect(onReal.length).toBeGreaterThan(1000);
    expect(onReal.filter(([, scheme, , path, rest]) => scheme !== "https" || rest || !REAL_LINK_PATHS.includes(path || "/")).map((u) => u[0])).toEqual([]);
    const resources = data.messages.flatMap((m) => [...(m.bodyHtml ?? "").matchAll(/(?:src|srcset|background)\s*=\s*["']?[^"'>]*|url\([^)]*\)/gi)].map((x) => x[0]));
    expect(resources.filter((r) => hostsIn(r).some((h) => real.has(h)))).toEqual([]);
  });

  it("keeps what the loader makes itself on .example: Message-IDs, List-Ids and unsubscribe addresses (revision 4)", () => {
    const bulk = data.messages.filter((m) => m.bulk);
    expect(bulk.filter((m) => !m.rfcMessageId.split("@")[1]!.endsWith(".example")).map((m) => m.rfcMessageId)).toEqual([]);
    expect(bulk.filter((m) => m.listId && !m.listId.endsWith(".example")).map((m) => m.listId)).toEqual([]);
    const unsubscribes = bulk.filter((m) => m.unsubscribe);
    expect(unsubscribes.some((m) => m.from.email === REAL_BRANDS["stride-log"]!.sender)).toBe(true);
    expect(unsubscribes.filter((m) => !/^mailto:[^@]+@[a-z0-9.-]+\.example\?/.test(m.unsubscribe!.mailto ?? "") || m.unsubscribe!.url).map((m) => m.from.email)).toEqual([]);
  });

  it("names GitHub in the starter rule and Uber in the rule demo, whose sender mails receipts, offers and rating requests", () => {
    expect(manifest!.rule).toEqual({ name: "GitHub → Dev", from: "notifications@github.com", category: "Dev" });
    expect(manifest!.prepare.ruleRequest).toBe("archive ride receipts from uber.com");
    const uber = data.messages.filter((m) => m.from.email === "noreply@uber.com").map((m) => m.subject);
    // the count is every receipt in the mailbox: a rule that also takes an older offer matches more (Codex code review)
    const receipts = uber.filter((s) => s.includes("trip with Uber")).length;
    expect(manifest!.prepare.ruleCheck).toEqual({ include: "trip with Uber", exclude: ["your next ride", "How was your ride"], count: receipts });
    for (const phrase of manifest!.prepare.ruleCheck!.exclude) expect(uber.some((s) => s.includes(phrase)), phrase).toBe(true);
    expect(uber.filter((s) => manifest!.prepare.ruleCheck!.exclude.some((x) => s.includes(x))).length).toBe(uber.length - receipts);
  });

  it("lands Stripe's payouts and paid invoices on Acme Studio, in English, about weekly", () => {
    const acme = sources.world.accounts.findIndex((a) => a.key === "acme");
    const stripe = data.messages.filter((m) => m.from.email === "notifications@stripe.com");
    expect(new Set(stripe.map((m) => m.accountIndex))).toEqual(new Set([acme]));
    expect(stripe.filter((m) => /^Your payout of £\d{1,2},\d{3}\.\d\d is on the way$/.test(m.subject)).length).toBeGreaterThan(20);
    const invoices = stripe.filter((m) => /^Invoice ACME-\d{6} was paid by /.test(m.subject)).map((m) => m.subject.split(" ")[1]);
    expect(invoices.length).toBeGreaterThan(20);
    // an invoice is paid once (Codex code review: four digits drew the same number for two clients)
    expect(new Set(invoices).size).toBe(invoices.length);
    const weeks = (anchor - Math.min(...stripe.map((m) => m.date))) / (7 * DAY);
    expect(stripe.length / weeks).toBeGreaterThan(0.7);
    expect(stripe.length / weeks).toBeLessThan(1.5);
  });
});
