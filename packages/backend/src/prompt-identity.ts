import { addressKey } from "@terno/core";
import { readerIn, type DatedSource, type MailStore } from "@terno/store";

/**
 * Plan 320 §4.6 item 3: the addresses a prompt calls the reader's own. Two devices of one Terno account holding different
 * mail accounts would otherwise ask differently about the same mail (who it's addressed to, who else it names, a sender
 * named like the reader's own organization), so the prompts read the union of every account any of the account's devices
 * holds (plan 348's account records) and this device's own. Only prompts: `ownAddresses` itself, facts, the categorizer
 * and People keep each device's own view. As `addressKey`s.
 */
export async function promptIdentity(store: Pick<MailStore, "accounts">, members: () => Promise<readonly string[]>): Promise<ReadonlySet<string>> {
  const [local, others] = await Promise.all([store.accounts.list(), members()]);
  const out = new Set<string>();
  for (const a of local) out.add(addressKey(a.email));
  for (const address of others) out.add(addressKey(address));
  return out;
}

/** A worker's host without it (tests, the web before sync): this device's accounts, as before. */
export async function localIdentity(store: Pick<MailStore, "accounts">): Promise<ReadonlySet<string>> {
  return promptIdentity(store, async () => []);
}

const NEAR: Record<DatedSource["readerIn"], number> = { to: 2, cc: 1, none: 0 };

/**
 * Where the reader is among a message's recipients for a prompt: the store's reading (this device's addresses and the
 * aliases it learned) or the prompts' own set's, whichever is nearer.
 */
export function readerAddressed(src: Pick<DatedSource, "to" | "cc" | "readerIn">, identity: ReadonlySet<string>): DatedSource["readerIn"] {
  const wide = readerIn(src.to, src.cc, identity);
  return NEAR[wide] > NEAR[src.readerIn] ? wide : src.readerIn;
}
