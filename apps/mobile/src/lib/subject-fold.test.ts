import { describe, expect, it } from "vitest";
import { foldedSubject } from "./subject-fold";

const shown = (s: string) => foldedSubject(s).parts.map((p) => p.folded ?? p.text).join("");
const whole = (s: string) => foldedSubject(s).parts.map((p) => p.text).join("");

describe("foldedSubject (plan 436 §2)", () => {
  it("folds an order number inside its brackets, and joins back to the subject", () => {
    const s = "Your Temu order (#PO-211-16227922289270331) is waiting for your review!";
    expect(shown(s)).toBe("Your Temu order (#PO-211…0331) is waiting for your review!");
    expect(whole(s)).toBe(s);
    expect(foldedSubject(s).folds).toBe(true);
  });

  it("leaves words, dates, short numbers and long words alone", () => {
    for (const s of ["Meeting on 2026-12-12 at 10:30", "Invoice 48213", "Supercalifragilisticexpialidocious news", "Order #1234567 shipped"]) {
      expect(foldedSubject(s)).toEqual({ parts: [{ text: s }], folds: false });
    }
  });

  it("never folds a link or an address that holds a long number", () => {
    for (const s of ["See https://shop.example.com/orders/16227922289270331", "Reply to orders-16227922289270331@mail.example.com"]) {
      expect(foldedSubject(s).folds).toBe(false);
    }
  });

  it("folds several runs, at the start and at the end, with a stop after one", () => {
    const s = "AB12345678901234 replaces CD98765432109876.";
    expect(shown(s)).toBe("AB12345…1234 replaces CD98765…9876.");
    expect(whole(s)).toBe(s);
    expect(foldedSubject(s).parts.filter((p) => p.folded)).toHaveLength(2);
  });

  it("an empty subject is one empty part", () => {
    expect(foldedSubject("")).toEqual({ parts: [{ text: "" }], folds: false });
  });

  it("cuts by code point, never through an emoji's halves (Astra's code review, 11)", () => {
    const s = "Ticket 📦📦📦📦📦📦📦1234567890📦📦📦📦 ready";
    const short = foldedSubject(s).parts.find((p) => p.folded)!.folded!;
    expect(short).toBe("📦📦📦📦📦📦📦…📦📦📦📦");
    expect(whole(s)).toBe(s);
  });
});
