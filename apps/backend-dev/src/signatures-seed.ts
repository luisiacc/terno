/** Plan 488. Two demo Gmail accounts, shared and long aliases, and a saved signature. */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { seedDemo } from "@terno/backend";
import { openDatabase, SqlMailStore } from "@terno/db";

const i = process.argv.indexOf("--out");
const out = i < 0 ? undefined : process.argv[i + 1];
if (!out) throw new Error("usage: signatures-seed.ts --out <new directory>");
mkdirSync(dirname(out), { recursive: true });
mkdirSync(out);
const db = openDatabase(join(out, "terno.db"));
const store = new SqlMailStore(db);
try {
  await seedDemo(store, { threads: 3000, accounts: 4, edition: "demo" });
  await store.settings.set("app", { ai: { provider: "none" } });
  const accounts = await store.accounts.list();
  const gmail = accounts.filter((a) => a.kind === "gmail");
  if (gmail.length !== 2) throw new Error("Expected two demo Gmail accounts");
  await store.accounts.update(gmail[0]!.id, { sendAs: [
    { name: "Support", email: "support@example.test", isDefault: false },
    { name: "Studio", email: "studio@example.test", isDefault: false },
  ] });
  await store.accounts.update(gmail[1]!.id, { sendAs: [
    { name: "Support", email: "support@example.test", isDefault: false },
    { name: "Production", email: "production-and-client-services@international.example.test", isDefault: false },
  ] });
  const id = "g_rating01";
  const now = Date.UTC(2026, 9, 22, 16);
  await store.settings.set("signatures", [{ id, name: "Work", text: "Luis Cordero", html: "<div>Luis Cordero</div>", createdAt: now, updatedAt: now }]);
  for (const a of accounts) await store.accounts.update(a.id, { signatureNew: id, signatureReply: id });
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
} finally {
  await store.close();
}
