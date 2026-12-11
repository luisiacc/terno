import { L } from "@terno/i18n";
import { readRedirect, signInEnded, type CodeAuthorization, type OpenCodeReceiver } from "@terno/mail/mobile";

/**
 * Plan 379 §4: the phone's sign-in, iOS's own sheet (ASWebAuthenticationSession) on the client's registered redirect.
 * The sheet hands back the URL it was sent to, judged as every receiver judges one (`readRedirect`); closing it ends the
 * sign-in quietly (`SIGN_IN_CLOSED`). One sheet at a time, as the system allows.
 */

/** What the sheet answered: the redirect it was sent to, or that it closed without one */
export type SheetResult = { type: "success"; url: string } | { type: "cancel" | "dismiss" | "locked" | "opened" };

/** The system's sheet (`expo-web-browser` in the app; a fake in tests) */
export interface AuthBrowser {
  open(url: string, redirect: string): Promise<SheetResult>;
  dismiss(): void;
}

/** The catalog key of a sign-in the person closed: the screens say nothing for it */
export const SIGN_IN_CLOSED = "mobile.signIn.closed";

// the person's own choice: expected, never reported as a bug (plan 379, Neon 2)
const closed = () => signInEnded(L("mobile.signIn.closed"));

/**
 * The redirect the client registered: Google's iOS client its reversed id (`<n>.apps.googleusercontent.com` →
 * `com.googleusercontent.apps.<n>:/oauth2redirect`), Microsoft's the app's `msauth.<bundle>://auth`.
 */
export function redirectFor(a: Pick<CodeAuthorization, "provider" | "params">, bundleId: string): string {
  if (a.provider === "microsoft") return `msauth.${bundleId}://auth`;
  const id = a.params.client_id ?? "";
  const suffix = ".apps.googleusercontent.com";
  if (!id.endsWith(suffix) || id.length === suffix.length) throw new Error("This build's Google client isn't an iOS client");
  return `com.googleusercontent.apps.${id.slice(0, -suffix.length)}:/oauth2redirect`;
}

export function signInSheet(browser: AuthBrowser, host: { os: string; bundleId: string }): OpenCodeReceiver {
  let up = false;
  return async (a) => {
    if (host.os !== "ios") throw signInEnded(L("mobile.signIn.androidNotYet"));
    // the screens start one sign-in at a time; a second while a sheet is up is refused rather than replacing it
    if (up) throw signInEnded(L("mobile.signIn.busy"));
    const redirectUri = redirectFor(a, host.bundleId);
    const url = new URL(a.authorize);
    for (const [k, v] of Object.entries(a.params)) url.searchParams.set(k, v);
    url.searchParams.set("redirect_uri", redirectUri);
    up = true;
    let answered = false;
    const code = browser.open(url.toString(), redirectUri).then(
      (result) => {
        answered = true;
        if (result.type !== "success") throw closed();
        // the system matches only the scheme: the rest of the registered redirect is checked here (Neon on plan 379, 3)
        const query = result.url.indexOf("?");
        if (query < 0 || result.url.slice(0, query) !== redirectUri) throw a.invalid();
        let back: URL;
        try {
          back = new URL(result.url);
        } catch {
          throw a.invalid();
        }
        const answer = readRedirect(back, a);
        // the sheet has nothing else to wait for: a redirect that isn't this flow's is an invalid answer
        if (answer === null) throw a.invalid();
        if ("error" in answer) throw answer.error;
        return { code: answer.code, redirectUri };
      },
      (error: unknown) => {
        answered = true;
        throw error;
      },
    ).finally(() => {
      up = false;
    });
    // the flow may end first (its deadline, a cancel): its code is then nobody's
    code.catch(() => {});
    return {
      code,
      async close() {
        if (!answered) browser.dismiss();
      },
    };
  };
}
