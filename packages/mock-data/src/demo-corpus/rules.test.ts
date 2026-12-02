/** Plan 329: the real app brands in the written demo mailbox, each only as itself, its links plain and generic. */
import { describe, expect, it } from "vitest";
import { htmlLinkProblems, REAL_BRANDS, textLinkProblems, validateBulk, validateThreads, validateWorld } from "./rules";
import type { Brand, Org, Person, StyleCard, ThreadRecord, World } from "./types";

const style: StyleCard = { register: "plain", length: "short", greeting: "none", signoff: "none", signature: null, quoting: "bottom", quirks: [] };
const person = (o: Partial<Person> = {}): Person => ({ id: "tom", name: "Tom Ashworth", email: "tom@gmail.com", lang: "en", timezone: "Europe/London", accounts: ["personal"], relationship: "friend", style, facts: [], ...o });
const brand = (o: Partial<Brand> = {}): Brand => ({ id: "coderiver", name: "GitHub", domain: "github.com", fromName: "GitHub", fromEmail: "notifications@github.com", kind: "dev", lang: "en", accounts: ["personal"], tag: "dev", about: "", cadence: "", ...o });
const org = (o: Partial<Org> = {}): Org => ({ id: "acme", name: "Acme Studio", domain: "acme.example", kind: "studio", lang: "en", about: "", ...o });

function world(o: Partial<World> = {}): World {
  return {
    anchor: "2026-10-22T15:30:00Z",
    owner: { name: "Luis Cordero", bio: "b", timezone: "Europe/London", style: { en: style, es: style } },
    accounts: [{ key: "personal", kind: "gmail", email: "luis.cordero@gmail.com", displayName: "Personal", ownerName: "Luis Cordero", color: "brown", lang: "en", weight: 1, folders: [] }],
    categories: [{ name: "Dev", color: "violet", tags: ["dev"] }],
    timeline: [],
    people: [person()],
    orgs: [org()],
    brands: [brand()],
    storylines: [],
    ...o,
  };
}
const errors = (w: World) => validateWorld(w).filter((i) => i.level === "error").map((i) => `${i.where}: ${i.message}`);

describe("REAL_BRANDS (plan 329, revision 2)", () => {
  it("lets a listed brand be itself", () => {
    expect(errors(world())).toEqual([]);
    expect(Object.keys(REAL_BRANDS)).not.toContain("lockstep");
  });

  it("refuses a listed brand under another name, host or sender, or naming another company", () => {
    expect(errors(world({ brands: [brand({ name: "GitHub Inc" })] }))).toEqual([expect.stringMatching(/is GitHub/)]);
    expect(errors(world({ brands: [brand({ fromEmail: "noreply@github.com" })] }))).toEqual([expect.stringMatching(/writes from notifications@github.com/)]);
    expect(errors(world({ brands: [brand({ fromName: "GitHub via Slack" })] }))).toEqual([expect.stringMatching(/"slack" is another real company/)]);
  });

  it("refuses its name, host or sender anywhere else: another brand, an org, a person, an account, a one-off participant", () => {
    const other = brand({ id: "grid", name: "Grid & Gutter", domain: "github.com", fromName: "Grid & Gutter", fromEmail: "notifications@github.com" });
    expect(errors(world({ brands: [brand(), other] }))).toContainEqual(expect.stringMatching(/brands\/grid: domain github.com doesn't end in .example/));
    expect(errors(world({ brands: [brand({ id: "grid" })] }))).toContainEqual(expect.stringMatching(/brands\/grid: "github" is a real company/));
    expect(errors(world({ brands: [brand(), brand({ id: "copycat", name: "Copycat", fromName: "Strava", domain: "copycat.example", fromEmail: "hi@copycat.example" })] }))).toContainEqual(expect.stringMatching(/"strava" is a real company/));
    expect(errors(world({ orgs: [org({ domain: "github.com" })] }))).toContainEqual(expect.stringMatching(/orgs\/acme: domain github.com/));
    expect(errors(world({ orgs: [org({ name: "GitHub" })] }))).toContainEqual(expect.stringMatching(/orgs\/acme: "github" is a real company/));
    expect(errors(world({ people: [person({ email: "notifications@github.com" })] }))).toContainEqual(expect.stringMatching(/people\/tom: address "notifications@github.com"/));
    const w = world();
    w.accounts[0]!.email = "luis@stripe.com";
    expect(errors(w)).toContainEqual(expect.stringMatching(/accounts\/personal: address "luis@stripe.com"/));
    const thread: ThreadRecord = {
      id: "t1",
      account: "personal",
      lang: "en",
      tags: ["dev"],
      subject: "Your review",
      state: { inbox: true },
      people: [person({ id: "gh", name: "GitHub", email: "notifications@github.com" })],
      messages: [{ from: "gh", to: ["me"], date: "2026-10-20T10:00:00+01:00", read: true, text: "see https://github.com/notifications" }],
      truth: { summary: "s", ownerOwes: [], othersOwe: [], promisesByOwner: [], promisesToOwner: [], keyDates: [], facts: [] },
    };
    const problems = validateThreads(world(), [thread]).filter((i) => i.level === "error").map((i) => i.message);
    expect(problems).toContainEqual(expect.stringMatching(/address "notifications@github.com"/));
    // a person's mail links to no listed host, not even a generic page
    expect(problems).toContainEqual("link to github.com: only GitHub's own mail links there");
  });
});

describe("a real brand's links (plan 329, revision 3)", () => {
  it("allows its own plain links to a generic page, nothing else", () => {
    expect(textLinkProblems("Open notifications: https://github.com/notifications\nhttps://github.com/ and https://github.com/settings", "coderiver")).toEqual([]);
    expect(textLinkProblems("https://preview.acme.example/web/pr-12?x=1", "coderiver")).toEqual([]);
    const bad = ["https://github.com/acme/web/pull/12", "https://github.com/notifications?query=1", "https://github.com/notifications#x", "http://github.com/", "https://www.github.com/", "https://github.com:8443/", "https://me@github.com/"];
    for (const url of bad) expect(textLinkProblems(url, "coderiver"), url).not.toEqual([]);
    // the run the reader makes a link of, whole: a trailing "?" or "." is part of it (Codex code review)
    expect(textLinkProblems("https://github.com/notifications?", "coderiver")).toHaveLength(1);
    expect(textLinkProblems("See https://github.com/notifications.", "coderiver")).toHaveLength(1);
    // the host is after any credentials: an .example "user" doesn't make github.com inert, in anyone's mail
    expect(textLinkProblems("https://demo.example@github.com/settings")).toContainEqual("link to github.com: only GitHub's own mail links there");
    expect(textLinkProblems("https://demo.example@github.com/settings", "coderiver")).toContainEqual(expect.stringMatching(/no credentials/));
    expect(textLinkProblems("https://x.example\\@github.com/", "coderiver")).toEqual([expect.stringMatching(/backslash/)]);
    // another brand's host, and mail with no brand
    expect(textLinkProblems("https://github.com/", "cairn")).toEqual(["link to github.com: only GitHub's own mail links there"]);
    expect(textLinkProblems("https://github.com/")).toEqual(["link to github.com: only GitHub's own mail links there"]);
    expect(textLinkProblems("https://real-shop.com/")).toEqual(["link to real-shop.com: links go to .example hosts only"]);
  });

  it("treats only an anchor's href as a link in HTML: anything else on a real host would load by itself", () => {
    expect(htmlLinkProblems('<p><a style="color:#666" href="https://github.com/settings">https://github.com/settings</a></p>', "coderiver")).toEqual([]);
    expect(htmlLinkProblems('<a href="https://github.com/acme/web/pull/12">Review</a>', "coderiver")).toHaveLength(1);
    // an href is the URL whole: an empty query is still a query (in text, a trailing "?" ends the sentence)
    expect(htmlLinkProblems('<a href="https://github.com/?">GitHub</a>', "coderiver")).toHaveLength(1);
    const loads = [
      '<img src="https://github.com/logo.png" alt="">',
      '<img srcset="https://github.com/logo.png 2x" alt="">',
      '<td style="background:url(https://github.com/bg.png)">x</td>',
      '<td background="//github.com/bg.png">x</td>',
      '<link rel="stylesheet" href="https://github.com/">',
      "<style>@import url('https://github.com/');</style>",
    ];
    for (const html of loads) expect(htmlLinkProblems(html, "coderiver"), html).toEqual([expect.stringMatching(/loads github.com/)]);
    // read as a browser reads it: character references and CSS escapes decoded (Codex code review)
    const hidden = ['<img src="https://github&#46;com/favicon.ico" alt="">', '<img src="https://github&period;com/favicon.ico" alt="">', '<td style="background:url(https://github\\2e com/bg.png)">x</td>', "<style>.a { background: url('https://github\\.com/a.png') }</style>"];
    for (const html of hidden) expect(htmlLinkProblems(html, "coderiver"), html).toEqual([expect.stringMatching(/loads github.com/)]);
    expect(htmlLinkProblems('<a href="https://github&#46;com/acme/web">Review</a>', "coderiver")).toEqual([expect.stringMatching(/generic page/)]);
    // a host a browser would fill in is refused, not a crash
    expect(htmlLinkProblems('<a href="https:///github.com/">GitHub</a>', "coderiver")).toEqual([expect.stringMatching(/names its host/)]);
    expect(htmlLinkProblems('<img src="https://cdn.acme.example/a.png" alt="">', "coderiver")).toEqual([]);
  });
});

describe("writing to a real company (plan 329, Codex code review)", () => {
  it("refuses a mailto: or a written address on a real domain, in anyone's mail; webmail, .example and example.com pass", () => {
    expect(htmlLinkProblems('<a href="mailto:notifications@github.com">Write to us</a>', "coderiver")).toEqual([expect.stringMatching(/address notifications@github.com/)]);
    expect(htmlLinkProblems('<a href="mailto:help@acme.example?subject=hi">Write to us</a>')).toEqual([]);
    expect(htmlLinkProblems('<a href="javascript:alert(1)">x</a>')).toEqual(["a link to javascript: links are http(s) or mailto"]);
    expect(textLinkProblems("Reply to support@stripe.com", "stripe")).toEqual([expect.stringMatching(/address support@stripe.com/)]);
    expect(textLinkProblems("tom@gmail.com, ana@acme.example, you@example.com")).toEqual([]);
  });

  it("refuses a real company's name on a person, a one-off participant, the owner, a list or spam", () => {
    expect(errors(world({ people: [person({ name: "GitHub" })] }))).toContainEqual(expect.stringMatching(/people\/tom: "github" is a real company/));
    const w = world();
    w.accounts[0]!.ownerName = "Stripe";
    expect(errors(w)).toContainEqual(expect.stringMatching(/owner name "Stripe"/));
    const thread: ThreadRecord = {
      id: "t1",
      account: "personal",
      lang: "en",
      tags: ["dev"],
      subject: "Hello",
      state: { inbox: true },
      people: [person({ id: "gh", name: "Uber Support", email: "help@gmail.com" })],
      messages: [{ from: "gh", to: ["me"], date: "2026-10-20T10:00:00+01:00", read: true, text: "hello there" }],
      truth: { summary: "s", ownerOwes: [], othersOwe: [], promisesByOwner: [], promisesToOwner: [], keyDates: [], facts: [] },
    };
    const list = { id: "gh", account: "personal" as const, name: "GitHub users", address: "users@lists.example", listId: "users.lists.example", about: "" };
    const problems = validateThreads(world(), [thread], [], [list]).filter((i) => i.level === "error").map((i) => `${i.where}: ${i.message}`);
    expect(problems).toContainEqual(expect.stringMatching(/people\/gh: "uber" is a real company/));
    expect(problems).toContainEqual(expect.stringMatching(/lists\/gh: "GitHub users" names a real company/));
    const spam = validateBulk(world(), [], [{ account: "personal", fromName: "GitHub", fromEmail: "alerts@g1thub.example", subject: "Act now", text: "x", daysAgo: 3 }]).filter((i) => i.level === "error");
    expect(spam.map((i) => i.message)).toContainEqual(expect.stringMatching(/"github" is a real company/));
  });
});
