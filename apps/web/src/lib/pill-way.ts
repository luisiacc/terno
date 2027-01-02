import type { InboxPill } from "@terno/client/inbox-pills";
import type { ListFilter } from "@terno/core";
import { go, type Way } from "~/lib/going";
import { choosePill, pillWrites } from "~/state/inbox-pills";
import { barePosition, refreshPolicy } from "~/state/list";

/** Plan 581: a pill's list (in Split it opens nothing, plan 578), so it's there with the pill. `filter`: the quick filter to have there. */
export const pillWay = (pill: InboxPill, filter?: ListFilter): Way => ({ writes: (s) => pillWrites(s, pill, filter), left: (key) => (refreshPolicy.cursor() ? undefined : barePosition(key)) });
export const goToPill = (pill: InboxPill, filter?: ListFilter): void => go(pillWay(pill, filter), () => choosePill(pill, filter));
