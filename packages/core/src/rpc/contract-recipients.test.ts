/** Plan 392: a message goes when any of To, Cc and Bcc names someone, on every compose method. */
import { t } from "@terno/i18n";
import { describe, expect, it } from "vitest";
import { hasRecipient } from "../address";
import { contract } from "./contract";

const someone = [{ name: "", email: "ana@example.com" }];
const base = { accountId: 1, subject: "Hola", bodyText: "x" };
const held = { draftId: 4, draftGeneration: "g", draftRevision: 2 };

describe("recipients at the RPC boundary", () => {
  const methods = [
    ["compose.send", {}],
    ["compose.hold", held],
    ["compose.schedule", { ...held, sendAt: 1 }],
  ] as const;

  it.each(methods)("%s takes a message to Bcc alone, or Cc alone", (method, extra) => {
    const params = contract[method].params;
    expect(params.safeParse({ ...base, ...extra, to: [], bcc: someone }).success).toBe(true);
    expect(params.safeParse({ ...base, ...extra, to: [], cc: someone }).success).toBe(true);
    expect(params.safeParse({ ...base, ...extra, to: someone }).success).toBe(true);
  });

  it.each(methods)("%s refuses a message to nobody", (method, extra) => {
    const parsed = contract[method].params.safeParse({ ...base, ...extra, to: [], cc: [], bcc: [] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["to"]);
    // in the user's language, as the composer says it
    expect(parsed.error?.issues[0]?.message).toBe(t("compose.noRecipient"));
  });

  it("hasRecipient reads all three", () => {
    expect(hasRecipient({ to: [], cc: [], bcc: [] })).toBe(false);
    expect(hasRecipient({ to: [] })).toBe(false);
    expect(hasRecipient({ to: [], bcc: [1] })).toBe(true);
  });
});
