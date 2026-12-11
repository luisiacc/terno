/**
 * Plan 367: Terno for Windows comes from the Microsoft Store, which signs it, and the site's Windows button downloads the
 * Store's web installer (a small Microsoft-signed .exe from get.microsoft.com that installs Terno from the Store and
 * picks the PC's architecture). Until the owner registers Terno in Partner Center there is no product ID, so this is
 * null and the site is as it was: no Windows button, the waitlist open, `/download/windows` the page that says where
 * else. Setting it switches everything at once, the Worker and the pages: the button, its counted download path, the
 * copy that says Windows (`copy/index.ts`), and the waitlist closing (its page and form send people to the downloads).
 *
 * Kept apart from site.ts so the Worker reads it without bundling the pages.
 */
export interface WindowsStore {
  /** the Store's product ID (Partner Center → Product identity → Store ID), such as 9NBLGGH4NNS1 */
  productId: string;
  /** the day Windows went live on the site (YYYY-MM-DD): the policies' "Last updated" and the waitlist's end */
  since: string;
}

export const WINDOWS_STORE: WindowsStore | null = { productId: "9NCTJ9CCJTF8", since: "2026-12-11" };

/**
 * A Store ID for an MSIX package: 12 capitals and digits starting with 9. Only an MSIX package is signed by the Store;
 * an XP… ID is a Win32 listing, whose installer the publisher signs (Codex review), so it isn't one.
 */
export const isStoreId = (id: string) => /^9[0-9A-Z]{11}$/.test(id);

/**
 * The web installer's address (apps.microsoft.com/badge in Direct mode makes the same link; check it there when the ID
 * is set, since Microsoft documents the badge, not the address).
 */
export const storeInstallerUrl = (store: WindowsStore) => `https://get.microsoft.com/installer/download/${store.productId}`;

/** what plan 363's counts call a click sent to the Store (the release files' names are GitHub's) */
export const STORE_FILE = "microsoft-store";
