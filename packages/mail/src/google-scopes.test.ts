import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { connectGmail } from "./gmail";
import { GMAIL_SCOPES, GOOGLE_CALENDAR_SCOPES } from "./gmail-api";

/**
 * Plan 258: Terno asks Google for exactly these, in every build. Google's verification rejected the contacts scopes,
 * so a new permission is a decision (and a new verification), never a side effect of a feature.
 */
const EXPECTED = ["openid", "email", "profile", "https://www.googleapis.com/auth/gmail.modify"];
/** Plan 475: what connecting a calendar adds, asked only then, never by a mail sign-in. */
const AVAILABILITY = "https://www.googleapis.com/auth/calendar.events.freebusy";
const CALENDAR = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\.|\.spec\./.test(name)) out.push(path);
  }
  return out;
}

describe("the Google scopes Terno asks for (plan 258)", () => {
  it("are exactly openid, email, profile and gmail.modify", () => {
    expect(GMAIL_SCOPES).toEqual(EXPECTED);
  });

  async function consentAsks(calendar?: boolean): Promise<string | null> {
    let asked: string | null = null;
    const result = connectGmail({
      clientId: "synthetic-client",
      clientSecret: null,
      fetch: () => Promise.reject(new Error("no network in this test")),
      timeoutMs: 2000,
      calendar,
      openExternal: async (url) => {
        asked = new URL(url).searchParams.get("scope");
        throw new Error("stop at the consent screen");
      },
    });
    await expect(result).rejects.toThrow();
    return asked;
  }

  it("are what the desktop consent asks for", async () => {
    expect(await consentAsks()).toBe(EXPECTED.join(" "));
  });

  it("connecting a calendar requests events, the calendar list and shared availability", async () => {
    expect(GOOGLE_CALENDAR_SCOPES).toEqual(CALENDAR);
    expect(await consentAsks(true)).toBe([...EXPECTED, ...CALENDAR, AVAILABILITY].join(" "));
  });

  it("no shipped source names another Google API permission", () => {
    const found = new Map<string, string[]>();
    for (const top of ["apps", "packages"]) {
      for (const pkg of readdirSync(join(ROOT, top))) {
        const src = join(ROOT, top, pkg, "src");
        if (!statSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
        for (const file of sources(src)) {
          for (const [scope] of readFileSync(file, "utf8").matchAll(/https:\/\/www\.googleapis\.com\/auth\/[\w.-]+/g)) {
            found.set(scope, [...(found.get(scope) ?? []), relative(ROOT, file)]);
          }
        }
      }
    }
    // each other one, with the files naming it
    const allowed = new Set([EXPECTED[3]!, ...CALENDAR, AVAILABILITY]);
    expect([...found].filter(([scope]) => !allowed.has(scope))).toEqual([]);
    expect(found.has(EXPECTED[3]!)).toBe(true);
    // the calendar's are named once, beside mail's, so no feature asks for them on its own
    for (const scope of [...CALENDAR, AVAILABILITY]) expect(found.get(scope)).toEqual(["packages/mail/src/gmail-api.ts"]);
  });
});
