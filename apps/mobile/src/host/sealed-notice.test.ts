import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Plan 540 stage 3: the notification extension's Swift opens what `packages/sync/src/notice.ts` seals, byte for byte, from
 * the vectors both keep; and nothing that was changed, is another phone's, or is another epoch's. Macs only, where the app
 * is built.
 */
const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "../../modules/terno-lifecycle/ios/notice/SealedNotice.swift");
const vectors = JSON.parse(readFileSync(join(here, "../../../../packages/sync/src/__vectors__/notice-v1.json"), "utf8")) as {
  key: string; install: string; epoch: number; notices: { id: string; words: Record<string, string>; sealed: string }[];
};
const DRIVER = `import Foundation
struct Ask: Decodable { let keys: SealedNotice.Keys; let id: String; let epoch: Int; let sealed: String }
let asks = try JSONDecoder().decode([Ask].self, from: FileHandle.standardInput.readDataToEndOfFile())
struct Said: Encodable { let words: SealedNotice.Words; let body: String }
let out = asks.map { ask in SealedNotice.open(ask.sealed, id: ask.id, epoch: ask.epoch, keys: ask.keys).map { Said(words: $0, body: $0.body(ask.keys)) } }
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;

describe.runIf(process.platform === "darwin")("the notification extension's opening of an alert", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "terno-notice-"));
    writeFileSync(join(dir, "main.swift"), DRIVER);
    execFileSync("swiftc", [join(dir, "main.swift"), source, "-o", join(dir, "open")], { stdio: "pipe" });
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const { key, install, epoch, notices } = vectors;
  const first = notices[0]!;
  const ask = (o: { sealed?: string; id?: string; epoch?: number; keys?: object } = {}) => ({ sealed: first.sealed, id: first.id, epoch, ...o, keys: { install, epoch, key, preview: true, noSubject: "(no subject)", ...o.keys } });
  const open = (asks: object[]) => JSON.parse(execFileSync(join(dir, "open"), { input: JSON.stringify(asks) }).toString()) as ({ words: Record<string, string>; body: string } | null)[];

  it("the words of every vector, and one without a subject says so", () => {
    expect(notices.length).toBeGreaterThan(1);
    expect(open(notices.map((n) => ask({ sealed: n.sealed, id: n.id })))).toEqual(notices.map((n) => ({ words: n.words, body: n.words.subject || "(no subject)" })));
    expect(notices.some((n) => !n.words.subject)).toBe(true);
  });

  it("nothing of one changed on the way, another notice's, another phone's, another epoch's or another key's", () => {
    const changed = `${first.sealed.slice(0, 40)}${first.sealed[40] === "A" ? "B" : "A"}${first.sealed.slice(41)}`;
    expect(open([
      ask({ sealed: changed }), ask({ sealed: "" }), ask({ sealed: "not base64 ✗" }), ask({ id: notices[1]!.id }), ask({ keys: { install: "inst_other" } }),
      ask({ epoch: epoch + 1 }), ask({ epoch: epoch + 1, keys: { epoch: epoch + 1 } }), ask({ keys: { key: "A".repeat(43) } }), ask({ keys: { key: "" } }),
    ])).toEqual(Array(9).fill(null));
  });
});
