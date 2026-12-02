import { rowMatchOf, type ThreadSummary } from "@terno/core";
import { describe, expect, it } from "vitest";
import { bodyLine, excerptsWanted } from "./palette-mail";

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
