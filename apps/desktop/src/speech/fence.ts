/** Plan 587: who may open the microphone, where a denied one is turned on, and what a model's download may reach. Apart from Electron, so it's tested in Node. */
import { originOf } from "../network-backstop";

export interface MediaRequest {
  permission: string;
  /** what's asked for ("audio", "video"); a check names one, a request all of them */
  media: readonly (string | undefined)[];
  mainFrame: boolean;
  url: string;
}

/**
 * The app's own page may use the microphone. Mail never may (its frames aren't the top one), and nobody the camera or the
 * screen. Every other permission is as it was (null).
 */
export function mediaAllowed(request: MediaRequest, appOrigins: readonly string[]): boolean | null {
  if (request.permission === "display-capture") return false;
  if (request.permission !== "media") return null;
  if (!request.mainFrame || !request.media.length || request.media.some((m) => m !== "audio")) return false;
  const origin = originOf(request.url);
  return origin !== null && appOrigins.includes(origin);
}

export function microphoneSettingsUrl(platform: NodeJS.Platform): string | null {
  if (platform === "darwin") return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
  return platform === "win32" ? "ms-settings:privacy-microphone" : null;
}

/** Hugging Face, and the storage of its own it sends a download on to */
export function modelRequestAllowed(request: { url: string; method: string }): boolean {
  try {
    const { protocol, hostname } = new URL(request.url);
    return request.method === "GET" && protocol === "https:" && (hostname === "huggingface.co" || hostname.endsWith(".huggingface.co") || hostname.endsWith(".hf.co"));
  } catch {
    return false;
  }
}
