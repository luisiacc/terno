import { NOTICE_SEALED_BYTES, toBase64Url, fromBase64Url } from "@terno/cloud-protocol";
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import vectors from "./__vectors__/notice-v1.json";
import { deriveShareKeys } from "./keys";
import { noticeId, openNotice, sealNotice, type NoticeWords } from "./notice";

const fill = (n: number) => new Uint8Array(32).fill(n);
const HOLDS = toBase64Url(fill(7));
const WORDS: NoticeWords[] = [
  { sender: "Ana Pérez", subject: "¿Puedes firmar hoy? 🖊️", holds: HOLDS, ref: "<contract-1@example.com>" },
  { sender: "日本の友人", subject: "", holds: HOLDS },
];

/** `WRITE_NOTICE_VECTORS=1` writes them again; the phone's Swift opens the same file (notice-apple.test.ts) */
async function computeVectors() {
  const { kNotice, kNoticeId } = await deriveShareKeys(fill(1));
  return {
    key: toBase64Url(kNotice),
    install: "inst_phone_1",
    epoch: 3,
    notices: await Promise.all(WORDS.map(async (words) => {
      const id = toBase64Url(noticeId(kNoticeId, "inst_phone_1", HOLDS, words.ref ?? "none"));
      return { id, words, sealed: toBase64Url(await sealNotice(kNotice, { install: "inst_phone_1", epoch: 3, id }, words)) };
    })),
  };
}

describe("plan 540 stage 3: a notice sealed for one phone", () => {
  it("opens the shared vectors, whose keys and ids come from the account key", async () => {
    if (process.env.WRITE_NOTICE_VECTORS === "1") writeFileSync(new URL("./__vectors__/notice-v1.json", import.meta.url), `${JSON.stringify(await computeVectors(), null, 1)}\n`);
    const { key, install, epoch, notices } = vectors;
    const again = await computeVectors();
    expect([key, notices.map((n) => n.id)]).toEqual([again.key, again.notices.map((n) => n.id)]);
    for (const n of notices) expect(await openNotice(fromBase64Url(key)!, { install, epoch, id: n.id }, fromBase64Url(n.sealed)!)).toEqual(n.words);
  });

  it("opens for that phone, epoch and notice alone, and never once a byte changed", async () => {
    const { key, install, epoch, notices } = vectors;
    const k = fromBase64Url(key)!;
    const sealed = fromBase64Url(notices[0]!.sealed)!;
    const ad = { install, epoch, id: notices[0]!.id };
    for (const wrong of [{ ...ad, install: "inst_phone_2" }, { ...ad, epoch: 4 }, { ...ad, id: notices[1]!.id }]) expect(await openNotice(k, wrong, sealed)).toBeNull();
    expect(await openNotice(fill(9), ad, sealed)).toBeNull();
    for (const at of [0, 20, sealed.length - 1]) expect(await openNotice(k, ad, sealed.map((b, i) => (i === at ? b ^ 1 : b)))).toBeNull();
  });

  it("weighs the same whatever it says, cutting long words by whole characters and leaving out a huge Message-ID", async () => {
    const { kNotice } = await deriveShareKeys(fill(1));
    const ad = { install: "inst_phone_1", epoch: 1, id: "x" };
    for (const words of [
      { sender: "A", subject: "", holds: HOLDS },
      { sender: "👩‍👩‍👧".repeat(100), subject: "漢字\"\\\n".repeat(500), holds: HOLDS, ref: `<${"a".repeat(250)}@example.com>` },
      { sender: "\u0001".repeat(300), subject: "\u0001".repeat(3000), holds: HOLDS, ref: "a".repeat(900) },
    ]) {
      const sealed = await sealNotice(kNotice, ad, words);
      expect(sealed).toHaveLength(NOTICE_SEALED_BYTES);
      const opened = (await openNotice(kNotice, ad, sealed))!;
      expect(opened.holds).toBe(HOLDS);
      // half an emoji doesn't encode
      expect(() => encodeURIComponent(opened.sender + opened.subject)).not.toThrow();
      expect(opened.ref).toBe(words.ref && words.ref.length < 300 ? words.ref : undefined);
      if (words.sender.length > 100) expect(opened.sender.endsWith("…") && opened.subject.endsWith("…")).toBe(true);
    }
  });

  it("two phones have different ids for one mail, and nobody has another key's", async () => {
    const id = (key: number, install: string) => toBase64Url(noticeId(fill(key), install, HOLDS, "<a@b>"));
    expect(new Set([id(1, "one"), id(1, "two"), id(2, "one")]).size).toBe(3);
    expect(id(1, "one")).toBe(id(1, "one"));
  });
});
