import { describe, expect, it } from "vitest";
import { serversFor } from "./mail-servers";
import { addRequest, adviceFor, EMPTY_IMAP_FORM, serversShown, withEmail, withServer } from "./imap-form";

const BOTH = ["google", "microsoft"] as const;

describe("plan 387: the IMAP form as data", () => {
  it("an iCloud address fills Apple's servers, folded, and asks for an app-specific password", () => {
    const form = withEmail(EMPTY_IMAP_FORM, "ana@icloud.com");
    expect(form.servers).toEqual({ imap: { host: "imap.mail.me.com", port: 993 }, smtp: { host: "smtp.mail.me.com", port: 587 } });
    expect(serversShown(form)).toBe(false);
    expect(adviceFor(serversFor(form.email), BOTH)).toEqual({ kind: "appPassword", provider: "Apple", url: "https://support.apple.com/102654" });
  });

  it("a domain not on the list shows its guessed servers to check", () => {
    const form = withEmail(EMPTY_IMAP_FORM, "luis@example.org");
    expect(serversShown(form)).toBe(true);
    expect(form.servers.imap.host).toBe("imap.example.org");
    expect(adviceFor(serversFor(form.email), BOTH)).toBeNull();
  });

  it("once a server is edited, the address no longer refills them", () => {
    let form = withEmail(EMPTY_IMAP_FORM, "luis@example.org");
    form = withServer(form, "imapHost", "mail.example.org");
    form = withServer(form, "imapPort", "143x");
    form = withEmail(form, "luis@example.org.mx");
    expect(form.servers.imap).toEqual({ host: "mail.example.org", port: 143 });
    expect(serversShown(form)).toBe(true);
  });

  it("Codex code review 1: a port edited for one domain keeps the port, and a new domain brings its own hosts", async () => {
    let form = withEmail(EMPTY_IMAP_FORM, "ana@example.org");
    form = withServer(form, "smtpPort", "2525");
    form = withEmail(form, "ana@icloud.com");
    expect(form.servers).toEqual({ imap: { host: "imap.mail.me.com", port: 993 }, smtp: { host: "smtp.mail.me.com", port: 2525 } });
    expect(addRequest({ ...form, password: "x" }).smtp).toMatchObject({ host: "smtp.mail.me.com", port: 2525 });
  });

  it("plan 498: hosts typed for one address never follow to a known provider's, whose password they'd be handed; its own user name keeps them", () => {
    let form = withServer(withServer(withEmail(EMPTY_IMAP_FORM, "ana@acme.example"), "imapHost", "mail.acme.example"), "smtpHost", "out.acme.example");
    form = withEmail(form, "ana@icloud.com");
    expect([form.servers.imap.host, form.servers.smtp.host]).toEqual(["imap.mail.me.com", "smtp.mail.me.com"]);
    expect(serversShown(form)).toBe(false);
    // typed for this provider: correcting the name before the @ keeps it
    form = withEmail(withServer(form, "imapHost", "p01-imap.mail.me.com"), "anna@icloud.com");
    expect(form.servers.imap.host).toBe("p01-imap.mail.me.com");
  });

  it("plan 498, Codex's second review: nor to Outlook's; and the user name and password given with them don't go to the new provider", () => {
    const work = withServer(withServer({ ...withEmail(EMPTY_IMAP_FORM, "ana@acme.example"), password: "work" }, "imapHost", "mail.acme.example"), "user", "acme-ana");
    const outlook = withEmail(work, "ana@outlook.com");
    expect([outlook.servers.imap.host, outlook.user, outlook.password]).toEqual(["imap.outlook.com", "", ""]);
    const icloud = withEmail(work, "ana@icloud.com");
    expect([icloud.servers.imap.host, icloud.user, icloud.password, serversShown(icloud)]).toEqual(["imap.mail.me.com", "", "", false]);
    // nothing typed by hand: an address corrected keeps its password
    expect(withEmail({ ...withEmail(EMPTY_IMAP_FORM, "ana@icloud.co"), password: "abcd" }, "ana@icloud.com").password).toBe("abcd");
  });

  it("plan 498, Codex's second review: the address cleared and typed again, letter by letter, keeps the servers typed for its domain", () => {
    let form = withServer({ ...withEmail(EMPTY_IMAP_FORM, "ana@icloud.com"), password: "abcd" }, "imapHost", "p01-imap.mail.me.com");
    const typed = "anna@icloud.com";
    for (let n = 0; n <= typed.length; n++) form = withEmail(form, typed.slice(0, n));
    expect([form.servers.imap.host, form.password, serversShown(form)]).toEqual(["p01-imap.mail.me.com", "abcd", true]);
  });

  it("Gmail and Outlook.com are pointed to their sign-ins; Proton to its Bridge", () => {
    expect(adviceFor(serversFor("a@gmail.com"), BOTH)).toEqual({ kind: "signIn", method: "google", domain: "gmail.com" });
    expect(adviceFor(serversFor("a@outlook.com"), BOTH)).toEqual({ kind: "signIn", method: "microsoft", domain: "outlook.com" });
    expect(adviceFor(serversFor("a@proton.me"), BOTH)).toEqual({ kind: "bridge" });
  });

  it("Astra's review 2 and 4: a sign-in the build can't do, or signing in again, never offers it; Gmail falls to its app password", () => {
    expect(adviceFor(serversFor("a@gmail.com"), ["microsoft"])).toMatchObject({ kind: "appPassword", provider: "Google" });
    expect(adviceFor(serversFor("a@gmail.com"), [])).toMatchObject({ kind: "appPassword" });
    expect(adviceFor(serversFor("a@outlook.com"), ["google"])?.kind).not.toBe("signIn");
  });

  it("the request: TLS from the first byte on 993 and 465, STARTTLS elsewhere; the address signs in unless a user name is given", () => {
    const form = { ...withEmail(EMPTY_IMAP_FORM, " Ana@iCloud.com "), password: "abcd-efgh", name: " Ana " };
    expect(addRequest(form)).toEqual({
      email: "Ana@iCloud.com", displayName: "Ana", password: "abcd-efgh",
      imap: { host: "imap.mail.me.com", port: 993, secure: true, user: "Ana@iCloud.com" },
      smtp: { host: "smtp.mail.me.com", port: 587, secure: false, user: "Ana@iCloud.com" },
    });
    expect(addRequest(withServer(form, "user", "ana")).imap.user).toBe("ana");
  });
});
