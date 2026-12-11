// Plan 387: the phone's iconv-lite (shims/charset.ts) gives what iconv-lite gives for what imapflow and libmime ask of it:
// UTF-7-IMAP folder names both ways, decoding through TextDecoder, and one codec per name for libmime's identity check.
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import * as standIn from "./shims/charset";
import { convert } from "./shims/japanese";

// iconv-lite as imapflow's own dependency resolves it
const imapflowRequire = createRequire(createRequire(import.meta.url).resolve("imapflow"));
const iconv = imapflowRequire("iconv-lite") as { encode(text: string, charset: string): Buffer; decode(bytes: Buffer, charset: string): string };

const FOLDERS = ["INBOX", "Entwürfe", "Gelöschte Elemente", "Corbeille & Brouillons", "&", "Входящие", "受信トレイ", "📬 Mail", "Ünïcödé/Sub ünïcödé", "a&b&c", "~peter/mail/台北/日本語"];

describe("the charset stand-in (plan 387)", () => {
  it.each(FOLDERS)("UTF-7-IMAP %s encodes and decodes as iconv-lite's", (name) => {
    const encoded = iconv.encode(name, "utf-7-imap").toString();
    expect(standIn.encode(name, "utf-7-imap").toString()).toBe(encoded);
    expect(standIn.decode(Buffer.from(encoded), "utf-7-imap")).toBe(name);
  });

  it("decodes other charsets as iconv-lite does", () => {
    const cases: [string, number[]][] = [["iso-8859-1", [0x63, 0x61, 0x66, 0xe9]], ["windows-1252", [0x80, 0x20, 0x93, 0x94]], ["koi8-r", [0xf0, 0xd2, 0xc9]], ["gbk", [0xc4, 0xe3, 0xba, 0xc3]], ["shift_jis", [0x82, 0xa0]], ["utf-8", [0xef, 0xbb, 0xbf, 0x61]]];
    for (const [charset, bytes] of cases) expect([charset, standIn.decode(Buffer.from(bytes), charset)]).toEqual([charset, iconv.decode(Buffer.from(bytes), charset)]);
    expect(convert(Buffer.from([0x1b, 0x24, 0x42, 0x24, 0x22, 0x1b, 0x28, 0x42]), { to: "UNICODE", from: "ISO-2022-JP", type: "string" })).toBe("あ");
  });

  it("one codec per encoding, as libmime's module-init identity check needs", () => {
    expect(standIn.getCodec("utf7")).toBe(standIn.getCodec("UNICODE-1-1-UTF-7"));
    expect(standIn.getCodec("utf7imap")).toBe(standIn.getCodec("utf-7-imap"));
    for (const name of ["utf7", "utf7imap", "base64", "hex"]) expect(standIn.getCodec(name)).not.toBe(standIn.getCodec("utf-8"));
    expect(standIn.getCodec("latin1")).not.toBe(standIn.getCodec("utf7"));
    expect(() => standIn.getCodec("x-not-a-charset")).toThrow(/not recognized/);
  });

  it("a decode stream never splits a character across chunks", async () => {
    const stream = standIn.decodeStream("utf-8");
    const out: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => out.push(chunk));
    const bytes = Buffer.from("añ€😀");
    for (let i = 0; i < bytes.length; i++) stream.write(bytes.subarray(i, i + 1));
    await new Promise<void>((done) => stream.end(done));
    expect(Buffer.concat(out).toString("utf8")).toBe("añ€😀");
  });
});
