import { mailtoDraft } from "@terno/core";
import { isMailtoUrl, isProLink, parseMailLink, type OpenTarget } from "@terno/core/mail-link";

/** what a link opens: a message (plan 201), a new message (plan 313) or My Account after paying for Pro (plan 343) */
export type LinkTarget = Extract<OpenTarget, { kind: "link" | "mailto" | "pro" }>;

/**
 * A URL the OS handed over, read once here, before anything comes forward: a message, or a new message with what a
 * mailto says (its draft null when Terno can't make one from it: the window still comes, and says so). Anything else: null.
 */
export function linkTarget(url: unknown): LinkTarget | null {
  if (isMailtoUrl(url)) return { kind: "mailto", draft: mailtoDraft(url) };
  if (isProLink(url)) return { kind: "pro" };
  const id = parseMailLink(url);
  return id ? { kind: "link", id } : null;
}

/**
 * Plan 201: links to emails (terno://message/…) reach main three ways: macOS's `open-url`, a cold start's arguments
 * (Linux, a dev or test run) and a second launch's (`second-instance`); plan 313: so do mailto links, once Terno is the
 * default email app. Each is parsed here (anything else is ignored) and held until the app can show it: one at a time,
 * the newest wins, whichever kind.
 */
export class LinkReceiver {
  private held: LinkTarget | null = null;
  private live = false;

  constructor(private readonly open: (target: LinkTarget) => void) {}

  /** a URL the OS handed over */
  url(url: unknown): void {
    const target = linkTarget(url);
    if (target) this.take(target);
  }

  /** a launch's arguments: the first that is a link (true: there was one) */
  argv(argv: readonly unknown[]): boolean {
    for (const arg of argv) {
      const target = linkTarget(arg);
      if (target) {
        this.take(target);
        return true;
      }
    }
    return false;
  }

  /** a link is waiting for the first window (plan 226: a move's relaunch would drop it) */
  get holding(): boolean {
    return this.held !== null;
  }

  /** a window exists: what came before goes now, and every later link at once */
  ready(): void {
    this.live = true;
    const target = this.held;
    this.held = null;
    if (target) this.open(target);
  }

  private take(target: LinkTarget): void {
    if (this.live) this.open(target);
    else this.held = target;
  }
}

interface LinkSource {
  on(event: "open-url", listener: (event: { preventDefault(): void }, url: string) => void): unknown;
}

/** Listens before the app is ready, so a link that launches Terno isn't lost (macOS sends it during launch). */
export function receiveLinks(app: LinkSource, argv: readonly string[], receiver: LinkReceiver): void {
  app.on("open-url", (event, url) => {
    event.preventDefault();
    receiver.url(url);
  });
  receiver.argv(argv);
}
