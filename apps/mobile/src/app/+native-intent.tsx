import { isSignInRedirect } from "../host/sign-in-sheet";

/**
 * Plan 384 §5 (Neon 10): on Android a sign-in's redirect reaches the app as a link, which the sign-in reads
 * (expo-web-browser listens for it); the router leaves it, rather than opening a page that isn't there.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  try {
    return isSignInRedirect(path) ? null : path;
  } catch {
    return path;
  }
}
