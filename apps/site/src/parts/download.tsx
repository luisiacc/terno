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

/** the computers Terno is for: `data-os` on a main button or a menu entry, which client.ts shows or hides for the visitor's */
type Os = "mac" | "windows" | "linux";

/** one entry in a downloads menu (the Mac's choice, the other systems'): a title, a line under it, the download icon */
function MenuOption({ href, title, sub, testId, os, other, hidden }: { href: string; title: string; sub: string; testId: string; os?: Os; other?: boolean; hidden?: boolean }) {
  return (
    <a href={href} className="site-mac-option" data-testid={testId} data-os={os} data-other={other ? "" : undefined} hidden={hidden}>
      <span className="flex min-w-0 flex-col">
        <span className="site-mac-option-title">{title}</span>
        <span className="site-mac-option-sub">{sub}</span>
      </span>
      <Download size="1.15em" className="site-mac-option-icon" />
    </a>
  );
}

/**
 * Plan 359: a Mac download is a choice, Apple chip or Intel, under one button: a native disclosure (`details[data-menu]`,
 * so it works with no script; client.ts adds Esc and a click elsewhere), its summary the design's button with a chevron,
 * its panel the two downloads (→ the Worker's paths: the latest release's DMG for each, or /download/ in the visitor's
 * language) in Apple's words, and how to tell which Mac you have. `block`: the summary fills its place (a plan's card);
 * `get`: a plan's, which client.ts swaps for a link off a Mac (pricing.tsx `GetButton`).
 */
export function MacChooser({ copy, className = "", summaryClassName = "", block = false, get = false, testId = "mac-menu", os, hidden, children }: { copy: SiteCopy; className?: string; summaryClassName?: string; block?: boolean; get?: boolean; testId?: string; os?: Os; hidden?: boolean; children: ReactNode }) {
  const d = copy.download;
  const option = (href: string, title: string, sub: string, id: string) => <MenuOption href={href} title={title} sub={sub} testId={id} />;
  return (
    <details data-menu data-get={get ? "mac" : undefined} data-os={os} hidden={hidden} className={`site-mac-menu ${block ? "site-mac-block" : ""} ${className}`} data-testid={testId}>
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
function DownloadMac({ copy, className = "", subClassName = "", menuClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string; menuClassName?: string }) {
  return (
    <MacChooser copy={copy} className={menuClassName} summaryClassName={className} os="mac">
      <Apple size="1.15em" />
      <span className="flex flex-col items-start leading-tight">
        <span>{copy.download.mac}</span>
        <span className={subClassName}>{copy.download.macSub}</span>
      </span>
    </MacChooser>
  );
}

/** The Linux packages: a page, since there are four (.deb and .rpm, x86-64 and arm64) and you choose yours there. */
function DownloadLinux({ copy, className = "", subClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string }) {
  return (
    <a href={linuxHref(copy)} className={className} data-os="linux" data-testid="download-linux" hidden>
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
 * Linux's, since the Store's installer picks the PC's processor itself.
 */
function DownloadWindows({ copy, className = "", subClassName = "" }: { copy: SiteCopy; className?: string; subClassName?: string }) {
  if (!WINDOWS_STORE) return null;
  return (
    <a href={windowsHref(copy)} className={className} data-os="windows" data-testid="download-windows" hidden>
      <Windows size="1.15em" />
      <span className="flex flex-col items-start leading-tight">
        <span>{copy.download.windows}</span>
        <span className={subClassName}>{copy.download.windowsSub}</span>
      </span>
    </a>
  );
}

/**
 * A place's desktop downloads (the owner, 2026-12-11: three buttons side by side "look very weird"): one main button,
 * for the visitor's computer, and one quiet "Other systems" menu holding the rest. The page carries every computer's
 * main button and every menu entry; client.ts shows the visitor's main button and hides its name and entries in the
 * menu (`data-os`; the menu's carry `data-other`). As rendered, and without the script, the Mac leads. The design passes
 * its classes: `main` and `mainSub` for the main button, `quiet` and `quietSub` for the menu's (its second line names
 * what it holds, so the two match), `menu` for where the panels open (`othersMenu` for the menu's, when it differs).
 */
export function PlatformDownloads({ copy, className, main, mainSub, quiet, quietSub, menu = "", othersMenu = menu }: { copy: SiteCopy; className: string; main: string; mainSub: string; quiet: string; quietSub: string; menu?: string; othersMenu?: string }) {
  const d = copy.download;
  return (
    <div className={className} data-platforms>
      <DownloadMac copy={copy} menuClassName={menu} className={main} subClassName={mainSub} />
      <DownloadWindows copy={copy} className={main} subClassName={mainSub} />
      <DownloadLinux copy={copy} className={main} subClassName={mainSub} />
      <details data-menu className={`site-mac-menu ${othersMenu}`} data-testid="other-menu">
        <summary className={quiet}>
          <span className="flex flex-col items-start leading-tight">
            <span>{d.others}</span>
            <span className={`site-other-names ${quietSub}`}>
              <span data-os="mac" data-other hidden>
                {d.macName}
              </span>
              {WINDOWS_STORE && (
                <span data-os="windows" data-other>
                  {d.windowsName}
                </span>
              )}
              <span data-os="linux" data-other>
                {d.linuxName}
              </span>
            </span>
          </span>
          <ChevronDown size="1em" className="site-mac-chevron" />
        </summary>
        <div className="site-mac-panel">
          <MenuOption href={macHref(copy)} title={d.apple} sub={d.appleSub} testId="other-mac-apple" os="mac" other hidden />
          <MenuOption href={macIntelHref(copy)} title={d.intel} sub={d.intelSub} testId="other-mac-intel" os="mac" other hidden />
          {WINDOWS_STORE && <MenuOption href={windowsHref(copy)} title={d.windowsName} sub={d.windowsSub} testId="other-windows" os="windows" other />}
          <MenuOption href={linuxHref(copy)} title={d.linuxName} sub={d.linuxSub} testId="other-linux" os="linux" other />
          {/* how to tell your Mac, with the Mac's entries (Codex review) */}
          <p className="site-mac-hint" data-os="mac" data-other hidden>
            {d.which}
          </p>
        </div>
      </details>
    </div>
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
