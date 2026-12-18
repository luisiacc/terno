/** Plan 491. Public identities only. No login or delivery authority in the rating mailbox. */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { seedDemo } from "@terno/backend";
import { openDatabase, SqlMailStore } from "@terno/db";

const i = process.argv.indexOf("--out");
const out = i < 0 ? undefined : process.argv[i + 1];
if (!out) throw new Error("usage: senders-seed.ts --out <new directory>");
mkdirSync(dirname(out), { recursive: true });
mkdirSync(out);
const db = openDatabase(join(out, "terno.db"));
const store = new SqlMailStore(db);
try {
  await seedDemo(store, { threads: 3000, accounts: 4, edition: "demo" });
  await store.settings.set("app", { ai: { provider: "none" } });
  const accounts = await store.accounts.list();
  const gmail = accounts.find((a) => a.kind === "gmail")!;
  const first = { id: "13de5b9a-4163-4062-bbcb-a0b472c0e401", name: "Team", email: "team@studio.test", preset: "smtp2go" };
  const second = { ...first, id: "13de5b9a-4163-4062-bbcb-a0b472c0e402", connectionId: first.id, name: "Desk", email: "desk@studio.test" };
  const other = { id: "13de5b9a-4163-4062-bbcb-a0b472c0e403", name: "Studio", email: "production-and-client-services@international.example.test" };
  db.run("UPDATE accounts SET native_senders = ? WHERE id = ?", JSON.stringify([first, second, other]), gmail.id);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
} finally {
  await store.close();
}
