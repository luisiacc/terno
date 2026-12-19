import { EMPTY_IMAP_FORM, withEmail, withServer } from "@terno/mail/imap-form";
import { describe, expect, it } from "vitest";
import { missing } from "./imap-form";

describe("plan 387: the phone's IMAP form", () => {
  it("says what's missing, in order: the address, the password, the servers", () => {
    expect(missing(EMPTY_IMAP_FORM)).toBe("mobile.imap.needEmail");
    let form = withEmail(EMPTY_IMAP_FORM, "luis@example.org");
    expect(missing(form)).toBe("mobile.imap.needPassword");
    form = { ...form, password: "secret" };
    expect(missing(form)).toBeNull();
    expect(missing(withServer(form, "smtpHost", " "))).toBe("mobile.imap.needServers");
    expect(missing(withServer(form, "smtpPort", "0"))).toBe("mobile.imap.needServers");
  });
});
