import type { Address } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { ContactMessage } from "../autocomplete-source";
import { SliceClock } from "../instant/slices";
import { ContactIndex, typoReach, type PeopleLookup } from "./contacts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 13);
let nextId = 1;
const me: Address = { name: "Me", email: "me@acme.test" };
const received = (from: Address, o: Partial<ContactMessage> = {}): ContactMessage => ({ id: nextId++, accountId: 1, date: NOW - DAY, sent: false, spam: false, draft: false, trash: false, from, to: [me], cc: [], bcc: [], ...o });
const sent = (to: Address[], o: Partial<ContactMessage> = {}): ContactMessage => ({ id: nextId++, accountId: 1, date: NOW - DAY, sent: true, spam: false, draft: false, trash: false, from: me, to, cc: [], bcc: [], ...o });

async function built(messages: ContactMessage[], later: ContactMessage[] = []): Promise<ContactIndex> {
  const c = new ContactIndex({ now: () => NOW });
  c.beginBuild({ epoch: "e", seq: 0 });
  for (const m of messages) c.add(m);
  await c.finishBuild(new SliceClock({}));
  for (const m of later) c.add(m);
  c.setOwn([me]);
  return c;
}

const emails = (hits: PeopleLookup["exact"]) => hits.map((h) => h.email);
const samWork = { name: "Sam Esterin", email: "sam@work.example" };
const samHome = { name: "Sam Esterin", email: "sam.esterin@home.example" };
const samWu = { name: "Sam Wu", email: "sam.wu@x.test" };
const bob = { name: "Bob Estrein", email: "bob@estrein.test" };

describe("lookupPeople (plan 446)", () => {
  it("the owner's Sam: a typo with two addresses is two suggestions and no exact match, even beside someone who has the typed word", async () => {
    const c = await built([sent([samWork]), received(samHome, { accountId: 2 }), received(samWu), received(bob)]);
    const r = c.lookupPeople("sam estrein");
    expect(r.exact).toEqual([]);
    expect(new Set(emails(r.suggested))).toEqual(new Set([samWork.email, samHome.email]));
    expect(r.suggested.find((h) => h.email === samHome.email)).toEqual({ name: "Sam Esterin", email: samHome.email, accounts: [2] });
    expect(r.complete).toBe(true);
    // spelled right: both addresses exactly, nothing suggested
    const right = c.lookupPeople("Sam Esterin");
    expect(new Set(emails(right.exact))).toEqual(new Set([samWork.email, samHome.email]));
    expect(right.suggested).toEqual([]);
  });

  it("every word on one person, whole tokens only, and nobody cut", async () => {
    const sams = Array.from({ length: 30 }, (_, i) => received({ name: `Sam Person${i}`, email: `sam${i}@x.test` }));
    const c = await built([...sams, received(samWork), received(samWu)]);
    expect(emails(c.lookupPeople("sam").exact)).toHaveLength(32);
    expect(emails(c.lookupPeople("sam wu").exact)).toEqual([samWu.email]);
    expect(emails(c.lookupPeople("Wu, Sam").exact)).toEqual([samWu.email]);
    expect(c.lookupPeople("este").exact).toEqual([]);
    expect(c.lookupPeople("sam nobody").exact).toEqual([]);
    expect(c.lookupPeople("  ")).toEqual({ exact: [], suggested: [], complete: true });
  });

  it("names and address pieces count; initials and a domain's label never do, nor a typo of one", async () => {
    const ann = { name: "Ann Lee", email: "ann.k@acmecorp.test" };
    const dolores = { name: "Dolores O'Neil", email: "dolo@x.test" };
    const c = await built([received(ann), received(dolores)]);
    expect(emails(c.lookupPeople("ann").exact)).toEqual([ann.email]);
    expect(emails(c.lookupPeople("ann.k").exact)).toEqual([ann.email]);
    expect(emails(c.lookupPeople("dolo").exact)).toEqual([dolores.email]);
    expect(emails(c.lookupPeople("dolores o'neil").exact)).toEqual([dolores.email]);
    expect(emails(c.lookupPeople("DOLORES O’NEIL").exact)).toEqual([dolores.email]);
    expect(c.lookupPeople("acmecorp")).toEqual({ exact: [], suggested: [], complete: true });
    expect(c.lookupPeople("ann acmecorp").exact).toEqual([]);
    expect(c.lookupPeople("ann acmecorp").suggested).toEqual([]);
    expect(c.lookupPeople("acmecorq").suggested).toEqual([]);
    expect(c.lookupPeople("al").exact).toEqual([]);
  });

  it("a whole address names that address only", async () => {
    const c = await built([received(samWork), received(samHome)]);
    expect(c.lookupPeople("SAM@work.example")).toEqual({ exact: [{ name: "Sam Esterin", email: samWork.email, accounts: [1] }], suggested: [], complete: true });
    expect(emails(c.lookupPeople("<sam@work.example>").exact)).toEqual([samWork.email]);
    expect(c.lookupPeople("sam@work.exampel")).toEqual({ exact: [], suggested: [], complete: true });
    expect(c.lookupPeople("sam@")).toEqual({ exact: [], suggested: [], complete: true });
    expect(c.lookupPeople(me.email).exact).toEqual([]);
  });

  it("never the user, someone only seen in spam, someone known only through accounts the AI may not read, or anyone outside the scope", async () => {
    const spammer = { name: "Prince Esterin", email: "prince@x.test" };
    const other = { name: "Sam Esterin", email: "sam@other.test" };
    const c = await built([received(me), received(spammer), received(samWork), received(samHome, { accountId: 2 }), received(other, { accountId: 3 }), received(samWork, { accountId: 3 })]);
    c.markSpam([spammer.email]);
    expect(c.lookupPeople("me").exact).toEqual([]);
    expect(emails(c.lookupPeople("esterin").exact)).not.toContain(spammer.email);
    expect(new Set(emails(c.lookupPeople("sam esterin", { excludeAccounts: [2] }).exact))).toEqual(new Set([samWork.email, other.email]));
    expect(new Set(emails(c.lookupPeople("sam esterin", { accounts: [2, 3] }).exact))).toEqual(new Set([samHome.email, other.email, samWork.email]));
    expect(new Set(emails(c.lookupPeople("sam esterin", { accounts: [2] }).exact))).toEqual(new Set([samHome.email]));
    // within the scope only through an account the AI may not read: not named
    expect(new Set(emails(c.lookupPeople("sam esterin", { accounts: [3], excludeAccounts: [3] }).exact))).toEqual(new Set());
    expect(emails(c.lookupPeople("sam esterin", { accounts: [] }).exact)).toEqual([]);
    expect(c.lookupPeople("sam estrein", { accounts: [2] }).suggested.map((h) => h.email)).toEqual([samHome.email]);
    expect(c.lookupPeople("sam esterin").exact.find((h) => h.email === samWork.email)!.accounts).toEqual([1, 3]);
    // a spam sender you wrote to is someone
    const written = await built([sent([spammer]), received(spammer, { spam: true })]);
    written.markSpam([spammer.email]);
    expect(emails(written.lookupPeople("prince").exact)).toEqual([spammer.email]);
  });

  it("typos: one edit for 4–5 letters, two from 6, none under 4; a swap is one; fewer edits first", async () => {
    expect([3, 4, 5, 6, 12].map(typoReach)).toEqual([0, 1, 1, 2, 2]);
    const anna = { name: "Anna Berg", email: "anna@x.test" };
    const tomas = { name: "Tomás Núñez", email: "tn@x.test" };
    const esteban = { name: "Esteban Ruiz", email: "er@x.test" };
    const c = await built([received(anna), received(tomas), received(esteban), received(samHome)]);
    expect(emails(c.lookupPeople("anan").suggested)).toEqual([anna.email]);
    expect(emails(c.lookupPeople("anaa berg").suggested)).toEqual([anna.email]);
    expect(c.lookupPeople("aaaa").suggested).toEqual([]);
    expect(emails(c.lookupPeople("tomsa").suggested)).toEqual([tomas.email]);
    expect(c.lookupPeople("tmsa").suggested).toEqual([]);
    expect(c.lookupPeople("tom").suggested).toEqual([]);
    expect(emails(c.lookupPeople("nunes").suggested)).toEqual([tomas.email]);
    expect(emails(c.lookupPeople("esxerim").suggested)).toEqual([samHome.email]);
    expect(c.lookupPeople("esxxrim").suggested).toEqual([]);
    // "estebun" is one from Esteban, two from Esterin
    expect(emails(c.lookupPeople("estebun").suggested)).toEqual([esteban.email, samHome.email]);
    // a short word still has to be exact beside a long one
    expect(c.lookupPeople("sma estrein").suggested).toEqual([]);
  });

  it("finds people who arrived after the build (the delta) exactly and by a typo", async () => {
    const c = await built([received(samWu)], [received(samHome)]);
    expect(c.deltaSize).toBeGreaterThan(0);
    expect(emails(c.lookupPeople("sam esterin").exact)).toEqual([samHome.email]);
    expect(emails(c.lookupPeople("sam estrein").suggested)).toEqual([samHome.email]);
  });

  it("incomplete when a scoped or excluded account is past the 32 the index tells apart", async () => {
    const many = Array.from({ length: 33 }, (_, i) => received({ name: `Sam Many${i}`, email: `many${i}@x.test` }, { accountId: 100 + i }));
    const c = await built(many);
    expect(c.lookupPeople("sam", { accounts: [100] }).complete).toBe(true);
    const past = c.lookupPeople("sam", { accounts: [132] });
    expect(past.complete).toBe(false);
    // seen only there: not named while that account is excluded, as it can't be told apart
    const off = c.lookupPeople("sam", { excludeAccounts: [132] });
    expect(off.complete).toBe(false);
    expect(emails(off.exact)).not.toContain("many32@x.test");
    expect(emails(c.lookupPeople("sam").exact)).toContain("many32@x.test");
  });

  it("a name counts only in the accounts it was seen in: another account's name for an address neither matches nor shows (Codex review)", async () => {
    const email = "sam@x.example";
    const c = await built([received({ name: "", email }, { accountId: 1 }), received({ name: "Sam Secret", email }, { accountId: 2 })]);
    const restored = new ContactIndex({ now: () => NOW });
    expect(await restored.restore(await c.snapshot("test", new SliceClock({})), "test", new SliceClock({}))).toBe(true);
    restored.setOwn([me]);
    for (const x of [c, restored]) {
      // Work knows the address only: Personal's name for it isn't Work's, scoped or with Personal's AI off
      expect(x.lookupPeople("sam secret", { accounts: [1] })).toEqual({ exact: [], suggested: [], complete: true });
      expect(x.lookupPeople("secret", { excludeAccounts: [2] }).exact).toEqual([]);
      expect(x.lookupPeople("sam secrte", { excludeAccounts: [2] }).suggested).toEqual([]);
      // the address still names them, by no name, in the accounts it may say
      expect(x.lookupPeople("sam", { accounts: [1] }).exact).toEqual([{ name: "", email, accounts: [1] }]);
      expect(x.lookupPeople(email, { excludeAccounts: [2] }).exact).toEqual([{ name: "", email, accounts: [1] }]);
      // where the name was seen, it names them
      expect(x.lookupPeople("sam secret", { accounts: [2] }).exact).toEqual([{ name: "Sam Secret", email, accounts: [2] }]);
      expect(x.lookupPeople("sam secret").exact).toEqual([{ name: "Sam Secret", email, accounts: [1, 2] }]);
    }
    // a name kept beside the shown one, seen where the lookup reads: that one is shown
    const two = await built([received({ name: "Sam Secret", email }, { accountId: 2 }), received({ name: "Sam Secret", email }, { accountId: 2 }), received({ name: "Samuel Wu", email }, { accountId: 1 })]);
    expect(two.lookupPeople("samuel wu").exact).toEqual([{ name: "Sam Secret", email, accounts: [1, 2] }]);
    expect(two.lookupPeople("sam", { excludeAccounts: [2] }).exact).toEqual([{ name: "Samuel Wu", email, accounts: [1] }]);
    expect(two.lookupPeople("sam secret", { excludeAccounts: [2] }).exact).toEqual([]);
  });

  it("someone seen only in Trash isn't named, nor a name only Trash gave; recipients still come from it (Codex review)", async () => {
    const tess = { name: "Tess Deleted", email: "tess@x.test" };
    const c = await built([received(tess, { trash: true }), received(samWu)]);
    expect(c.lookupPeople("tess")).toEqual({ exact: [], suggested: [], complete: true });
    expect(c.lookupPeople("tess deleted").exact).toEqual([]);
    expect(c.lookupPeople(tess.email).exact).toEqual([]);
    expect(c.lookupPeople("tess delted").suggested).toEqual([]);
    expect(c.suggest("tess")).toEqual([tess]);
    // the address live elsewhere, the name only in Trash: by the address, nameless
    const named = await built([received({ name: "", email: tess.email }), received(tess, { trash: true })]);
    expect(named.lookupPeople("tess").exact).toEqual([{ name: "", email: tess.email, accounts: [1] }]);
    expect(named.lookupPeople("tess deleted").exact).toEqual([]);
    // and live mail naming them names them
    c.add(received(tess, { accountId: 2 }));
    expect(c.lookupPeople("tess deleted").exact).toEqual([{ ...tess, accounts: [2] }]);
  });

  it("each piece of an address is a word: \"sam\" names an unnamed sam.wu@ beside Sam Lee, never through a domain's label or initials (Codex review)", async () => {
    const wu = { name: "", email: "sam.wu@example.com" };
    const lee = { name: "Sam Lee", email: "lee@y.test" };
    const later = { name: "", email: "sam_k@z.test" };
    const c = await built([received(wu), received(lee), received({ name: "", email: "ann@sam-co.test" }), received({ name: "Ann Smith", email: "sl.x@y.test" })], [received(later)]);
    expect(new Set(emails(c.lookupPeople("sam").exact))).toEqual(new Set([wu.email, lee.email, later.email]));
    expect(emails(c.lookupPeople("sam wu").exact)).toEqual([wu.email]);
    expect(emails(c.lookupPeople("wu").exact)).toEqual([wu.email]);
    // sl.x's first piece is "sl", Sam Lee's initials aren't anyone's word
    expect(emails(c.lookupPeople("sl").exact)).toEqual(["sl.x@y.test"]);
    expect(c.lookupPeople("example").exact).toEqual([]);
    // the first piece of the local part only: never a piece of a domain
    expect(c.lookupPeople("co").exact).toEqual([]);
    // nor part of a piece
    expect(c.lookupPeople("sa").exact).toEqual([]);
    // a name the lookup may not read is set aside, and the piece still names them
    const split = await built([received(wu, { accountId: 1 }), received({ name: "Quiet Name", email: wu.email }, { accountId: 2 })]);
    expect(split.lookupPeople("sam", { excludeAccounts: [2] }).exact).toEqual([{ name: "", email: wu.email, accounts: [1] }]);
  });
});
