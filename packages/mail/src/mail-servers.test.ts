import { describe, expect, it } from "vitest";
import { domainOf, imapImplicitTls, microsoftDomain, serversFor, smtpImplicitTls } from "./mail-servers";

describe("plan 387: an address's servers, from the list alone", () => {
  it("iCloud's three domains share Apple's servers and its app-specific password", () => {
    for (const email of ["ana@icloud.com", "ana@me.com", "Ana@Mac.com "]) {
      expect(serversFor(email)).toMatchObject({
        known: true, signIn: null, bridge: false,
        servers: { imap: { host: "imap.mail.me.com", port: 993 }, smtp: { host: "smtp.mail.me.com", port: 587 } },
        appPassword: { provider: "Apple" },
      });
    }
  });

  it("Yahoo's, AOL's and Fastmail's say where their app passwords are made", () => {
    for (const [email, provider, imap] of [["a@yahoo.com", "Yahoo", "imap.mail.yahoo.com"], ["a@ymail.com", "Yahoo", "imap.mail.yahoo.com"], ["a@rocketmail.com", "Yahoo", "imap.mail.yahoo.com"], ["a@aol.com", "AOL", "imap.aol.com"], ["a@fastmail.fm", "Fastmail", "imap.fastmail.com"]] as const) {
      const guess = serversFor(email)!;
      expect(guess.appPassword?.provider, email).toBe(provider);
      expect(guess.appPassword?.url, email).toMatch(/^https:\/\//);
      expect(guess.servers.imap.host, email).toBe(imap);
    }
  });

  it("Gmail and Outlook.com point to their own sign-ins; Proton's servers are its Bridge", () => {
    expect(serversFor("a@gmail.com")).toMatchObject({ signIn: "google", known: true });
    expect(serversFor("a@hotmail.co.uk")).toMatchObject({ signIn: "microsoft" });
    expect(serversFor("a@proton.me")).toMatchObject({ bridge: true, servers: { imap: { host: "127.0.0.1", port: 1143 }, smtp: { port: 1025 } } });
  });

  it("an unknown domain gets imap. and smtp. guesses, marked as guesses; no domain, no guess", () => {
    expect(serversFor("luis@example.org")).toEqual({
      domain: "example.org", known: false, appPassword: null, signIn: null, bridge: false,
      servers: { imap: { host: "imap.example.org", port: 993 }, smtp: { host: "smtp.example.org", port: 465 } },
    });
    for (const email of ["", "luis", "luis@", "luis@ "]) expect(serversFor(email)).toBeNull();
    expect(domainOf("a@b@Example.ORG")).toBe("example.org");
  });

  it("Microsoft's domains are listed, never matched by pattern", () => {
    for (const a of ["a@outlook.com", "a@Hotmail.com", "a@live.com", "a@msn.com", "a@outlook.es", "a@hotmail.co.uk", "a@live.com.mx", " a@live.fr "]) expect(microsoftDomain(a)).not.toBeNull();
    for (const a of ["a@contoso.com", "a@outlook.contoso.com", "a@myhotmail.com", "a@live.example.org", "a@live.fm", "a@hotmail.xy", "a@gmail.com", "a@", "outlook.com"]) expect(microsoftDomain(a)).toBeNull();
  });

  it("TLS from the first byte on 993 and 465 only", () => {
    expect([imapImplicitTls(993), imapImplicitTls(143), smtpImplicitTls(465), smtpImplicitTls(587)]).toEqual([true, false, true, false]);
  });
});
