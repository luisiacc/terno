import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { threadLabel } from "./thread-label";

afterEach(() => setLocale("en", en));

const row = { from: "Marta Ruiz", unread: true, messageCount: 3, subject: "Lease", date: "8:47", snippet: "Please sign it." };

describe("threadLabel", () => {
  it("says the unread dot and the count with its word, after the sender", () => {
    expect(threadLabel(row)).toBe("Marta Ruiz, unread, 3 messages, Lease, 8:47, Please sign it.");
  });

  it("says neither for a read, single message", () => {
    expect(threadLabel({ ...row, unread: false, messageCount: 1 })).toBe("Marta Ruiz, Lease, 8:47, Please sign it.");
  });

  it("says the star and the paperclip the row shows (plan 427)", () => {
    expect(threadLabel({ ...row, starred: true, hasAttachments: true })).toBe("Marta Ruiz, unread, 3 messages, starred, Lease, 8:47, has attachments, Please sign it.");
  });

  it("speaks the active language", () => {
    setLocale("es", es);
    expect(threadLabel(row)).toBe(`Marta Ruiz, ${es["list.row.unread"]}, 3 mensajes, Lease, 8:47, Please sign it.`);
  });
});
