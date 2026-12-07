import type { MailStore } from "@terno/store";
import { DatedMutes } from "../../dated-mutes";
import { NotNewsletters } from "../../not-newsletters";
import { PersonRules } from "../../person-rules";
import { ShownSenders } from "../../shown-senders";
import { engineChanges } from "../changes";
import type { RecordsEngine } from "../engine";
import { choicesKinds } from "../kinds/choices";

/**
 * Plan 348's per-sender commands on a test Mac's store, as the backend wires them (each records its change through the
 * engine `records` names), and their record kinds.
 */
export function choicesOn(store: MailStore, records: () => RecordsEngine | null, now: () => number = Date.now) {
  const sync = engineChanges(records);
  const mutes = new DatedMutes({ store, now, changed: () => {}, sync });
  const shown = new ShownSenders({ store, now, uuid: () => crypto.randomUUID(), unmuting: (k) => mutes.unmutedFrom(k), threadsChanged: () => {}, listChanged: () => {}, sync });
  const personRules = new PersonRules({ store, now, uuid: () => crypto.randomUUID(), threadsChanged: () => {}, listChanged: () => {}, sync });
  const notNewsletters = new NotNewsletters({ store, now, changed: () => {}, sync });
  return { mutes, shown, personRules, notNewsletters, kinds: choicesKinds({ store, mutes, shown, personRules, notNewsletters }) };
}
