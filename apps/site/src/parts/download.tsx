import type { SiteCopy } from "../copy";
import { ORIGIN, pathIn } from "../site";
import type { ReactNode } from "react";
import { WINDOWS_STORE } from "../windows";
import { Apple, Check, ChevronDown, Copy, Download, Terminal, Windows } from "./icons";

/** where the header's Download takes you: the hero's buttons, so you choose your computer (plan 254) */
export const DOWNLOAD_ANCHOR = "download";

/** a Worker download path in the page's language (its fallback page is the visitor's) */
const inLang = (copy: SiteCopy, path: string) => (copy.lang === "es" ? `${path}?lang=es` : path);
/** the Mac downloads' addresses (the Worker's /download/mac and, plan 359, /download/mac-intel) and the Linux packages' page */
export const macHref = (copy: SiteCopy) => inLang(copy, "/download/mac");
export const macIntelHref = (copy: SiteCopy) => inLang(copy, "/download/mac-intel");
export const linuxHref = (copy: SiteCopy) => pathIn(copy.lang === "es" ? "es" : "en", "linux");
/** plan 367: Windows' (the Worker's /download/windows: the Microsoft Store's web installer) */
export const windowsHref = (copy: SiteCopy) => inLang(copy, "/download/windows");

/**
 * Plan 359: a Mac download is a choice, Apple chip or Intel, under one button: a native disclosure (`details[data-menu]`,
 * so it works with no script; client.ts adds Esc and a click elsewhere), its summary the design's button with a chevron,
 * its panel the two downloads (→ the Worker's paths: the latest release's DMG for each, or /download/ in the visitor's
 * language) in Apple's words, and how to tell which Mac you have. `block`: the summary fills its place (a plan's card);
 * `get`: a plan's, which client.ts swaps for a link off a Mac (pricing.tsx `GetButton`).
 */
export function MacChooser({ copy, className = "", summaryClassName = "", block = false, get = false, testId = "mac-menu", children }: { copy: SiteCopy; className?: string; summaryClassName?: string; block?: boolean; get?: boolean; testId?: string; children: ReactNode }) {
  const d = copy.download;
  const option = (href: string, title: string, sub: string, id: string) => (
    <a href={href} className="site-mac-option" data-testid={id}>
      <span className="flex min-w-0 flex-col">
        <span className="site-mac-option-title">{title}</span>
        <span className="site-mac-option-sub">{sub}</span>
      </span>
      <Download size="1.15em" className="site-mac-option-icon" />
    </a>
  );
  return (
    <details data-menu data-get={get ? "mac" : undefined} className={`site-mac-menu ${block ? "site-mac-block" : ""} ${className}`} data-testid={testId}>
      <summary className={summaryClassName}>
        {children}
        <ChevronDown size="1em" className="site-mac-chevron" />
      </summary>
      <div className="site-mac-panel">
        {option(macHref(copy), d.apple, d.appleSub, "mac-apple")}
        {option(macIntelHref(copy), d.intel, d.intelSub, "mac-intel")}
        <p className="site-mac-hint">{d.which}</p>
      </div>
    </details>
  );
}

/** The Mac download: the choice above behind the design's button. Unstyled structure; the design passes classes. */
export function DownloadMac({ copy, className = "", subClassName = "", menuClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string; menuClassName?: string }) {
  return (
    <MacChooser copy={copy} className={menuClassName} summaryClassName={className}>
      <Apple size="1.15em" />
      <span className="flex flex-col items-start leading-tight">
        <span>{copy.download.mac}</span>
        <span className={subClassName}>{copy.download.macSub}</span>
      </span>
    </MacChooser>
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

/**
 * Plan 367: Windows, once it ships from the Microsoft Store (`WINDOWS_STORE`; nothing until then): one button, as
 * Linux's, since the Store's installer picks the PC's processor itself. The design passes the classes it gives Linux's.
 */
/**
 * Windows' and Linux's buttons, side by side: once Windows ships, one wrapper so the two wrap as a pair and neither is
 * left alone on a line (Letter's 640 px column); until then Linux's alone, as it was.
 */
export function OtherDownloads({ className, children }: { className: string; children: ReactNode }) {
  return WINDOWS_STORE ? <div className={className}>{children}</div> : <>{children}</>;
}

export function DownloadWindows({ copy, className = "", subClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string }) {
  if (!WINDOWS_STORE) return null;
  return (
    <a href={windowsHref(copy)} className={className} data-testid="download-windows">
      <Windows size="1.15em" />
      <span className="flex flex-col items-start leading-tight">
        <span>{copy.download.windows}</span>
        <span className={subClassName}>{copy.download.windowsSub}</span>
      </span>
    </a>
  );
}

/**
 * Windows' waitlist: the page's own section (`#waitlist`), or the waitlist's page (the calm page has no section, plan
 * 341). Plan 367: the designs show it only until Windows ships (`WINDOWS_STORE`), with what holds it.
 */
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
