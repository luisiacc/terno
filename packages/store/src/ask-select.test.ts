import { describe, expect, it, onTestFinished, vi } from "vitest";
import { selectPassages, type SelectItem } from "./ask-select";

/**
 * Plan 453: which part of each email the answer reads. The fixtures are made up in the shape of real mail that failed:
 * shipping notices made from HTML (one long line after a header of links), the code past character 1,200, the sender's
 * name at the top.
 */

const HEADER = [
  "-----------------------------------------------------------------------",
  "Shopmart",
  "-----------------------------------------------------------------------",
  "To properly view the full message content, please open this email in a high version mail client or browser.",
  "Visit this website to see our recommended products: https://shop.example/landing.html?_x_cid=textmail&msgid=81",
  "Unsubscribe",
  "https://shop.example/unsubscribe.html?_x_src=mail&msgid=81",
  "Terms & Conditions",
  "https://shop.example/terms-of-use.html?_x_src=mail",
].join("\n\n");
const FOOTER = "NOTA: Este es un email generado automáticamente, no lo respondas. Dirección de la oficina: 725 Example Ave, Suite 202, Santa Monica, CA 90401 Ten en cuenta que las devoluciones no se aceptarán en esta dirección.";

/** One notice: GOFO's sentence with the code, or USPS's "Ver detalles" line, inside a run-on body. */
function notice(i: number, carrier: "GOFO" | "USPS" = i % 5 === 4 ? "USPS" : "GOFO") {
  const code = carrier === "GOFO" ? `GFUS0108${String(7700000000 + i * 7919).padStart(10, "0")}` : `93001110839${String(10000000000 + i * 104729).slice(0, 11)}`;
  const order = `PO-211-${String(16227700000000 + i * 31337)}0331`;
  const said = carrier === "GOFO" ? `El número de seguimiento asignado por GOFO es ${code}. Puedes hacer clic en "Rastrear pedido" para ver los detalles.` : `Cómo encontrar el paquete Rastrear pedido   Dejar una reseña | Obtener ayuda   Ver detalles en USPS ${code}  `;
  const body = `${HEADER}\n\n-----------------------------------------------------------------------  Hola Luis, Tu pedido ha sido enviado y el número de seguimiento ya está disponible.   Entrega: 2-7 días hábiles (${8 + (i % 5)}-15 dic)   Obtén un crédito de $5.00 en menos de 48 horas si se entrega después del 15 dic. ${"Explora artículos con entrega rápida Local | Entrega rápida: 80.9% en 6 días     Ver más artículos     ".repeat(6)} ${said}   ID del pedido: ${order}   ${FOOTER}`;
  return { code, order, body, subject: `El pedido ya fue enviado y el número de seguimiento de ${carrier} está disponible (ID del pedido: #${order})` };
}

const item = (n: ReturnType<typeof notice>, cap: number, over: Partial<SelectItem> = {}): SelectItem => ({ text: n.body, group: "orders@shop.example", words: ["tracking", "shopmart"], header: `Shopmart orders@shop.example ${n.subject}`, cap, ...over });
const TRACKING = { words: ["tracking number", "número de seguimiento", "seguimiento", "rastreo"], kind: "code" as const };

describe("each email shows its fact (plan 453)", () => {
  for (const [count, cap] of [[8, 2400], [300, 1200], [600, 640]] as const) {
    it(`${count} notices at ${cap} characters each: every one shows its own code, with or without the planner's words`, async () => {
      const notices = Array.from({ length: count }, (_, i) => notice(i));
      expect(notices[0]!.body.indexOf(notices[0]!.code)).toBeGreaterThan(1200);
      for (const find of [TRACKING, null]) {
        const out = (await selectPassages(notices.map((n) => item(n, cap)), find))!;
        for (const [i, n] of notices.entries()) {
          expect(out[i]!.text).toContain(n.code);
          expect(out[i]!.text.length).toBeLessThanOrEqual(cap);
          // only its own: nothing moves between emails
          for (const other of [notices[(i + 1) % count]!, notices[(i + 2) % count]!]) if (other.code !== n.code) expect(out[i]!.text).not.toContain(other.code);
        }
      }
    });
  }

  it("the template's boilerplate isn't what a short passage spends itself on", async () => {
    const notices = Array.from({ length: 300 }, (_, i) => notice(i));
    const out = (await selectPassages(notices.map((n) => item(n, 640)), TRACKING))!;
    for (const p of out) {
      expect(p.text).not.toContain("Unsubscribe");
      expect(p.text).not.toContain("Dirección de la oficina");
      expect(p.part).toBe(true);
    }
  });

  it("a number the subject already shows loses to the one it doesn't", async () => {
    const n = notice(4, "USPS");
    const [out] = (await selectPassages([item(n, 300)], null))!;
    expect(out!.text).toContain(n.code);
  });

  it("an email that fits is read whole, and isn't said to be in part", async () => {
    const [out] = (await selectPassages([{ text: "Your code is GFUS0000123456.", group: "a@x.test", words: [], header: "", cap: 2400 }], TRACKING))!;
    expect(out).toEqual({ text: "Your code is GFUS0000123456.", part: false });
  });

  it("a label on its own line comes with its value", async () => {
    const text = `${"Thanks for shopping with us. ".repeat(80)}\nTracking number:\n1Z999AA10123456784\n${"More words about nothing in particular. ".repeat(80)}`;
    const [out] = (await selectPassages([{ text, group: "a@x.test", words: [], header: "", cap: 300 }], { words: ["tracking number"], kind: "code" }))!;
    expect(out!.text).toContain("Tracking number:\n1Z999AA10123456784");
  });

  it("twelve receipts of the same amount each keep it, and a refund keeps what says it's one", async () => {
    const receipt = (i: number, refund = false) => `${"Thanks for your subscription. We hope you enjoy the show. ".repeat(20)}\n${refund ? "Refund issued to your card." : "Payment received."}\nAmount: $15.99\nInvoice INV-${10000 + i}\n${"Manage your account settings online at any time. ".repeat(20)}`;
    const items = Array.from({ length: 12 }, (_, i) => ({ text: receipt(i, i === 11), group: "billing@stream.example", words: [], header: "Streamy billing@stream.example Your receipt", cap: 400 }));
    const out = (await selectPassages(items, { words: ["amount", "total", "importe"], kind: "amount" }))!;
    for (const p of out) expect(p.text).toContain("$15.99");
    expect(out[11]!.text).toContain("Refund issued");
  });

  it("prose with nothing to go on reads as before: its start and the stretch around the word that found it", async () => {
    const text = `${"We walked along the river and talked about the summer. ".repeat(40)}The lease renews in March.${" Then we went home.".repeat(60)}`;
    const [out] = (await selectPassages([{ text, group: "friend@x.test", words: ["lease"], header: "Ana friend@x.test Hello", cap: 1200 }], null))!;
    expect(out!.text.startsWith("We walked along the river")).toBe(true);
    expect(out!.text).toContain("The lease renews in March.");
  });

  it("stops when asked", async () => {
    const notices = Array.from({ length: 50 }, (_, i) => notice(i));
    expect(await selectPassages(notices.map((n) => item(n, 640)), TRACKING, { signal: { aborted: true } })).toBeNull();
  });

  it("gives the event loop back while it works", async () => {
    const notices = Array.from({ length: 600 }, (_, i) => notice(i));
    let yields = 0;
    await selectPassages(notices.map((n) => item(n, 640)), TRACKING, { yieldTo: async () => void yields++ });
    // the slicer's budget is time: a crowded machine yields more, never none over 600 bodies
    expect(yields).toBeGreaterThan(0);
  });
});

describe("plan 453, after Codex's code review", () => {
  const one = async (text: string, cap: number, find: Parameters<typeof selectPassages>[1] = TRACKING, header = "") => (await selectPassages([{ text, group: "a@x.test", words: [], header, cap }], find))![0]!;

  it("a failed payment stays beside its amount, ahead of what the email opens with", async () => {
    const text = `Your receipt\n${"Details about your plan and its renewal ".repeat(5).slice(0, 150)}\nAmount: $15.99\nPayment failed because your card has expired and needs to be updated.\n${"Thanks for being with us. ".repeat(20)}`;
    const out = await one(text, 240, { words: ["amount"], kind: "amount" });
    expect(out.text).toContain("$15.99");
    expect(out.text).toContain("Payment failed");
    expect(out.text.length).toBeLessThanOrEqual(240);
  });

  it("the best line fits a passage its own size: a gap is only between two stretches", async () => {
    const line = `Tracking number GFUS01087712855553 ${"x".repeat(240)}`.slice(0, 240);
    const text = `${"y".repeat(240)} ${line} ${"z".repeat(240)} ${"w".repeat(240)}`;
    const out = await one(text, 240);
    expect(out.text).toContain("GFUS01087712855553");
    expect(out.text.length).toBeLessThanOrEqual(240);
  });

  it("a fact past four thousand lines is read", async () => {
    const out = await one(`${"Item description.\n".repeat(4000)}Tracking number: GFUS1234567890.`, 600);
    expect(out.text).toContain("GFUS1234567890");
  });

  it("text with no space to cut at is cut where it stands, and still read", async () => {
    const out = await one(`${"a".repeat(100_000)}\nTracking number: GFUS1234567890.`, 600);
    expect(out.text).toContain("GFUS1234567890");
  });

  it("stops inside one long email, not only between emails", async () => {
    // a clock a millisecond on at every look: the slicer's turn comes by lines read, not by how fast this machine is
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now++);
    onTestFinished(() => clock.mockRestore());
    const signal = { aborted: false };
    let yields = 0;
    const text = `${"Item description number one.\n".repeat(20_000)}Tracking number: GFUS1234567890.`;
    const out = await selectPassages([{ text, group: "a@x.test", words: [], header: "", cap: 600 }], TRACKING, {
      signal,
      yieldTo: async () => {
        if (++yields === 1) signal.aborted = true;
      },
    });
    // a single email's lines alone give the slicer its turns; a stop there is a stop
    expect(yields).toBe(1);
    expect(out).toBeNull();
  });
});
