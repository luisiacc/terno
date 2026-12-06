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

  it("review #8: with a deploy's version, the page names it and when it was deployed (staging says it's staging); without one, nothing", () => {
    const version = { id: "178b1547-1b0e-46ec-8753-59d78bde4853", timestamp: "2026-11-28T23:45:12Z" };
    const staged = homePage("en", version, true);
    expect(staged).toContain("<code>178b1547</code>");
    expect(staged).toContain("Staging · deployed Nov 28, 2026, 11:45 PM UTC");
    expect(homePage("es", version, true)).toContain("Staging · desplegado el");
    // plan 340: production's deploy waits for its version on the page too, without the word staging
    const live = homePage("en", version);
    expect(live).toContain("<code>178b1547</code>");
    expect(live).toContain("Deployed Nov 28, 2026, 11:45 PM UTC");
    expect(live).not.toContain("Staging");
    expect(homePage("es", version)).toContain("Desplegado el");
    expect(homePage("en", null)).not.toContain("<code>");
  });

  it("plan 340: in production every code goes through Email Service as terno.app, never the outbox, and @example.com may not ask", async () => {
    expect(mayMailCode({ ENVIRONMENT: "production" }, "someone@gmail.com")).toBe(true);
    expect(mayMailCode({ ENVIRONMENT: "production" }, "tester@example.com")).toBe(false);
    // staging's list means nothing there
    expect(mayMailCode({ ENVIRONMENT: "production", SIGN_IN_ALLOW: "" }, "anyone@outlook.com")).toBe(true);
    const h = await startWorker({ production: true, email: ["signin@terno.app"] });
    try {
      const ins = await install(h);
      const sent = await h.post("/v1/auth/code", { email: "someone@gmail.com" }, ins.auth);
      expect(sent.status).toBe(200);
      // the code exists (hashed) and went to the provider; nothing readable was kept
      expect(await h.db.prepare("SELECT COUNT(*) AS n FROM email_challenges WHERE email = 'someone@gmail.com'").first("n")).toBe(1);
      expect(await h.db.prepare("SELECT COUNT(*) AS n FROM dev_outbox").first("n")).toBe(0);
    } finally {
      await h.dispose();
    }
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
