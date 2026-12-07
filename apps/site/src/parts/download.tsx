import type { SiteCopy } from "../copy";
import { ORIGIN, pathIn } from "../site";
import { Apple, Check, Copy, Terminal } from "./icons";

/** where the header's Download takes you: the hero's buttons, so you choose your computer (plan 254) */
export const DOWNLOAD_ANCHOR = "download";

/** the Mac download's address (the Worker's /download/mac) and the Linux packages' page, in the page's language */
export const macHref = (copy: SiteCopy) => (copy.lang === "es" ? "/download/mac?lang=es" : "/download/mac");
export const linuxHref = (copy: SiteCopy) => pathIn(copy.lang === "es" ? "es" : "en", "linux");

/**
 * The Mac download (→ the Worker's /download/mac: the latest release's DMG; with none, /download/ in the visitor's
 * language). Unstyled structure; the design passes classes.
 */
export function DownloadMac({ copy, className = "", subClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string }) {
  return (
    <a href={macHref(copy)} className={className}>
      <Apple size="1.15em" />
      <span className="flex flex-col items-start leading-tight">
        <span>{copy.download.mac}</span>
        <span className={subClassName}>{copy.download.macSub}</span>
      </span>
    </a>
  );
}

/** The Linux packages: a page, since there are four (.deb and .rpm, x86-64 and arm64) and you choose yours there. */
export function DownloadLinux({ copy, className = "", subClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string }) {
  return (
    <a href={linuxHref(copy)} className={className}>
      <Terminal size="1.15em" />
      <span className="flex flex-col items-start leading-tight">
        <span>{copy.download.linux}</span>
        <span className={subClassName}>{copy.download.linuxSub}</span>
      </span>
    </a>
  );
}

/** Windows' waitlist: the page's own section (`#waitlist`), or the waitlist's page (the calm page has no section, plan 341) */
export function WaitlistLink({ copy, href = "#waitlist", className = "" }: { copy: SiteCopy; href?: string; className?: string }) {
  return (
    <a href={href} className={className}>
      {copy.download.other} · {copy.download.otherSub}
    </a>
  );
}

/**
 * On a phone, the downloads' first action (plan 341, the twelfth round): Terno is a desktop app, so the page says so and
 * offers its own link to copy for the computer, never a .dmg the phone can't open; the desktop buttons follow it, quiet.
 * The copy button is client.ts's `data-copy` (hidden until it runs); its check shows for a moment, the status says so.
 */
export function PhoneGet({ copy, className = "", leadClassName = "", buttonClassName = "" }: { copy: SiteCopy; className?: string; leadClassName?: string; buttonClassName?: string }) {
  const p = copy.calm.phone;
  return (
    <div className={`site-phone-get ${className}`} data-testid="phone-get">
      <p className={leadClassName}>{p.lead}</p>
      <span className="site-phone-copy">
        <button type="button" data-copy={`${ORIGIN}${copy.lang === "es" ? "/es/" : "/"}`} data-copied-label={p.copied} className={`site-copy-link ${buttonClassName}`}>
          <Copy size="1.15em" className="site-copy-icon" />
          <Check size="1.15em" className="site-copy-done" />
          {p.copy}
        </button>
        <span data-copy-status role="status" className="sr-only" />
      </span>
    </div>
  );
}
