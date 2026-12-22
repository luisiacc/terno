import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { connectMicrosoft } from "./microsoft";
import { MICROSOFT_CALENDAR_SCOPES, MICROSOFT_SCOPES, microsoftCalendarGranted } from "./microsoft-scopes";
import { SyntheticMicrosoft } from "./test/microsoft.fixture";

/** Plan 259: Terno asks Microsoft for exactly these on every mail sign-in. A new permission is a decision, never a side effect. */
const EXPECTED = ["openid", "email", "profile", "offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send"];
/** Plan 475: what connecting a calendar adds, asked only then. */
const CALENDAR = ["Calendars.ReadWrite"];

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

const servers: SyntheticMicrosoft[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.stop(); });

/** `grantedScope`: what Microsoft names as granted (null: it names nothing) */
async function signIn(calendar?: boolean, grantedScope?: string | null) {
  const ms = await new SyntheticMicrosoft().start();
  servers.push(ms);
  if (grantedScope !== undefined) ms.grantedScope = grantedScope ?? undefined;
  const result = await connectMicrosoft({ clientId: ms.clientId, openExternal: ms.browser(), fetch, endpoints: ms.endpoints(), timeoutMs: 10_000, ...(calendar !== undefined && { calendar }) });
  return { result, authorize: ms.authorizations[0]!.get("scope"), exchange: ms.tokenRequests[0]!.get("scope") };
}

describe("the Microsoft scopes Terno asks for (plans 259, 475)", () => {
  it("mail's are exactly these, and a mail sign-in asks for them alone", async () => {
    expect(MICROSOFT_SCOPES).toEqual(EXPECTED);
    const { authorize, exchange } = await signIn();
    expect(authorize).toBe(EXPECTED.join(" "));
    expect(exchange).toBe(EXPECTED.join(" "));
    expect((await signIn(false)).authorize).toBe(EXPECTED.join(" "));
  });

  it("connecting a calendar adds exactly Calendars.ReadWrite, to the consent and the code exchange; what Microsoft granted decides", async () => {
    expect(MICROSOFT_CALENDAR_SCOPES).toEqual(CALENDAR);
    const granted = await signIn(true, "openid profile email https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Calendars.ReadWrite");
    expect(granted.authorize).toBe([...EXPECTED, ...CALENDAR].join(" "));
    expect(granted.exchange).toBe([...EXPECTED, ...CALENDAR].join(" "));
    expect(microsoftCalendarGranted(granted.result.grantedScopes)).toBe(true);
    // the person consented to mail alone: mail signs in, the calendar isn't granted
    const mailOnly = await signIn(true, "openid profile email https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send");
    expect(microsoftCalendarGranted(mailOnly.result.grantedScopes)).toBe(false);
    // a grant Microsoft doesn't name is the request's (as for mail)
    expect((await signIn(true, null)).result.grantedScopes).toEqual([...EXPECTED, ...CALENDAR]);
    expect(microsoftCalendarGranted(["calendars.readwrite"])).toBe(true);
    expect(microsoftCalendarGranted(["Calendars.Read"])).toBe(false);
  });

  it("no shipped source names a Microsoft calendar permission but the one place", () => {
    const found = new Map<string, string[]>();
    for (const top of ["apps", "packages"]) {
      for (const pkg of readdirSync(join(ROOT, top))) {
        const src = join(ROOT, top, pkg, "src");
        if (!statSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
        for (const file of sources(src)) {
          for (const [scope] of readFileSync(file, "utf8").matchAll(/["'`](?:https:\/\/graph\.microsoft\.com\/)?Calendars\.[\w.]+["'`]/g)) {
            found.set(scope, [...(found.get(scope) ?? []), relative(ROOT, file)]);
          }
        }
      }
    }
    // (the privacy policy names it for people to read)
    expect(new Map(found)).toEqual(new Map([['"Calendars.ReadWrite"', ["packages/mail/src/microsoft-scopes.ts"]], ["`Calendars.ReadWrite`", ["apps/site/src/copy/en.ts", "apps/site/src/copy/es.ts"]]]));
  });
});
