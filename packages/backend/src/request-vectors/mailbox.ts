import type { MockDataset, MockMessage } from "@terno/mock-data";
import { HOUR, MIN } from "./scripted-model";

/** Plan 320 §0's request vectors: the morning the mailbox is read, 07:00 in London (UTC in November) */
export const VECTORS_DAY0 = Date.UTC(2026, 10, 10, 7, 0);
/** the zone the vectors' requests are written in (each prompt's dates are the reader's) */
export const VECTORS_ZONE = "Europe/London";

const ana = { name: "Ana Ruiz", email: "ana@studio.test" };
const ben = { name: "Ben Okafor", email: "ben@studio.test" };
const me = { name: "Luis Cordero", email: "luis@acme.test" };

/**
 * A conversation whose first two messages arrive at the same millisecond (a reply's "before" and the summary's order are
 * then the ids' to decide), your reply promising, their answer promising back; and three newsletters, two tied.
 */
export function vectorsMailbox(): MockDataset {
  let n = 0;
  const mail = (o: Partial<MockMessage> & Pick<MockMessage, "from" | "subject" | "date" | "bodyText">): MockMessage => {
    const id = `v${++n}`;
    return { accountIndex: 0, providerMsgId: id, providerThreadId: null, rfcMessageId: `<${id}@vectors.test>`, inReplyTo: null, references: [], to: [me], cc: [], bcc: [], snippet: o.bodyText.slice(0, 80), bodyHtml: null, bodyState: "full", listId: null, bulk: false, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 2000, attachments: [], tag: "work", tags: ["work"], ...o };
  };
  const t0 = VECTORS_DAY0 - 3 * HOUR;
  const thread = { providerThreadId: "t-review" };
  const ask = mail({ ...thread, from: ana, to: [me, ben], subject: "Quarterly review", date: t0, bodyText: "Hi Luis,\n\nCould you send me the deck by Friday? We present to the board on Monday morning, and I would like a day to go through the numbers with Ben before then. The new pricing slide matters most: the last version still had the old tiers, and the team in Leeds asked twice whether the regional discount survives the change. If it does, say so on the slide itself, not only in the notes.\n\nAna" });
  const room = mail({ ...thread, from: ben, to: [me, ana], subject: "Re: Quarterly review", date: t0, inReplyTo: null, bodyText: "Hi both,\n\nI'll book the room for Thursday at 3 and send the invite tomorrow.\n\nBen" });
  const promise = mail({ ...thread, from: me, to: [ana, ben], subject: "Re: Quarterly review", date: t0 + 30 * MIN, isSent: true, inInbox: false, isRead: true, bodyText: "Thanks both.\n\nI'll send the deck on Thursday morning, and I'll call Ben tomorrow about the numbers.\n\nLuis" });
  const back = mail({ ...thread, from: ana, to: [me], subject: "Re: Quarterly review", date: t0 + 90 * MIN, inReplyTo: promise.rfcMessageId, references: [promise.rfcMessageId], bodyText: "Perfect, thank you.\n\nI'll review it on Friday and get back to you with notes by Monday.\n\nAna" });
  const letter = (from: string, subject: string, date: number) => mail({ from: { name: from, email: `news@${from.toLowerCase().replace(/\W+/g, "")}.test` }, subject, date, listId: `<${from.toLowerCase().replace(/\W+/g, "")}.list>`, bulk: true, tag: "newsletter", tags: ["newsletter"], bodyText: `${subject}.\n\nThis week: why small teams ship faster, and what that means for planning.\n\nUnsubscribe at any time.` });
  return {
    accounts: [{ kind: "gmail", email: me.email, displayName: "Acme", color: "blue", ownerName: me.name, weight: 1 }],
    categories: [],
    messages: [ask, room, promise, back, letter("Margin Notes", "On writing briefs", t0 - HOUR), letter("Field Guide", "Planning in small teams", t0 - HOUR), letter("The Weekly Line", "Three tools we dropped", t0 - 2 * HOUR)],
  };
}
