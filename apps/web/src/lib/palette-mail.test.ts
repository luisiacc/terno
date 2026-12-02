import { rowMatchOf, type ThreadSummary } from "@terno/core";
import { describe, expect, it } from "vitest";
import { askExcerpts, bodyLine, excerptsWanted } from "./palette-mail";

const row = (id: number, extra: Partial<ThreadSummary> = {}): ThreadSummary => ({ id, accountId: 1, subject: "Tu pedido", snippet: "Gracias por tu compra.", fromName: "Tienda", fromEmail: "hola@tienda.example", messageCount: 1, hasAttachments: false, starred: false, categoryIds: [], unread: false, lastDate: 1, ...extra });

describe("plan 331: a found conversation's body line", () => {
  const match = rowMatchOf("disponible");

  it("none when the subject or the sender says why it's here", () => {
    expect(bodyLine(match, row(1, { subject: "Ya está disponible la factura" }), "La factura ya está disponible.")).toBeNull();
    expect(bodyLine(match, row(2, { fromName: "Disponible SL" }), undefined)).toBeNull();
  });

  it("the excerpt when the backend found one, else the snippet when it holds the match, else none", () => {
    expect(bodyLine(match, row(3), "El modelo ya está disponible en tu tienda.")).toBe("El modelo ya está disponible en tu tienda.");
    // accents fold as the search folds them
    expect(bodyLine(match, row(4, { snippet: "Ya está DISPONÍBLE para ti" }), undefined)).toBe("Ya está DISPONÍBLE para ti");
    expect(bodyLine(match, row(5), undefined)).toBeNull();
  });

  it("none for a query nothing of which can be in a body (from:, is:…)", () => {
    expect(bodyLine(rowMatchOf("from:tienda"), row(6), "Gracias")).toBeNull();
    expect(bodyLine(rowMatchOf("is:unread"), row(7), "Gracias")).toBeNull();
    expect(excerptsWanted(rowMatchOf("from:tienda"), [row(8)])).toEqual([]);
  });

  it("asks for an excerpt only for the rows whose own words, the snippet too, don't explain them", () => {
    const rows = [row(10, { subject: "disponible ya" }), row(11, { snippet: "ya disponible" }), row(12)];
    expect(excerptsWanted(match, rows)).toEqual([12]);
  });

  it("a query of two words: a row showing only one of them still shows its body line", () => {
    const both = rowMatchOf("factura disponible");
    expect(bodyLine(both, row(13, { subject: "Tu factura" }), "La factura ya está disponible.")).toBe("La factura ya está disponible.");
    expect(excerptsWanted(both, [row(13, { subject: "Tu factura" })])).toEqual([13]);
  });
});

describe("plan 331: the excerpts asked for, a few at a time", () => {
  const ids = Array.from({ length: 23 }, (_, i) => i + 1);

  it("ten at a time from the top, one ask after the other, each answer handed on", async () => {
    const asked: number[][] = [];
    const got: number[] = [];
    await askExcerpts(ids, async (threadIds) => (asked.push(threadIds), threadIds.map((threadId) => ({ threadId, text: "x" }))), () => true, (e) => got.push(...e.map((x) => x.threadId)));
    expect(asked.map((a) => a.length)).toEqual([10, 10, 3]);
    expect(got).toEqual(ids);
  });

  it("a failed ask loses only its own rows", async () => {
    const got: number[] = [];
    let n = 0;
    await askExcerpts(ids, async (threadIds) => {
      if (n++ === 0) throw new Error("read failed");
      return threadIds.map((threadId) => ({ threadId, text: "x" }));
    }, () => true, (e) => got.push(...e.map((x) => x.threadId)));
    expect(got).toEqual(ids.slice(10));
  });

  it("a stale answer ends it: nothing handed on, nothing more asked", async () => {
    let alive = true;
    const asked: number[][] = [];
    const got: number[] = [];
    await askExcerpts(ids, async (threadIds) => {
      asked.push(threadIds);
      alive = false;
      return threadIds.map((threadId) => ({ threadId, text: "x" }));
    }, () => alive, (e) => got.push(...e.map((x) => x.threadId)));
    expect(asked).toHaveLength(1);
    expect(got).toEqual([]);
  });
});
