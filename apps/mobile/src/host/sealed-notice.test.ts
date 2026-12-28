import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const service = join(here, "../../notice/NotificationService.swift");
/** the extension's own class, handed a push as iOS hands it; the Keychain is what the test says it holds */
const SERVICE_DRIVER = `import Foundation
import UserNotifications
struct Ask: Decodable { let keys: SealedNotice.Keys?; let id: String; let epoch: Int; let sealed: String }
enum NoticeKeychain {
  static var keys: SealedNotice.Keys?
  static var shown: [String] = []
  static func noteShown(_ id: String) { shown.append(id) }
}
struct Said: Encodable { let title: String; let body: String; let data: String; let shown: [String] }
let asks = try JSONDecoder().decode([Ask].self, from: FileHandle.standardInput.readDataToEndOfFile())
let out = asks.map { ask -> Said in
  NoticeKeychain.keys = ask.keys
  NoticeKeychain.shown = []
  let content = UNMutableNotificationContent()
  content.body = "general words"
  content.userInfo = ["terno": "alert", "id": ask.id, "epoch": ask.epoch, "ct": ask.sealed]
  var said = UNNotificationContent()
  NotificationService().didReceive(UNNotificationRequest(identifier: ask.id, content: content, trigger: nil)) { said = $0 }
  return Said(title: said.title, body: said.body, data: said.userInfo["data"] as? String ?? "", shown: NoticeKeychain.shown)
}
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`;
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
    mkdirSync(join(dir, "service"));
    writeFileSync(join(dir, "service/main.swift"), SERVICE_DRIVER);
    execFileSync("swiftc", [join(dir, "service/main.swift"), service, source, "-o", join(dir, "serve")], { stdio: "pipe" });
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

  it("what iOS shows: who and what, and where a tap goes; unopened, only then not counted as shown, it's named by its id", () => {
    const serve = (asks: object[]) => (JSON.parse(execFileSync(join(dir, "serve"), { input: JSON.stringify(asks) }).toString()) as { title: string; body: string; data: string; shown: string[] }[]).map((n) => ({ ...n, data: JSON.parse(n.data) as unknown }));
    const { sender, subject, holds, ref } = first.words;
    const inbox = { to: "inbox", accountId: null };
    const words = { target: inbox, alert: { holds, ...(ref && { ref }) } };
    const general = { title: "", body: "general words", data: { target: inbox, alert: { id: first.id } }, shown: [] };
    expect(serve([ask(), ask({ keys: { preview: false } }), ask({ keys: { key: "A".repeat(43) } }), { ...ask(), keys: null }])).toEqual([
      { title: sender, body: subject || "(no subject)", data: words, shown: [first.id] },
      { title: "", body: "general words", data: words, shown: [first.id] },
      general,
      general,
    ]);
  });
});
