import type { Lang } from "../site";
import { WINDOWS_STORE } from "../windows";
import { en, enWindows, type SiteCopy } from "./en";
import { es, esWindows } from "./es";
import { withWindows } from "./windows";

export type { SiteCopy };
/** plan 367: once Windows ships (`WINDOWS_STORE`), each language says so (its list beside its catalog) */
const since = WINDOWS_STORE ? new Date(`${WINDOWS_STORE.since}T00:00:00Z`) : null;
export const COPY: Record<Lang, SiteCopy> = since ? { en: withWindows(en, enWindows(since)), es: withWindows(es, esWindows(since)) } : { en, es };
