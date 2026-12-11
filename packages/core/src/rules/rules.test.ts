import { setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { describe, expect, it } from "vitest";
import { bodyMatches, evaluateRule, ruleAwaitsBody, ruleReadsBody, type RuleMessage } from "./evaluate";
import { folderRule } from "../categorize/bulk";
import { proposeLearnedFilters } from "../learning/propose";
import { sameRule, similarRule } from "../similar";
import { domainValue, inDomain, normalizeText } from "../text";
import { filterIssueKey, filterRuleSchema, type FilterRule } from "./schema";

const NOW = Date.UTC(2026, 9, 22);
const msg = (over: Partial<RuleMessage> = {}): RuleMessage => ({
  accountId: 1,
  fromName: "Señora Peña",
  fromEmail: "Ofertas@Tienda.ES",
  recipients: "luis@example.com Luis Cordero",
  subject: "¡Última OFERTA en Canción!",
  bodyText: "Hola Luis, descubre la nueva colección. Darse de baja aquí.",
  listId: "promo.tienda.es",
  hasAttachments: false,
  date: NOW - 3 * 86_400_000,
  ...over,
});
const rule = (conditions: FilterRule["conditions"], match: FilterRule["match"] = "all"): FilterRule => ({
  match,
  conditions,
  actions: [{ type: "archive" }],
});

describe("evaluateRule", () => {
  it("matches text case- and accent-insensitively on both sides", () => {
    expect(evaluateRule(rule([{ field: "subject", op: "contains", value: "ultima oferta" }]), msg(), NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "from", op: "contains", value: "PENA" }]), msg(), NOW)).toBe(true);
  });

  it("from: equals matches the address or the display name, never a substring", () => {
    expect(evaluateRule(rule([{ field: "from", op: "equals", value: "ofertas@tienda.es" }]), msg(), NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "from", op: "equals", value: "señora peña" }]), msg(), NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "from", op: "equals", value: "tienda.es" }]), msg(), NOW)).toBe(false);
  });

  it("plan 80: from equals an address is the address: a display name made to look like it doesn't match", () => {
    const spoof = { ...msg(), fromName: "ofertas@tienda.es", fromEmail: "x@evil.example" };
    expect(evaluateRule(rule([{ field: "from", op: "equals", value: "Ofertas@Tienda.es" }]), spoof, NOW)).toBe(false);
    expect(evaluateRule(rule([{ field: "from", op: "equals", value: "Ofertas@Tienda.es" }]), msg(), NOW)).toBe(true);
    // contains still reads both
    expect(evaluateRule(rule([{ field: "from", op: "contains", value: "ofertas@tienda.es" }]), spoof, NOW)).toBe(true);
  });

  it("fromDomain compares the domain part only", () => {
    expect(evaluateRule(rule([{ field: "fromDomain", op: "equals", value: "tienda.es" }]), msg(), NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "fromDomain", op: "endsWith", value: ".es" }]), msg(), NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "fromDomain", op: "equals", value: "ofertas" }]), msg(), NOW)).toBe(false);
  });

  it("negation of a condition on a missing value is true (null never matches)", () => {
    const noList = msg({ listId: null, bodyText: null });
    expect(evaluateRule(rule([{ field: "listId", op: "contains", value: "promo" }]), noList, NOW)).toBe(false);
    expect(evaluateRule(rule([{ field: "listId", op: "contains", value: "promo", negate: true }]), noList, NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "body", op: "contains", value: "hola", negate: true }]), noList, NOW)).toBe(true);
  });

  it("defers body rules for incomplete captures, including negation and matching header alternatives", () => {
    const incomplete = msg({ bodyComplete: false });
    const body: FilterRule["conditions"][number] = { field: "body", op: "contains", value: "hola" };
    expect(evaluateRule(rule([body]), incomplete, NOW)).toBe(false);
    expect(evaluateRule(rule([{ ...body, negate: true }]), msg({ bodyText: null, bodyComplete: false }), NOW)).toBe(false);
    const header: FilterRule["conditions"][number] = { field: "subject", op: "contains", value: "oferta" };
    expect(evaluateRule(rule([body, header], "any"), incomplete, NOW)).toBe(false);
    expect(evaluateRule(rule([header]), incomplete, NOW)).toBe(true);
    expect(evaluateRule(rule([{ ...body, negate: true }]), msg({ bodyText: null, bodyComplete: true }), NOW)).toBe(true);
  });

  it("ageDays compares against the supplied clock", () => {
    expect(evaluateRule(rule([{ field: "ageDays", op: "gt", value: 2 }]), msg(), NOW)).toBe(true);
    expect(evaluateRule(rule([{ field: "ageDays", op: "gt", value: 5 }]), msg(), NOW)).toBe(false);
    expect(evaluateRule(rule([{ field: "ageDays", op: "lt", value: 5 }]), msg(), NOW)).toBe(true);
  });

  it("supports any/all combination", () => {
    const conditions: FilterRule["conditions"] = [
      { field: "hasAttachment", op: "is", value: true },
      { field: "account", op: "is", value: 1 },
    ];
    expect(evaluateRule(rule(conditions, "all"), msg(), NOW)).toBe(false);
    expect(evaluateRule(rule(conditions, "any"), msg(), NOW)).toBe(true);
  });
});

describe("bodyMatches (word/phrase semantics, mirrors FTS)", () => {
  const body = "Hola Luis, descubre la nueva colección. Darse de baja aquí.";
  it("matches whole-word phrases ignoring punctuation and accents", () => {
    expect(bodyMatches("contains", body, "darse de baja")).toBe(true);
    expect(bodyMatches("contains", body, "COLECCION")).toBe(true);
    expect(bodyMatches("contains", body, "luis descubre")).toBe(true); // comma is a separator
  });
  it("does not match partial words or out-of-order phrases", () => {
    expect(bodyMatches("contains", body, "colec")).toBe(false);
    expect(bodyMatches("contains", body, "baja de darse")).toBe(false);
  });
  it("anchors startsWith/endsWith/equals on token boundaries", () => {
    expect(bodyMatches("startsWith", body, "hola luis")).toBe(true);
    expect(bodyMatches("endsWith", body, "baja aqui")).toBe(true);
    expect(bodyMatches("equals", "  Hola, LUIS! ", "hola luis")).toBe(true);
    expect(bodyMatches("equals", body, "hola luis")).toBe(false);
  });
  it("treats compatibility characters like SQLite unicode61 (no NFKD expansion of ligatures)", () => {
    expect(bodyMatches("contains", "Revisa la ﬁnance del mes", "finance")).toBe(false);
    expect(bodyMatches("contains", "Revisa la ﬁnance del mes", "ﬁnance")).toBe(true);
    expect(bodyMatches("contains", "Canción NUEVA", "cancion nueva")).toBe(true);
  });

  it("folds diacritics on Latin letters only, like unicode61 (Greek and Cyrillic keep theirs)", () => {
    expect(bodyMatches("contains", "Νέα άδεια", "αδεια")).toBe(false);
    expect(bodyMatches("contains", "Νέα άδεια", "ΆΔΕΙΑ")).toBe(true);
    expect(bodyMatches("contains", "новый й", "и")).toBe(false);
    expect(bodyMatches("contains", "Ελληνικά", "ελληνικά")).toBe(true);
  });

  it("never matches a needle with no word characters", () => {
    expect(bodyMatches("contains", body, "!!!")).toBe(false);
  });
});

describe("filterRuleSchema", () => {
  it("rejects conflicting location actions and duplicates", () => {
    const bad = filterRuleSchema.safeParse({
      match: "all",
      conditions: [{ field: "subject", op: "contains", value: "x" }],
      actions: [{ type: "archive" }, { type: "trash" }],
    });
    expect(bad.success).toBe(false);
    const dup = filterRuleSchema.safeParse({
      match: "all",
      conditions: [{ field: "subject", op: "contains", value: "x" }],
      actions: [{ type: "addCategory", categoryId: 2 }, { type: "addCategory", categoryId: 2 }],
    });
    expect(dup.success).toBe(false);
  });

  it("rejects operators that don't fit the field type and blank values", () => {
    const parse = (c: unknown) =>
      filterRuleSchema.safeParse({ match: "all", conditions: [c], actions: [{ type: "star" }] }).success;
    expect(parse({ field: "hasAttachment", op: "contains", value: true })).toBe(false);
    expect(parse({ field: "ageDays", op: "contains", value: 3 })).toBe(false);
    expect(parse({ field: "subject", op: "contains", value: "   " })).toBe(false);
    // plan 89: a pattern on a pattern field is a rule; a bad one, on the body, or an unknown op is not
    expect(parse({ field: "subject", op: "matches", value: ".*" })).toBe(true);
    expect(parse({ field: "subject", op: "matches", value: "(a" })).toBe(false);
    expect(parse({ field: "body", op: "matches", value: "a" })).toBe(false);
    expect(parse({ field: "subject", op: "regex", value: "a" })).toBe(false);
    expect(parse({ field: "text", op: "contains", value: "pedido" })).toBe(true);
    expect(parse({ field: "text", op: "equals", value: "pedido" })).toBe(false);
    expect(parse({ field: "text", op: "contains", value: "pedido", negate: true })).toBe(false);
    expect(parse({ field: "ageDays", op: "gt", value: 30 })).toBe(true);
  });

  it("a rule check's issue reads as English for the AI and agents, and gives the filter builder a key for the user's language", () => {
    const issues = (actions: unknown[], value = "x") => {
      const r = filterRuleSchema.safeParse({ match: "all", conditions: [{ field: "subject", op: "contains", value }], actions });
      return r.success ? [] : r.error.issues;
    };
    const conflict = issues([{ type: "archive" }, { type: "trash" }]);
    expect(conflict[0]?.message).toBe("A rule can only move mail to one place (archive, trash or spam).");
    expect(filterIssueKey(conflict)).toBe("filters.invalid.oneLocation");
    const dup = issues([{ type: "star" }, { type: "star" }]);
    expect(dup[0]).toMatchObject({ path: ["actions", 1], message: "A rule can’t have the same action twice." });
    expect(filterIssueKey(dup)).toBe("filters.invalid.duplicate");
    expect(filterIssueKey(issues([{ type: "star" }], " "))).toBe("filters.incomplete");
    expect(filterIssueKey(issues([]))).toBe("filters.incomplete");
    setLocale("es", es);
    expect(t(filterIssueKey(conflict))).toBe("Una regla solo puede mover el correo a un lugar (archivo, papelera o spam).");
    setLocale("en", en);
  });
});

describe("a filter's folder (plan 128)", () => {
  const rule = (actions: FilterRule["actions"]): FilterRule => ({ match: "all", conditions: [{ field: "from", op: "equals", value: "a@shop.com" }], actions });
  const folder = { type: "moveToFolder" as const, accountId: 3, folder: "Recibos" };

  it("is a place: not with archive, delete, spam or another folder, fine with star and a category", () => {
    for (const other of [{ type: "archive" as const }, { type: "trash" as const }, { type: "spam" as const }, { ...folder, folder: "Otra" }]) {
      const parsed = filterRuleSchema.safeParse(rule([folder, other]));
      expect(parsed.success).toBe(false);
      expect(filterIssueKey(parsed.error!.issues)).toBe("filters.invalid.oneLocation");
    }
    expect(filterRuleSchema.safeParse(rule([folder, { type: "star" }, { type: "addCategory", categoryId: 1 }])).success).toBe(true);
  });

  it("names its account and a key", () => {
    expect(filterRuleSchema.safeParse(rule([{ ...folder, folder: "" }])).success).toBe(false);
    expect(filterRuleSchema.safeParse(rule([{ ...folder, accountId: 0 }])).success).toBe(false);
  });

  it("folderRule: the scope's conditions, the account's, the action; two folders aren't the same rule", () => {
    const made = folderRule({ kind: "domain", domain: "@shop.com " }, 3, "Recibos");
    expect(made).toEqual({ match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "shop.com" }, { field: "account", op: "is", value: 3 }], actions: [folder] });
    expect(filterRuleSchema.safeParse(made).success).toBe(true);
    expect(sameRule(made, folderRule({ kind: "domain", domain: "shop.com" }, 3, "Recibos"))).toBe(true);
    expect(sameRule(made, folderRule({ kind: "domain", domain: "shop.com" }, 3, "Otra"))).toBe(false);
  });
});

describe("a message's first lines (plan 154)", () => {
  const message = (subject: string, snippet: string): RuleMessage => ({ accountId: 1, fromName: "", fromEmail: "a@b.test", recipients: "", subject, snippet, bodyText: null, listId: null, hasAttachments: false, date: 0 });
  const rule = (value: string) => ({ match: "all" as const, conditions: [{ field: "opening" as const, op: "matches" as const, value }], actions: [{ type: "archive" as const }] });
  it("matches the subject or the first lines, folded as any pattern is", () => {
    expect(evaluateRule(rule("inicio de sesion"), message("Aviso de tu cuenta", "Nuevo inicio de sesión desde Chrome"), 0)).toBe(true);
    expect(evaluateRule(rule("login"), message("New login", ""), 0)).toBe(true);
    expect(evaluateRule(rule("login"), message("Aviso", "Tu factura"), 0)).toBe(false);
  });
  it("is a pattern and never negated: first lines can arrive late, so it only turns true", () => {
    const base = rule("login");
    expect(filterRuleSchema.safeParse(base).success).toBe(true);
    expect(filterRuleSchema.safeParse({ ...base, conditions: [{ ...base.conditions[0], negate: true }] }).success).toBe(false);
    expect(filterRuleSchema.safeParse({ ...base, conditions: [{ ...base.conditions[0], op: "contains" }] }).success).toBe(false);
    expect(filterRuleSchema.safeParse(rule("invoice$")).success).toBe(false);
    expect(filterRuleSchema.safeParse(rule("\\$12")).success).toBe(true);
  });
  it("reads no body, but runs again once one is here", () => {
    expect(ruleReadsBody(rule("x"))).toBe(false);
    expect(ruleAwaitsBody(rule("x"))).toBe(true);
  });
});

describe("domains and recipients (plan 393)", () => {
  const from = (fromEmail: string, fromName = "Tienda") => msg({ fromEmail, fromName });
  const hits = (c: FilterRule["conditions"][number], m: RuleMessage) => evaluateRule(rule([c]), m, NOW);
  const AUDIT = ["x@example.com", "x@news.example.com", "x@a.b.example.com", "x@badexample.com", "x@example.com.evil.test", "x@example.co"];

  it("domainValue and inDomain: a domain's three spellings, a label boundary", () => {
    expect([domainValue("example.com"), domainValue(".example.com"), domainValue("@example.com"), domainValue("@ñandú.es")]).toEqual(["example.com", "example.com", "example.com", "ñandú.es"]);
    // NFKD keeps marks in a label (グ is ク and a voiced mark): still a domain
    expect(domainValue(normalizeText("shop.グーグル"))).toBe(normalizeText("shop.グーグル"));
    expect(hits({ field: "fromDomain", op: "equals", value: "shop.グーグル" }, from("x@news.shop.グーグル"))).toBe(true);
    expect(hits({ field: "from", op: "endsWith", value: "shop.グーグル" }, from("x@badshop.グーグル"))).toBe(false);
    expect([domainValue("com"), domainValue(".es"), domainValue("@example"), domainValue("a@example.com"), domainValue("example .com"), domainValue("example.com.")]).toEqual([null, null, null, null, null, null]);
    expect(["example.com", "news.example.com", "badexample.com", "example.com.evil.test", "xample.com", ""].map((d) => inDomain(d, "example.com"))).toEqual([true, true, false, false, false, false]);
  });

  it("fromDomain is takes the domain and its subdomains, never a lookalike; a value that isn't a domain stays exact", () => {
    for (const value of ["example.com", "@example.com", ".example.com", "Example.COM"]) {
      expect(AUDIT.map((e) => hits({ field: "fromDomain", op: "equals", value }, from(e))), value).toEqual([true, true, true, false, false, false]);
    }
    expect(AUDIT.map((e) => hits({ field: "fromDomain", op: "equals", value: "example.com", negate: true }, from(e)))).toEqual([false, false, false, true, true, true]);
    expect(hits({ field: "fromDomain", op: "equals", value: "localhost" }, from("x@localhost"))).toBe(true);
    expect(hits({ field: "fromDomain", op: "equals", value: "localhost" }, from("x@a.localhost"))).toBe(false);
    expect(hits({ field: "fromDomain", op: "equals", value: "com" }, from("x@example.com"))).toBe(false);
  });

  it("ends with a domain is on a label boundary for the sender and its domain; a plain value stays text", () => {
    for (const field of ["from", "fromDomain"] as const) {
      for (const value of ["example.com", ".example.com", "@example.com"]) {
        expect(AUDIT.map((e) => hits({ field, op: "endsWith", value }, from(e))), `${field} ${value}`).toEqual([true, true, true, false, false, false]);
      }
      expect(AUDIT.map((e) => hits({ field, op: "endsWith", value: "com" }, from(e))), field).toEqual([true, true, true, true, false, false]);
    }
    // the display name isn't the address: a name that looks like the domain doesn't pass
    expect(hits({ field: "from", op: "endsWith", value: "example.com" }, from("x@other.test", "Shop example.com"))).toBe(false);
    expect(hits({ field: "from", op: "endsWith", value: "cordero" }, from("x@other.test", "Luis Cordero"))).toBe(true);
    expect(hits({ field: "from", op: "endsWith", value: "example.com" }, from("no-at-sign"))).toBe(false);
  });

  it("recipients: starts with, ends with and is hold for any recipient, not the list's first or last", () => {
    const to = msg({ recipients: "Ana Ruiz ana@example.com bob@news.example.com Carla Gómez carla@badexample.com" });
    const yes = (op: "equals" | "startsWith" | "endsWith", value: string) => hits({ field: "recipients", op, value }, to);
    // a middle recipient
    expect(yes("endsWith", "@news.example.com")).toBe(true);
    expect(yes("startsWith", "bob@")).toBe(true);
    expect(yes("equals", "bob@news.example.com")).toBe(true);
    // a name, an entry, the whole text (what it always meant)
    expect(yes("startsWith", "carla")).toBe(true);
    expect(yes("equals", "ana ruiz")).toBe(true);
    expect(yes("equals", "carla gomez carla@badexample.com")).toBe(true);
    expect(yes("endsWith", "ruiz")).toBe(true);
    expect(yes("startsWith", "ana ruiz ana@")).toBe(true);
    expect(yes("equals", "ana ruiz ana@example.com bob@news.example.com carla gomez carla@badexample.com")).toBe(true);
    // a domain is each address's, on a label boundary
    expect(yes("endsWith", "example.com")).toBe(true);
    expect(hits({ field: "recipients", op: "endsWith", value: "example.com" }, msg({ recipients: "x@badexample.com Ana ana@other.test" }))).toBe(false);
    expect(hits({ field: "recipients", op: "endsWith", value: "@example.com" }, msg({ recipients: "Ana ana@other.test x@a.example.com" }))).toBe(true);
    expect(hits({ field: "recipients", op: "endsWith", value: "example.com", negate: true }, msg({ recipients: "x@badexample.com" }))).toBe(true);
    // a lone "@" or a word starting with one is a name's, not an address
    const sales = msg({ recipients: "Sales @ Home sales@other.test bob@example.net" });
    expect(hits({ field: "recipients", op: "equals", value: "Sales @ Home" }, sales)).toBe(true);
    expect(hits({ field: "recipients", op: "endsWith", value: "@example.com" }, msg({ recipients: "@example.com fan@other.test" }))).toBe(false);
    expect(hits({ field: "recipients", op: "endsWith", value: "example.com" }, msg({ recipients: "@news.example.com fan@other.test" }))).toBe(false);
    // a handle a name wraps isn't an address: the entry runs on to the address
    const julia = msg({ recipients: "Julia Doe (@juliadoe) julia@other.test bob@x.test" });
    expect(hits({ field: "recipients", op: "equals", value: "Julia Doe" }, julia)).toBe(false);
    expect(hits({ field: "recipients", op: "equals", value: "Julia Doe (@juliadoe) julia@other.test" }, julia)).toBe(true);
    expect(hits({ field: "recipients", op: "endsWith", value: "@juliadoe.com" }, msg({ recipients: "Julia (@juliadoe.com) julia@other.test" }))).toBe(false);
    // a value no recipient holds
    expect(yes("startsWith", "ruiz")).toBe(false);
    expect(yes("equals", "ana")).toBe(false);
    expect(yes("endsWith", "@example")).toBe(false);
  });

  it("rules Terno writes for a domain take its subdomains (Similar, learned filters, folders)", () => {
    const sub = from("news@news.shop.com");
    expect(evaluateRule(similarRule({ kind: "domain", domain: "shop.com" }, "archive"), sub, NOW)).toBe(true);
    expect(evaluateRule(folderRule({ kind: "domain", domain: "shop.com" }, 1, "Recibos"), sub, NOW)).toBe(true);
    const learned = [...Array.from({ length: 3 }, () => "a@shop.com"), ...Array.from({ length: 3 }, () => "b@shop.com")].map((fromEmail) => ({ action: "archive" as const, fromEmail, fromDomain: "shop.com", listId: null, at: NOW - 86_400_000 }));
    const [proposal] = proposeLearnedFilters(learned, { now: NOW }).filter((p) => p.scope === "domain");
    expect(evaluateRule(proposal!.rule, sub, NOW)).toBe(true);
    expect(evaluateRule(proposal!.rule, from("x@badshop.com"), NOW)).toBe(false);
  });

  it("sameRule: one domain's spellings and its is / ends with are one rule", () => {
    const domain = (op: "equals" | "endsWith", value: string) => rule([{ field: "fromDomain", op, value }]);
    expect(sameRule(domain("equals", "@shop.com"), domain("equals", "shop.com"))).toBe(true);
    expect(sameRule(domain("endsWith", ".shop.com"), domain("equals", "Shop.com"))).toBe(true);
    expect(sameRule(domain("equals", "shop.com"), domain("equals", "news.shop.com"))).toBe(false);
    expect(sameRule(domain("endsWith", "com"), domain("equals", "com"))).toBe(false);
    expect(sameRule(rule([{ field: "from", op: "endsWith", value: "@shop.com" }]), rule([{ field: "from", op: "endsWith", value: "shop.com" }]))).toBe(true);
    // the sender at a domain, however it's said
    expect(sameRule(rule([{ field: "from", op: "endsWith", value: "@shop.com" }]), domain("equals", "shop.com"))).toBe(true);
    expect(sameRule(rule([{ field: "recipients", op: "endsWith", value: "@shop.com" }]), domain("equals", "shop.com"))).toBe(false);
  });
});
