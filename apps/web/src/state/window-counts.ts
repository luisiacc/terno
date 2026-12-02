/**
 * Plan 326: the window's counts. The backend's push as it is with no space; in a space, its own (asked now, the latest
 * answer wins). A push keeps every account's numbers too (`wholeCounts`: Settings and the web's badge read them).
 */
import type { Counts } from "@terno/core";
import { client } from "~/rpc/connection";
import { getApp, publishCounts, setApp } from "./app";
import { spaceKey, windowAccounts } from "./space-scope";

/** the newest ask (an object property, not a module let: React Compiler) */
const asks = { n: 0 };

export function windowCounts(pushed?: Counts): Promise<void> {
  if (pushed) setApp((s) => (s.wholeCounts === pushed ? {} : { wholeCounts: pushed }));
  const accounts = windowAccounts(getApp());
  if (!accounts && pushed) {
    // a push is newer than any read still on its way (that one is dropped when it lands)
    asks.n++;
    publishCounts(pushed);
    return Promise.resolve();
  }
  return refetch(accounts);
}

async function refetch(accounts: readonly number[] | undefined): Promise<void> {
  const mine = ++asks.n;
  const key = spaceKey(getApp());
  try {
    const counts = await client.call("counts.get", accounts ? { accounts: [...accounts] } : {});
    if (mine !== asks.n || spaceKey(getApp()) !== key) return;
    if (!accounts) setApp({ wholeCounts: counts });
    publishCounts(counts);
  } catch {
    // the next push or reattachment brings them
  }
}
