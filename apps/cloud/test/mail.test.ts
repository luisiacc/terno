import { describe, expect, it } from "vitest";
import { homePage } from "../src/copy";
import { emailService, MailError, mayMailCode, type MailBinding } from "../src/mail-send";
import { install, lastCode, startWorker } from "./harness";

// Plan 302: sign-in codes through Cloudflare Email Service on staging.
describe("plan 302: sign-in mail", () => {
  it("sends plain text from Terno's address through the binding, and turns the provider's refusal into a MailError with its code", async () => {
    const sent: unknown[] = [];
    const ok = emailService({ send: async (m: unknown) => (sent.push(m), { messageId: "m1" }) } as unknown as MailBinding, { email: "signin@staging.terno.app", name: "Terno" });
    expect(await ok.send({ to: "owner@terno.app", subject: "Your Terno code", text: "Your Terno code is 123456." })).toEqual({ from: "signin@staging.terno.app" });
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
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await (await h.fetch("/", { headers: { "accept-language": "es-MX,es" } })).text()).toContain("El servidor de Terno para Pro");
    } finally {
      await h.dispose();
    }
  });

  it("review #8: with a deploy's version (staging), the page names it and when it was deployed; without one, nothing", () => {
    const staged = homePage("en", { id: "178b1547-1b0e-46ec-8753-59d78bde4853", timestamp: "2026-11-28T23:45:12Z" });
    expect(staged).toContain("<code>178b1547</code>");
    expect(staged).toContain("Staging · deployed Nov 28, 2026, 11:45 PM UTC");
    expect(homePage("es", { id: "178b1547-1b0e-46ec-8753-59d78bde4853", timestamp: "2026-11-28T23:45:12Z" })).toContain("Staging · desplegado el");
    expect(homePage("en", null)).not.toContain("<code>");
  });

  it("review #5: a code whose mail fails is never kept: it retires nothing and doesn't count against the limits", async () => {
    const h = await startWorker({ vars: { ENVIRONMENT: "staging", PUBLIC_ORIGIN: "https://cloud.staging.terno.app", MAIL_FROM: "signin@staging.terno.app", CREEM_WEBHOOK_SECRET: "", SIGN_IN_ALLOW: "owner@terno.app" }, base: "https://cloud.staging.terno.app" });
    try {
      const ins = await install(h);
      // to @example.com the outbox takes it; then the same install asks for an address whose mail fails (no binding here)
      expect((await h.post("/v1/auth/code", { email: "qa@example.com" }, ins.auth)).status).toBe(200);
      const first = await lastCode(h, "qa@example.com");
      for (let i = 0; i < 6; i++) expect((await h.post("/v1/auth/code", { email: "owner@terno.app" }, ins.auth)).status).toBe(503);
      // none of the failed ones was kept, so none counts against the address's five an hour
      expect(await h.db.prepare("SELECT COUNT(*) AS n FROM email_challenges WHERE email = 'owner@terno.app'").first("n")).toBe(0);
      const verified = await h.post("/v1/auth/code/verify", { email: "qa@example.com", code: first }, ins.auth);
      expect(verified.status).toBe(200);
    } finally {
      await h.dispose();
    }
  });
});
