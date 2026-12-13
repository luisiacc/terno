import type { Address } from "@terno/core";
import { formatList, t } from "@terno/i18n";

/** Someone's whole name, or their address when the mail gave none. */
export const fullName = (a: Address): string => a.name || a.email;
const firstName = (a: Address): string => fullName(a).split(/\s+/)[0]!;

/** Plan 353: who a line names: first names, the whole name where two share one ("Ana Ruiz and Ana Gómez"). One pass. */
export function firstNames(people: readonly Address[]): string[] {
  const firsts = people.map(firstName);
  const count = new Map<string, number>();
  for (const f of firsts) count.set(f.toLowerCase(), (count.get(f.toLowerCase()) ?? 0) + 1);
  return people.map((a, i) => (count.get(firsts[i]!.toLowerCase())! > 1 ? fullName(a) : firsts[i]!));
}

/** "Ana", "Ana and Ben", "Ana and 2 others" (plan 433, as plan 353 names people). */
export function whoLabel(people: readonly Address[]): string {
  const named = firstNames(people);
  return named.length <= 2 ? formatList(named) : t("people.andOthers", { a: named[0]!, count: named.length - 1 });
}
