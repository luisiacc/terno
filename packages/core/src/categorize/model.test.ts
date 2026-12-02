import { setLocale, translate } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { describe, expect, it } from "vitest";
import type { Reason } from "../types";
import { explain, parseReasons } from "./explain";
import { encodeFeatures, extractFeatures, fnv1a, type FeatureSource } from "./features";
import { CategorizerModel, SCORING_V, SOURCE_WEIGHT, type TrainExample } from "./model";
import { decide, POLICY } from "./policy";

const NOW = Date.UTC(2026, 9, 22);
const DAY = 86_400_000;
const FACTURAS = 1;
const LECTURAS = 2;
const ctx = { ownDomains: new Set(["acme.studio"]) };

function feat(over: Partial<FeatureSource> = {}) {
  return extractFeatures(
    {
      fromEmail: "uber.receipts@uber.com",
      fromName: "Uber Receipts",
      listId: null,
      subject: "Tu recibo de Uber · $123.40 MXN",
      bodyText: "Gracias por tu viaje. Total: $123.40 MXN. Factura 4821 disponible.",
      replied: false,
      attachmentNames: [],
      ...over,
    },
    ctx,
  );
}
const enc = (over: Partial<FeatureSource> = {}) => encodeFeatures(feat(over));
const ex = (categoryId: number, features: Uint32Array, over: Partial<TrainExample> = {}): TrainExample => ({
  categoryId,
  label: 1,
  weight: SOURCE_WEIGHT.user,
  at: NOW,
  content: true,
  features,
  ...over,
});

const RECEIPTS: Partial<FeatureSource>[] = [
  { fromEmail: "uber.receipts@uber.com", fromName: "Uber Receipts" },
  { fromEmail: "recibos@rappi.com", fromName: "Rappi", subject: "Tu recibo de Rappi · $88.00 MXN", bodyText: "Total: $88.00 MXN. Factura 912 disponible." },
  { fromEmail: "receipts@stripe.com", fromName: "Stripe", subject: "Your receipt #3311", bodyText: "Amount: $20.00. Invoice #3311." },
  { fromEmail: "billing@vercel.com", fromName: "Vercel", subject: "Your receipt from Vercel #771", bodyText: "Amount: $20.00. Invoice #771." },
  { fromEmail: "alertas@bbva.mx", fromName: "BBVA", subject: "Cargo por $512.00 en tu tarjeta", bodyText: "Se realizó un movimiento por $512.00 MXN." },
  { fromEmail: "notificaciones@bancoandino.co", fromName: "Banco Andino", subject: "Transferencia recibida", bodyText: "Se realizó un movimiento por $99.10 MXN." },
];
const NEWSLETTER: Partial<FeatureSource> = { fromEmail: "boletin@xataka.com", fromName: "Xataka", listId: "boletin.xataka.com", subject: "Lo mejor de la semana en tecnología", bodyText: "Esta semana hablamos de baterías. Darse de baja: https://x/u" };
const FRIEND: Partial<FeatureSource> = { fromEmail: "ana.garcia@gmail.com", fromName: "Ana García", subject: "¿Comida el sábado?", bodyText: "Hola, ¿vamos a comer? Un abrazo" };

/** A small mailbox: receipts in Facturas, a newsletter in Lecturas, friends uncategorized. */
function trained(): CategorizerModel {
  const m = new CategorizerModel({ decayRef: NOW });
  for (let i = 0; i < 8; i++) for (const r of RECEIPTS) m.train(ex(FACTURAS, enc(r)));
  for (let i = 0; i < 10; i++) m.train(ex(LECTURAS, enc(NEWSLETTER)));
  for (let i = 0; i < 400; i++) m.addBackground(1000 + i, enc({ ...FRIEND, fromEmail: `friend${i % 8}@gmail.com` }));
  return m;
}
const scoreOf = (m: CategorizerModel, f: Uint32Array, cat: number) => m.score(f).find((s) => s.categoryId === cat)!;

describe("categorizer model", () => {
  it("a known sender is identity evidence; content alone moves an unknown sender", () => {
    const m = trained();
    const known = scoreOf(m, enc(), FACTURAS);
    expect(known.identity).toBe("sender");
    expect(known.I).toBeGreaterThan(2);
    expect(known.p).toBeGreaterThan(0.97);

    const netflix = scoreOf(m, enc({ fromEmail: "info@netflix.com", fromName: "Netflix", subject: "Tu recibo de Netflix · $199.00 MXN", bodyText: "Total: $199.00 MXN. Factura 77 disponible." }), FACTURAS);
    expect(netflix.identity).toBeNull();
    expect(netflix.I).toBe(0);
    expect(netflix.C + netflix.Nint).toBeGreaterThan(3);

    const friend = scoreOf(m, enc({ ...FRIEND, fromEmail: "friend1@gmail.com" }), FACTURAS);
    expect(friend.p).toBeLessThan(0.5);
    // additive categories: the newsletter is not evidence against Facturas, only background mail is
    expect(scoreOf(m, enc(NEWSLETTER), LECTURAS).p).toBeGreaterThan(0.97);
  });

  it("calibrates identity by the category's filing rate (positive-unlabeled)", () => {
    // the user files ~30% of everything: a newsletter filed 30% of the time is entirely theirs
    const m = new CategorizerModel({ decayRef: NOW });
    const senders = ["a@news.io", "b@news.io", "c@digest.dev", "d@weekly.mx"];
    let bg = 0;
    for (const email of senders) {
      for (let i = 0; i < 30; i++) m.train(ex(LECTURAS, enc({ ...NEWSLETTER, fromEmail: email })));
      for (let i = 0; i < 70; i++) m.addBackground(bg++, enc({ ...NEWSLETTER, fromEmail: email }));
    }
    for (let i = 0; i < 300; i++) m.addBackground(bg++, enc({ ...FRIEND, fromEmail: `f${i % 30}@gmail.com` }));
    expect(m.labelRate(LECTURAS)).toBeCloseTo(0.3, 5);
    const s = scoreOf(m, enc({ ...NEWSLETTER, fromEmail: "a@news.io" }), LECTURAS);
    expect(s.identityShare).toBeCloseTo(1, 5);
    expect(s.identityFit).toBe(1);
    // a sender the user files a tenth as often as the category's norm is counter-evidence
    for (let i = 0; i < 3; i++) m.train(ex(LECTURAS, enc({ ...NEWSLETTER, fromEmail: "rare@x.io" })));
    for (let i = 0; i < 97; i++) m.addBackground(bg++, enc({ ...NEWSLETTER, fromEmail: "rare@x.io" }));
    const rare = scoreOf(m, enc({ ...NEWSLETTER, fromEmail: "rare@x.io" }), LECTURAS);
    expect(rare.identityShare).toBeLessThan(0.15);
    expect(rare.identityFit).toBeLessThan(0.3);
  });

  it("filing rates are maintained incrementally: any history equals a model built from its end state", () => {
    const a = new CategorizerModel({ decayRef: NOW });
    const b = new CategorizerModel({ decayRef: NOW });
    const exs = Array.from({ length: 60 }, (_, i) => ex((i % 3) + 1, enc({ ...NEWSLETTER, fromEmail: `n${i % 9}@news${i % 4}.io` }), { label: i % 7 === 0 ? -1 : 1, weight: i % 7 === 0 ? 3 : 1 }));
    const bg = Array.from({ length: 40 }, (_, i) => enc({ ...NEWSLETTER, fromEmail: `n${i % 12}@news${i % 4}.io` }));
    // a: everything, with detours (untrained examples, background threads that left)
    exs.forEach((e) => a.train(e));
    bg.forEach((f, i) => a.addBackground(i, f));
    exs.slice(0, 15).forEach((e) => a.untrain(e));
    for (let i = 0; i < 10; i++) a.removeBackground(i);
    a.removeBackground(999);
    // b: only what is left
    exs.slice(15).forEach((e) => b.train(e));
    bg.slice(10).forEach((f, i) => b.addBackground(i + 10, f));
    for (const cat of [1, 2, 3]) expect(a.labelRate(cat)).toBeCloseTo(b.labelRate(cat), 12);
    const back = CategorizerModel.deserialize(a.serialize())!;
    for (const cat of [1, 2, 3]) expect(back.labelRate(cat)).toBeCloseTo(a.labelRate(cat), 12);
  });

  it("a domain vouches for a new sender only once several of its senders are filed", () => {
    const m = trained();
    // uber.com: one filed sender (receipts) — a new uber.com address gets no positive identity
    const promo = scoreOf(m, enc({ fromEmail: "promociones@uber.com", fromName: "Uber", subject: "Descuento", bodyText: "Promoción" }), FACTURAS);
    expect(promo.identity).toBeNull();
    // a client company: many people, all filed
    for (let i = 0; i < 6; i++) m.train(ex(LECTURAS + 1, enc({ fromEmail: `p${i}@cafealtura.mx`, fromName: `Persona ${i}`, subject: "Propuesta", bodyText: "Te comparto la propuesta" })));
    const client = scoreOf(m, enc({ fromEmail: "nueva@cafealtura.mx", fromName: "Nueva", subject: "Propuesta", bodyText: "Te comparto la propuesta" }), LECTURAS + 1);
    expect(client).toMatchObject({ identity: "domain", domainSenders: 6 });
    expect(client.I).toBeGreaterThan(0);
  });

  it("clips each evidence group (identity ±6, content ±4, intents ±3)", () => {
    const m = trained();
    for (let i = 0; i < 500; i++) m.train(ex(FACTURAS, enc()));
    for (let i = 0; i < 3000; i++) m.addBackground(20_000 + i, enc(FRIEND));
    const s = scoreOf(m, enc(), FACTURAS);
    expect(s.I).toBe(6);
    expect(Math.abs(s.C)).toBeLessThanOrEqual(4);
    expect(Math.abs(s.Nint)).toBeLessThanOrEqual(3);
  });

  it("untrain removes exactly what train added", () => {
    const m = trained();
    const before = m.score(enc(FRIEND));
    const extra = ex(FACTURAS, enc(FRIEND), { label: -1, weight: SOURCE_WEIGHT.removal, at: NOW - 400 * DAY });
    m.train(extra);
    expect(m.score(enc(FRIEND))).not.toEqual(before);
    m.untrain(extra);
    const after = m.score(enc(FRIEND));
    after.forEach((s, i) => expect(s.p).toBeCloseTo(before[i]!.p, 12));
  });

  it("background threads are weak negatives that can be removed again", () => {
    const m = trained();
    const f = enc({ fromEmail: "promos@uber.com", fromName: "Uber", subject: "20% de descuento en tu próximo viaje", bodyText: "Usa el código VERANO" });
    const before = scoreOf(m, f, FACTURAS);
    for (let i = 0; i < 20; i++) m.addBackground(9000 + i, f);
    m.addBackground(9000, f); // idempotent
    expect(m.backgroundSize).toBe(420);
    const after = scoreOf(m, f, FACTURAS);
    expect(after.identity).toBe("sender");
    expect(after.I).toBeLessThan(-1);
    expect(after.p).toBeLessThan(before.p);
    for (let i = 0; i < 20; i++) m.removeBackground(9000 + i);
    expect(scoreOf(m, f, FACTURAS).p).toBeCloseTo(before.p, 12);
  });

  it("decays old examples by half a year-ish, never below a quarter", () => {
    const m = new CategorizerModel({ decayRef: NOW });
    expect(m.effectiveWeight({ weight: 1, at: NOW })).toBe(1);
    expect(m.effectiveWeight({ weight: 1, at: NOW - 365 * DAY })).toBeCloseTo(0.5, 10);
    expect(m.effectiveWeight({ weight: 3, at: NOW - 5 * 365 * DAY })).toBeCloseTo(0.75, 10);
    // newer than the reference (trained after the last rebuild): full weight
    expect(m.effectiveWeight({ weight: 1, at: NOW + DAY })).toBe(1);
  });

  it("a bulk add past the content cap teaches identity only", () => {
    const a = new CategorizerModel({ decayRef: NOW });
    const b = new CategorizerModel({ decayRef: NOW });
    for (let i = 0; i < 6; i++) {
      a.train(ex(FACTURAS, enc(), { weight: SOURCE_WEIGHT.bulk, content: true }));
      b.train(ex(FACTURAS, enc(), { weight: SOURCE_WEIGHT.bulk, content: false }));
    }
    const other = enc({ fromEmail: "x@other.com", fromName: "Other" });
    expect(scoreOf(a, other, FACTURAS).C).not.toBe(0);
    expect(scoreOf(b, other, FACTURAS).C).toBe(0);
    expect(scoreOf(b, enc(), FACTURAS).identity).toBe("sender");
  });

  it("flags look-alikes: a trained display name from a different domain", () => {
    const m = trained();
    expect(m.lookAlike(enc({ fromEmail: "alertas@bbva.mx", fromName: "BBVA" }))).toBe(false);
    expect(m.lookAlike(enc({ fromEmail: "seguridad@bbva-mx-alertas.com", fromName: "BBVA" }))).toBe(true);
    expect(m.lookAlike(enc({ fromEmail: "x@banco-andino-seguro.top", fromName: "Banco Andino Seguridad" }))).toBe(true);
    expect(m.lookAlike(enc({ fromEmail: "ana@gmail.com", fromName: "Ana" }))).toBe(false);
  });

  it("counts senders across categories and background", () => {
    const m = trained();
    expect(m.senderSupport(enc())).toBe(8);
    expect(m.senderSupport(enc({ fromEmail: "friend1@gmail.com" }))).toBe(50);
    expect(m.senderSupport(enc({ fromEmail: "nobody@nowhere.dev" }))).toBe(0);
  });

  it("serializes to an exact image", () => {
    const m = trained();
    m.train(ex(FACTURAS, enc(FRIEND), { label: -1, weight: 3, at: NOW - 100 * DAY }));
    const bytes = m.serialize();
    const back = CategorizerModel.deserialize(bytes)!;
    for (const f of [enc(), enc(FRIEND), enc(NEWSLETTER), enc({ fromEmail: "new@x.io" })]) expect(back.score(f)).toEqual(m.score(f));
    expect(back.lookAlike(enc({ fromEmail: "s@bbva-x.com", fromName: "BBVA" }))).toBe(true);
    // background membership survives, so a later categorization can still remove it exactly
    expect(back.hasBackground(1000)).toBe(true);
    back.removeBackground(1000);
    m.removeBackground(1000);
    expect(back.score(enc(FRIEND))).toEqual(m.score(enc(FRIEND)));
    expect(CategorizerModel.deserialize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("explains a prediction with identity, words, intents and counter-evidence", () => {
    const m = trained();
    const reasons = explain(m, feat(), FACTURAS, "Facturas", "Uber Receipts");
    expect(reasons[0]).toEqual({ k: "reason.sameSender", p: { count: 8, category: "Facturas" } });
    expect(reasons.some((r) => typeof r === "object" && r.k === "reason.mentions")).toBe(true);
    expect(reasons).toContainEqual({ k: "reason.intent.amount" });

    const promo = { fromEmail: "promos@uber.com", fromName: "Uber", subject: "20% de descuento", bodyText: "Usa el código" };
    for (let i = 0; i < 10; i++) m.addBackground(9500 + i, enc(promo));
    expect(explain(m, feat(promo), FACTURAS, "Facturas", "Uber").at(-1)).toEqual({ k: "reason.alsoElsewhere", p: { sender: "Uber" } });

    const fresh = explain(m, feat({ fromEmail: "info@netflix.com", fromName: "Netflix", subject: "Tu recibo · $199.00 MXN", bodyText: "Factura disponible" }), FACTURAS, "Facturas", "Netflix");
    expect(fresh[0]).toEqual({ k: "reason.newSender" });
  });

  it("explains in the reader's language: descriptors render through the catalog", () => {
    const m = trained();
    const reasons = explain(m, feat(), FACTURAS, "Facturas", "Uber Receipts");
    const text = (r: Reason) => (typeof r === "string" ? r : translate({ key: r.k, params: r.p }));
    expect(text(reasons[0]!)).toBe("same sender as 8 conversations in Facturas");
    expect(text({ k: "reason.mentions", p: { count: 2, a: "uber", b: "viaje", c: "" } })).toBe("mentions “uber”, “viaje”");
    setLocale("es", es);
    try {
      expect(text(reasons[0]!)).toBe("mismo remitente que 8 conversaciones en Facturas");
      expect(text({ k: "reason.sameSender", p: { count: 1, category: "Facturas" } })).toBe("mismo remitente que 1 conversación en Facturas");
      expect(text({ k: "reason.mentions", p: { count: 1, a: "uber", b: "", c: "" } })).toBe("menciona «uber»");
      expect(text({ k: "reason.mentions", p: { count: 3, a: "a", b: "b", c: "c" } })).toBe("menciona «a», «b», «c»");
      expect(text(reasons.find((r) => typeof r === "object" && r.k === "reason.intent.amount")!)).toBe("incluye un importe");
    } finally {
      setLocale("en", en);
    }
  });

  it("reads stored reasons: descriptors, and strings persisted before them; nothing else", () => {
    expect(parseReasons(JSON.stringify(["mismo remitente que 8 conversaciones en Facturas", { k: "reason.newSender" }, { k: "reason.sameSender", p: { count: 2, category: "X" } }]))).toEqual([
      "mismo remitente que 8 conversaciones en Facturas",
      { k: "reason.newSender" },
      { k: "reason.sameSender", p: { count: 2, category: "X" } },
    ]);
    expect(parseReasons(JSON.stringify([1, null, { p: {} }, { k: "x", p: { a: {} } }, { k: "y", p: [1] }]))).toEqual([]);
    expect(parseReasons("not json")).toEqual([]);
    expect(parseReasons(JSON.stringify({ k: "reason.newSender" }))).toEqual([]);
    expect(parseReasons(null)).toEqual([]);
  });
});

describe("evidence the category has never seen (plan 323)", () => {
  /** "Factura iuspro" in proportion: three vendors' invoices, 6,000 threads of everyday mail with their own rare words. */
  const INVOICES: Partial<FeatureSource>[] = [
    { fromEmail: "billing@posthog.com", fromName: "PostHog", subject: "Tu recibo de PostHog", bodyText: "Recibo total pagado factura cuenta" },
    { fromEmail: "invoice@anthropic.com", fromName: "Anthropic", subject: "Your receipt from Anthropic", bodyText: "Receipt total paid invoice account" },
    { fromEmail: "no_reply@apple.com", fromName: "Apple", subject: "Your Apple invoice", bodyText: "Invoice total paid receipt account" },
  ];
  const RARE = Array.from({ length: 60 }, (_, i) => `palabra${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
  function mailbox(): CategorizerModel {
    const m = new CategorizerModel({ decayRef: NOW });
    for (let i = 0; i < 11; i++) for (const r of INVOICES) m.train(ex(FACTURAS, enc(r)));
    // each rare word in two background threads: rare enough that the old smoothing made it evidence for any small category
    for (let i = 0; i < 6000; i++) {
      const words = i < 120 ? RARE.slice((i % 30) * 2, (i % 30) * 2 + 2).join(" ") + " " + RARE.slice(30 + (i % 30), 31 + (i % 30)).join(" ") : "hola amigo nos vemos";
      m.addBackground(50_000 + i, enc({ ...FRIEND, fromEmail: `amigo${i % 40}@gmail.com`, bodyText: words }));
    }
    return m;
  }
  const newsletter = () => enc({ fromEmail: "carlo@newsletter.example", fromName: "Carlo Sala", subject: "como ganarle a tu competencia", bodyText: RARE.join(" ") });

  it("a long mail of words the category never saw isn't evidence for it, and isn't suggested", () => {
    const m = mailbox();
    const [s] = m.score(newsletter(), [FACTURAS]);
    expect(s!.C).toBeLessThanOrEqual(0);
    expect(s!.p).toBeLessThan(POLICY.suggestP);
    expect(decide({ mode: "suggest", autoEligible: false, scores: [s!], categories: new Map([[FACTURAS, { autoApply: true, kept: 0, reverted: 0 }]]), vetoes: new Map(), lookAlike: false, senderSupport: 0, automatedSender: false })[0]!.decision).toBe("none");
    // a known invoice word still counts for it
    expect(m.featureStats(fnv1a("b:invoice"), FACTURAS).llr).toBeGreaterThan(1);
    expect(m.featureStats(fnv1a(`b:${RARE[0]}`), FACTURAS).llr).toBeLessThanOrEqual(0);
  });

  it("a sender never filed in the category is no identity evidence for it", () => {
    const m = mailbox();
    for (let i = 0; i < 3; i++) m.addBackground(80_000 + i, enc({ ...FRIEND, fromEmail: "carlo@newsletter.example" }));
    expect(m.score(newsletter(), [FACTURAS])[0]!.I).toBeLessThanOrEqual(0);
  });

  it("explanations never name a word the category never saw", () => {
    const m = mailbox();
    const f = extractFeatures({ fromEmail: "carlo@newsletter.example", fromName: "Carlo", listId: null, subject: "como ganarle", bodyText: RARE.join(" "), replied: false, attachmentNames: [] }, ctx);
    expect(explain(m, f, FACTURAS, "Facturas", "Carlo").some((r) => typeof r === "object" && r.k === "reason.mentions")).toBe(false);
  });

  it("content evidence is the clipped llr of each supported word over √k, both scoring passes alike", () => {
    const m = mailbox();
    // a word with only negatives in the category (a rejected mail's), alongside invoice words and background-only words
    m.train(ex(FACTURAS, enc({ fromEmail: "x@y.example", fromName: "X", subject: "palabrarechazada", bodyText: "palabrarechazada" }), { label: -1, weight: 1 }));
    m.train(ex(FACTURAS, enc({ fromEmail: "x@y.example", fromName: "X", subject: "palabrarechazada", bodyText: "palabrarechazada otra" }), { label: -1, weight: 1 }));
    // the category's own words in two background threads too: the correction pass takes out a baseline the clamp changed
    for (let i = 0; i < 2; i++) m.addBackground(70_000 + i, enc({ ...FRIEND, fromEmail: `otro${i}@gmail.com`, bodyText: "invoice total recibido" }));
    // a word in exactly one training example: below support, in no sum and no k
    m.train(ex(FACTURAS, enc({ fromEmail: "z@w.example", fromName: "Z", subject: "unicaenelmundo", bodyText: "" }), { label: -1, weight: 1 }));
    const mixed = { fromEmail: "new@vendor.example", fromName: "Vendor", subject: "Your invoice unicaenelmundo", bodyText: `invoice total palabrarechazada ${RARE.slice(0, 10).join(" ")}` };
    const f = extractFeatures({ listId: null, replied: false, attachmentNames: [], ...mixed }, ctx);
    const oracle = () => {
      let sum = 0;
      for (const t of f.tokens) {
        const h = fnv1a(t);
        if (m.support(h) < 2) continue;
        const llr = m.featureStats(h, FACTURAS).llr;
        sum += Math.max(-3, Math.min(3, llr));
      }
      // every word of the mail counts toward its length, known or not
      const k = f.tokens.length;
      return k ? Math.max(-4, Math.min(4, sum / Math.sqrt(k))) : 0;
    };
    const encoded = encodeFeatures(f);
    expect(m.score(encoded)[0]!.C).toBeCloseTo(oracle(), 9);
    // warm cache, a category subset, and after a train / untrain round trip
    expect(m.score(encoded)[0]!.C).toBeCloseTo(oracle(), 9);
    expect(m.score(encoded, [FACTURAS])[0]!.C).toBeCloseTo(oracle(), 9);
    const extra = ex(FACTURAS, enc(INVOICES[0]));
    m.train(extra);
    expect(m.score(encoded, [FACTURAS])[0]!.C).toBeCloseTo(oracle(), 9);
    m.untrain(extra);
    expect(m.score(encoded)[0]!.C).toBeCloseTo(oracle(), 9);
    expect(m.support(fnv1a("s:unicaenelmundo"))).toBe(1);
  });

  it("a snapshot from another scoring version isn't adopted (the model is rebuilt)", () => {
    const m = mailbox();
    const bytes = m.serialize();
    const text = (b: Uint8Array) => {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const len = dv.getUint32(4, true);
      return { len, chars: new Uint16Array(b.buffer.slice(b.byteOffset + 16, b.byteOffset + 16 + len * 2)) };
    };
    const patched = (from: string, to: string) => {
      expect(to.length).toBe(from.length);
      const out = bytes.slice();
      const { len, chars } = text(out);
      const header = String.fromCharCode(...chars);
      const at = header.indexOf(from);
      expect(at).toBeGreaterThan(-1);
      const view = new Uint16Array(out.buffer, 16, len);
      for (let i = 0; i < to.length; i++) view[at + i] = to.charCodeAt(i);
      return out;
    };
    const field = `"scoring":${SCORING_V},`;
    expect(CategorizerModel.deserialize(bytes)).not.toBeNull();
    // written before plan 323: no field at all
    expect(CategorizerModel.deserialize(patched(field, " ".repeat(field.length)))).toBeNull();
    expect(CategorizerModel.deserialize(patched(field, `"scoring":${SCORING_V + 1},`.slice(0, field.length)))).toBeNull();
  });
});

describe("what can't speak for a category on its own (plan 323)", () => {
  const RECEIPT = (i: number, from: string, name: string): Partial<FeatureSource> => ({
    fromEmail: from,
    fromName: name,
    subject: `Your receipt from ${name} #${1000 + i}`,
    bodyText: `Receipt ${1000 + i}. Amount paid $${20 + i}.00. Date paid Oct ${1 + (i % 27)}, 2026. Payment method Visa 4242. Questions? Contact support.`,
    attachmentNames: [`Invoice-${i}.pdf`],
  });
  const VENDORS = [["receipts+acct_a@stripe.com", "PostHog"], ["receipts+acct_b@stripe.com", "Linear"], ["receipts+acct_c@stripe.com", "Notion"], ["invoice@anthropic.com", "Anthropic"], ["no_reply@apple.com", "Billing"]] as const;
  const EVERYDAY = ["Hola, vamos a comer el sabado? Un abrazo", "Meeting notes from yesterday, see you Monday", "New comment on your pull request", "Photos from the trip are up"];
  function receipts(): CategorizerModel {
    const m = new CategorizerModel({ decayRef: NOW });
    for (let i = 0; i < 30; i++) m.train(ex(FACTURAS, enc(RECEIPT(i, VENDORS[i % 5]![0], VENDORS[i % 5]![1]))));
    for (let i = 0; i < 400; i++) m.addBackground(10_000 + i, enc({ fromEmail: `friend${i % 40}@gmail.com`, fromName: `Friend ${i % 40}`, subject: "Hola", bodyText: EVERYDAY[i % 4] }));
    return m;
  }
  const facturas = (m: CategorizerModel, over: Partial<FeatureSource>) => m.score(enc(over), [FACTURAS])[0]!;

  it("counts the category's own words, never a number's shape or an intent", () => {
    const m = receipts();
    // an amount and a year: the receipts' shapes, none of their words
    const promo = facturas(m, { fromEmail: "news@bookshop.example", fromName: "Bookshop", subject: "Summer reading 2026", bodyText: "Special offer $45.00 today only on summer reading." });
    expect(promo.Nint).toBeGreaterThan(0);
    expect(promo.words).toBe(0);
    const vercel = facturas(m, RECEIPT(77, "billing@vercel.com", "Vercel"));
    expect(vercel.words).toBeGreaterThanOrEqual(POLICY.contentMinWords);
  });

  it("words nobody has seen still make a mail longer: a few of the category's words in a long newsletter don't carry it", () => {
    const m = receipts();
    const prose = Array.from({ length: 100 }, (_, i) => `prose${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcd"[Math.floor(i / 26)]}x`).join(" ");
    const short = facturas(m, { fromEmail: "editor@weekly.example", fromName: "Weekly", subject: "This week", bodyText: "receipt payment method" });
    const long = facturas(m, { fromEmail: "editor@weekly.example", fromName: "Weekly", subject: "This week", bodyText: `receipt payment method ${prose}` });
    expect(long.words).toBe(short.words);
    expect(long.C).toBeLessThan(short.C / 3);
    expect(decide({ mode: "suggest", autoEligible: false, scores: [long], categories: new Map([[FACTURAS, { autoApply: true, kept: 0, reverted: 0 }]]), vetoes: new Map(), lookAlike: false, senderSupport: 0, automatedSender: false })[0]!.gate).toBe("weak-content");
  });

  it("a role-only name reused elsewhere isn't a look-alike; a brand still is", () => {
    const m = receipts();
    expect(m.lookAlike(enc(RECEIPT(80, "billing@acme.example", "Acme Billing")))).toBe(false);
    expect(m.lookAlike(enc(RECEIPT(81, "billing@other.example", "Billing")))).toBe(false);
    expect(m.lookAlike(enc(RECEIPT(82, "receipts@anthropic-billing.example", "Anthropic")))).toBe(true);
  });
});
