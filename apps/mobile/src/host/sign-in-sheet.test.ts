import type { CodeAuthorization } from "@terno/mail/mobile";
import { describe, expect, it, vi } from "vitest";
import { isSignInRedirect, listenFor, redirectFor, signInSheet, SIGN_IN_CLOSED, type AuthBrowser, type SheetResult } from "./sign-in-sheet";

const GOOGLE_ID = "123-abc.apps.googleusercontent.com";
const ios = { os: "ios", bundleId: "dev.terno.mobile" };
/** a signature hash with each character Entra encodes */
const HASH = "ab+c/d1E=";
const android = { os: "android", bundleId: "dev.terno.mobile", androidPackage: "dev.terno.mobile", androidSignatureHash: HASH };

function authorization(provider: "google" | "microsoft" = "google"): CodeAuthorization {
  return {
    provider,
    authorize: provider === "google" ? "https://accounts.google.com/o/oauth2/v2/auth" : "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    params: { client_id: provider === "google" ? GOOGLE_ID : "ms-app", state: "s1", code_challenge: "c" },
    state: "s1",
    refused: (error) => ({ page: "backend.oauth.denied", error: new Error(`refused ${error}`) }),
    invalid: () => new Error("invalid"),
    flow: {} as CodeAuthorization["flow"],
  };
}

/**
 * A sheet answered by the test: `answer` resolves the open one. With `literalPrefix`, as expo-web-browser on Android, a
 * link that doesn't start with what the sheet waits for is never seen: the person is left to close the tab (a dismiss).
 */
function fakeBrowser({ literalPrefix = false } = {}) {
  let answer: (r: SheetResult) => void = () => {};
  const browser: AuthBrowser & { opened: { url: string; redirect: string }[]; dismissed: number } = {
    opened: [],
    dismissed: 0,
    open(url, redirect) {
      this.opened.push({ url, redirect });
      return new Promise((resolve) => {
        answer = (r) => resolve(literalPrefix && r.type === "success" && !r.url.startsWith(redirect) ? { type: "dismiss" } : r);
      });
    },
    dismiss() {
      this.dismissed++;
      answer({ type: "dismiss" });
    },
  };
  return { browser, answer: (r: SheetResult) => answer(r) };
}

const keyOf = (error: unknown) => (error as { i18n?: { key: string } }).i18n?.key;

describe("redirectFor", () => {
  it("Astra's review of plan 384 (2): the sheet waits for the whole redirect on iOS, msauth://<package>/ on Android", () => {
    expect(listenFor("msauth.dev.terno.mobile://auth", ios)).toBe("msauth.dev.terno.mobile://auth");
    expect(listenFor("msauth://dev.terno.mobile/ab%2Bc%2Fd1E%3D", android)).toBe("msauth://dev.terno.mobile/");
  });

  it("is Google's iOS client's reversed id, and Microsoft's msauth redirect", () => {
    expect(redirectFor(authorization("google"), ios)).toBe("com.googleusercontent.apps.123-abc:/oauth2redirect");
    expect(redirectFor(authorization("microsoft"), ios)).toBe("msauth.dev.terno.mobile://auth");
  });

  it("plan 384: is msauth://<package>/<hash, URL-encoded> on Android; Google and an unset hash are refused in words", () => {
    expect(redirectFor(authorization("microsoft"), android)).toBe("msauth://dev.terno.mobile/ab%2Bc%2Fd1E%3D");
    const refused = (f: () => unknown) => {
      try {
        f();
      } catch (error) {
        return keyOf(error);
      }
      return null;
    };
    expect(refused(() => redirectFor(authorization("google"), android))).toBe("mobile.signIn.androidNotYet");
    expect(refused(() => redirectFor(authorization("microsoft"), { ...android, androidSignatureHash: null }))).toBe("mobile.signIn.androidUnset");
  });

  it("refuses a Google client that isn't an iOS client", () => {
    const a = authorization("google");
    expect(() => redirectFor({ ...a, params: { client_id: "desktop-client" } }, ios)).toThrow(/iOS client/);
    expect(() => redirectFor({ ...a, params: { client_id: ".apps.googleusercontent.com" } }, ios)).toThrow(/iOS client/);
  });
});

describe("signInSheet", () => {
  it("opens the authorization with its redirect, and gives back the code the redirect carried", async () => {
    const { browser, answer } = fakeBrowser();
    const receiver = await signInSheet(browser, ios)(authorization());
    const opened = new URL(browser.opened[0]!.url);
    expect(opened.origin + opened.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(opened.searchParams.get("redirect_uri")).toBe("com.googleusercontent.apps.123-abc:/oauth2redirect");
    expect(opened.searchParams.get("code_challenge")).toBe("c");
    expect(browser.opened[0]!.redirect).toBe("com.googleusercontent.apps.123-abc:/oauth2redirect");
    answer({ type: "success", url: "com.googleusercontent.apps.123-abc:/oauth2redirect?state=s1&code=the-code" });
    await expect(receiver.code).resolves.toEqual({ code: "the-code", redirectUri: "com.googleusercontent.apps.123-abc:/oauth2redirect" });
    // answered: closing it dismisses nothing
    await receiver.close();
    expect(browser.dismissed).toBe(0);
  });

  it("treats another flow's state as invalid, and a refusal as the provider's error", async () => {
    const first = fakeBrowser();
    const a = await signInSheet(first.browser, ios)(authorization());
    first.answer({ type: "success", url: "com.googleusercontent.apps.123-abc:/oauth2redirect?state=other&code=c" });
    await expect(a.code).rejects.toThrow("invalid");

    const second = fakeBrowser();
    const b = await signInSheet(second.browser, ios)(authorization());
    second.answer({ type: "success", url: "com.googleusercontent.apps.123-abc:/oauth2redirect?state=s1&error=access_denied" });
    await expect(b.code).rejects.toThrow("refused access_denied");
  });

  it("treats a redirect other than the registered one as invalid, whatever it carries (Neon 3)", async () => {
    for (const url of ["com.googleusercontent.apps.123-abc:/elsewhere?state=s1&code=c", "com.googleusercontent.apps.123-abc:/oauth2redirect", "com.googleusercontent.apps.999:/oauth2redirect?state=s1&code=c"]) {
      const { browser, answer } = fakeBrowser();
      const receiver = await signInSheet(browser, ios)(authorization());
      answer({ type: "success", url });
      await expect(receiver.code).rejects.toThrow("invalid");
    }
  });

  it("ends quietly when the person closes the sheet", async () => {
    for (const type of ["cancel", "dismiss"] as const) {
      const { browser, answer } = fakeBrowser();
      const receiver = await signInSheet(browser, ios)(authorization());
      answer({ type });
      const error = await receiver.code.catch((e: unknown) => e);
      expect(keyOf(error)).toBe(SIGN_IN_CLOSED);
    }
  });

  it("allows one sheet at a time, and another once it's answered", async () => {
    const { browser, answer } = fakeBrowser();
    const open = signInSheet(browser, ios);
    const first = await open(authorization());
    const refused = await open(authorization("microsoft")).catch((e: unknown) => e);
    expect(keyOf(refused)).toBe("mobile.signIn.busy");
    answer({ type: "cancel" });
    await first.code.catch(() => {});
    await expect(open(authorization("microsoft"))).resolves.toBeDefined();
  });

  it("dismisses a sheet still up when the flow ends (its deadline, a cancel)", async () => {
    const { browser } = fakeBrowser();
    const receiver = await signInSheet(browser, ios)(authorization());
    await receiver.close();
    expect(browser.dismissed).toBe(1);
    expect(keyOf(await receiver.code.catch((e: unknown) => e))).toBe(SIGN_IN_CLOSED);
  });

  it("isn't on Android yet for Google", async () => {
    const { browser } = fakeBrowser();
    const open = vi.spyOn(browser, "open");
    const error = await signInSheet(browser, android)(authorization()).catch((e: unknown) => e);
    expect(keyOf(error)).toBe("mobile.signIn.androidNotYet");
    expect(open).not.toHaveBeenCalled();
  });

  it("plan 384: signs in to Outlook on Android, its redirect compared decoded (Entra encodes the hash its own way)", async () => {
    // Astra's review (2): Expo's Android sheet matches its prefix literally, so it waits on msauth://<package>/ only
    const { browser, answer } = fakeBrowser({ literalPrefix: true });
    const receiver = await signInSheet(browser, android)(authorization("microsoft"));
    expect(browser.opened[0]!.redirect).toBe("msauth://dev.terno.mobile/");
    expect(new URL(browser.opened[0]!.url).searchParams.get("redirect_uri")).toBe("msauth://dev.terno.mobile/ab%2Bc%2Fd1E%3D");
    answer({ type: "success", url: "msauth://dev.terno.mobile/ab%2Bc%2fd1E=?code=k&state=s1" });
    await expect(receiver.code).resolves.toEqual({ code: "k", redirectUri: "msauth://dev.terno.mobile/ab%2Bc%2Fd1E%3D" });
    const other = fakeBrowser({ literalPrefix: true });
    const wrong = await signInSheet(other.browser, android)(authorization("microsoft"));
    other.answer({ type: "success", url: "msauth://dev.terno.mobile/another?code=k&state=s1" });
    await expect(wrong.code).rejects.toThrow("invalid");
    const stale = fakeBrowser({ literalPrefix: true });
    const late = await signInSheet(stale.browser, android)(authorization("microsoft"));
    stale.answer({ type: "success", url: "msauth://dev.terno.mobile/ab%2Bc%2fd1E=?code=k&state=other" });
    await expect(late.code).rejects.toThrow("invalid");
  });

  it("plan 384: a sign-in's redirect is the sheet's, never a page (the router leaves it)", () => {
    expect(isSignInRedirect("msauth://dev.terno.mobile/ab%2Bc?code=1")).toBe(true);
    expect(isSignInRedirect("msauth.dev.terno.mobile://auth?code=1")).toBe(true);
    expect(isSignInRedirect("com.googleusercontent.apps.123-abc:/oauth2redirect?code=1")).toBe(true);
    expect(isSignInRedirect("terno://dev/vectors")).toBe(false);
    expect(isSignInRedirect("/mail")).toBe(false);
  });
});
