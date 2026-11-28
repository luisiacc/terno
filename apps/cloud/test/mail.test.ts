import { describe, expect, it } from "vitest";
import { emailService, MailError, mayMailCode, type MailBinding } from "../src/mail-send";
import { startWorker } from "./harness";

// Plan 302: sign-in codes through Cloudflare Email Service on staging.
describe("plan 302: sign-in mail", () => {
  it("sends plain text from Terno's address through the binding, and turns the provider's refusal into a MailError with its code", async () => {
    const sent: unknown[] = [];
    const ok = emailService({ send: async (m: unknown) => (sent.push(m), { messageId: "m1" }) } as unknown as MailBinding, { email: "signin@staging.terno.app", name: "Terno" });
    await ok.send({ to: "owner@terno.app", subject: "Your Terno code", text: "Your Terno code is 123456." });
    expect(sent).toEqual([{ from: { email: "signin@staging.terno.app", name: "Terno" }, to: "owner@terno.app", subject: "Your Terno code", text: "Your Terno code is 123456." }]);
    const refused = emailService({ send: async () => Promise.reject(Object.assign(new Error("nope"), { code: "E_RECIPIENT_SUPPRESSED" })) } as unknown as MailBinding, { email: "a@b.c", name: "Terno" });
    await expect(refused.send({ to: "x@terno.app", subject: "s", text: "t" })).rejects.toMatchObject({ name: "MailError", code: "E_RECIPIENT_SUPPRESSED" });
    await expect(refused.send({ to: "x@terno.app", subject: "s", text: "t" })).rejects.toBeInstanceOf(MailError);
  });

  it("on staging, only @example.com and the listed addresses (any case, spaces around commas) may ask for a code; elsewhere anyone", () => {
    const staging = { ENVIRONMENT: "staging", SIGN_IN_ALLOW: " Owner@terno.app ,second@luisiacc.org" };
    expect(mayMailCode(staging, "owner@terno.app")).toBe(true);
    expect(mayMailCode(staging, "second@luisiacc.org")).toBe(true);
    expect(mayMailCode(staging, "qa@example.com")).toBe(true);
    expect(mayMailCode(staging, "qa@example.com.evil.test")).toBe(false);
    expect(mayMailCode(staging, "someone@gmail.com")).toBe(false);
    expect(mayMailCode({ ENVIRONMENT: "staging" }, "owner@terno.app")).toBe(false);
    expect(mayMailCode({ ENVIRONMENT: "dev" }, "someone@gmail.com")).toBe(true);
  });

  it("the address in a browser says what it is, in the visitor's language, with no version outside staging", async () => {
    const h = await startWorker();
    try {
      const res = await h.fetch("/");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      const page = await res.text();
      expect(page).toContain("Terno's server for Pro");
      expect(page).toContain('href="https://terno.app"');
      expect(page).not.toContain("Staging");
      expect(await (await h.fetch("/", { headers: { "accept-language": "es-MX,es" } })).text()).toContain("El servidor de Terno para Pro");
    } finally {
      await h.dispose();
    }
  });
});
