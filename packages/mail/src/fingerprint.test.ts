// Plan 387: a message with no Message-ID is keyed by SHA-1 of what it shows. The key is stored, so @noble's SHA-1 (the
// phone has no node:crypto) must give the hex node:crypto gave, for every kind of envelope.
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { noMessageIdKey } from "./imap";

const ENVELOPES = [
  { date: 0, fromEmail: "", subject: "", size: 0 },
  { date: 1765443600000, fromEmail: "ana@example.test", subject: "Hola", size: 1234 },
  { date: -1, fromEmail: "josé@ñandú.example", subject: "Café à 9h — 日本語 📬", size: 99_999_999 },
  { date: Number.NaN, fromEmail: "a|b@example.test", subject: "pipes | inside | it\r\nand lines", size: 1 },
];

it.each(ENVELOPES)("the nomid key of %j is node:crypto's", (envelope) => {
  const node = createHash("sha1").update(`${envelope.date}|${envelope.fromEmail}|${envelope.subject}|${envelope.size}`).digest("hex");
  expect(noMessageIdKey(envelope)).toBe(`nomid:${node}`);
});
