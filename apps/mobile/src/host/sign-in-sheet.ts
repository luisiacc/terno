import { L } from "@terno/i18n";
import { readRedirect, signInEnded, type CodeAuthorization, type OpenCodeReceiver } from "@terno/mail/mobile";

/**
 * Plan 379 §4: the phone's sign-in, iOS's own sheet (ASWebAuthenticationSession) on the client's registered redirect;
 * on Android a Custom Tab (plan 384 §5), Outlook's only for now.
 * The sheet hands back the URL it was sent to, judged as every receiver judges one (`readRedirect`); closing it ends the
 * sign-in quietly (`SIGN_IN_CLOSED`). One sheet at a time, as the system allows.
 */

/** What the sheet answered: the redirect it was sent to, or that it closed without one */
export type SheetResult = { type: "success"; url: string } | { type: "cancel" | "dismiss" | "locked" | "opened" };

/** The system's sheet (`expo-web-browser` in the app; a fake in tests) */
export interface AuthBrowser {
  /** `returnTo`: what the sheet waits for (`listenFor`); on Android a link that doesn't start with it is never seen */
  open(url: string, returnTo: string): Promise<SheetResult>;
  dismiss(): void;
}

/** The catalog key of a sign-in the person closed: the screens say nothing for it */
export const SIGN_IN_CLOSED = "mobile.signIn.closed";

// the person's own choice: expected, never reported as a bug (plan 379, Neon 2)
const closed = () => signInEnded(L("mobile.signIn.closed"));

/** Where the sheet runs: the system, and the app's ids there (Android's from app.json: plan 384 §5) */
export interface SheetHost {
  os: string;
  bundleId: string;
  androidPackage?: string;
  /** the signing certificate's SHA-1 in base64, as Entra's Android redirect takes it; unset until the owner registers it */
  androidSignatureHash?: string | null;
}

/**
 * The redirect the client registered: Google's iOS client its reversed id (`<n>.apps.googleusercontent.com` →
 * `com.googleusercontent.apps.<n>:/oauth2redirect`), Microsoft's the app's `msauth.<bundle>://auth` on iOS and
 * `msauth://<package>/<signature hash, URL-encoded>` on Android (plan 384 §5). Gmail on Android comes with the next plan.
 */
export function redirectFor(a: Pick<CodeAuthorization, "provider" | "params">, host: SheetHost): string {
  if (host.os === "android") {
    if (a.provider !== "microsoft") throw signInEnded(L("mobile.signIn.androidNotYet"));
    if (!host.androidPackage || !host.androidSignatureHash) throw signInEnded(L("mobile.signIn.androidUnset"));
    return `msauth://${host.androidPackage}/${encodeURIComponent(host.androidSignatureHash)}`;
  }
  if (a.provider === "microsoft") return `msauth.${host.bundleId}://auth`;
  const id = a.params.client_id ?? "";
  const suffix = ".apps.googleusercontent.com";
  if (!id.endsWith(suffix) || id.length === suffix.length) throw new Error("This build's Google client isn't an iOS client");
  return `com.googleusercontent.apps.${id.slice(0, -suffix.length)}:/oauth2redirect`;
}

/**
 * What the sheet waits for. iOS's session matches the redirect's scheme itself. On Android, expo-web-browser waits for a
 * link that starts with this string, literally, and Entra's callback spells the hash's escapes its own way (`%2f`, a
 * bare `=`), so it listens on the redirect's stable `msauth://<package>/`; the whole redirect, decoded, and the state
 * are checked once it's back (Astra's review of plan 384, 2).
 */
export function listenFor(redirectUri: string, host: SheetHost): string {
  return host.os === "android" ? `msauth://${host.androidPackage}/` : redirectUri;
}

/** A redirect's scheme, host and path, decoded: Entra may encode the hash's `+`, `/` and `=` differently than we did */
const redirectParts = (url: string): string | null => {
  const query = url.indexOf("?");
  try {
    return decodeURIComponent(query < 0 ? url : url.slice(0, query));
  } catch {
    return null;
  }
};

/**
 * A sign-in's redirect coming back to the app as a link (Android hands Custom Tabs' redirect to the app as an intent):
 * the sheet's to read, never a page to open (`+native-intent.tsx`).
 */
export const isSignInRedirect = (url: string): boolean => /^msauth(\.[\w.-]+)?:\/\//i.test(url) || /^com\.googleusercontent\.apps\.[\w-]+:\/oauth2redirect/i.test(url);

export function signInSheet(browser: AuthBrowser, host: SheetHost): OpenCodeReceiver {
  let up = false;
  return async (a) => {
    // the screens start one sign-in at a time; a second while a sheet is up is refused rather than replacing it
    if (up) throw signInEnded(L("mobile.signIn.busy"));
    const redirectUri = redirectFor(a, host);
    const url = new URL(a.authorize);
    for (const [k, v] of Object.entries(a.params)) url.searchParams.set(k, v);
    url.searchParams.set("redirect_uri", redirectUri);
    up = true;
    let answered = false;
    const code = browser.open(url.toString(), listenFor(redirectUri, host)).then(
      (result) => {
        answered = true;
        if (result.type !== "success") throw closed();
        // the system matches only the scheme: the rest of the registered redirect is checked here (Neon on plan 379, 3)
        if (!result.url.includes("?") || redirectParts(result.url) !== redirectParts(redirectUri)) throw a.invalid();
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
