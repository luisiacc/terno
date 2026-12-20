import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publications } from "./publications.mjs";
import { feedServer } from "./server.mjs";

const roster = (title) => ({
  kind: "roster",
  ics: "BEGIN:VCALENDAR\r\n" + (title ? "BEGIN:VEVENT\r\nSUMMARY:" + title + "\r\nEND:VEVENT\r\n" : "") + "END:VCALENDAR\r\n",
});
const slots = { kind: "slots", zone: "UTC", slots: [] };

test("only read-only calendar feeds are served", async (t) => {
  let now = 0;
  const store = publications(":memory:", () => now);
  const server = feedServer(store);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); store.close(); });
  const origin = "http://127.0.0.1:" + server.address().port;
  const saved = store.publish(roster("Busy"), 100);
  const url = origin + "/feed/" + saved.id + ".ics";
  const res = await fetch(url);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("content-type"), "text/calendar; charset=utf-8");
  assert.equal(await res.text(), roster("Busy").ics);
  for (const path of ["/", "/index.html", "/guest.js", "/guest.css", "/terno.svg"]) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  assert.equal((await fetch(origin + "/guest", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 404);
  assert.equal((await fetch(url, { method: "POST" })).status, 404);
  store.publish(roster("Shift"), 100, saved);
  assert.equal(await (await fetch(url)).text(), roster("Shift").ics);
  now = 100;
  assert.equal((await fetch(url)).ok, false);
});

test("feed replacement is atomic, revision checked and limited to roster exports", (t) => {
  const store = publications(":memory:", () => 1);
  t.after(store.close);
  const saved = store.publish(roster("Busy"), 100);
  assert.throws(() => store.publish(slots, 100));
  assert.throws(() => store.publish(roster("Busy\r\nORGANIZER:mailto:example@example.org"), 100));
  assert.throws(() => store.publish(roster("Shift"), 100, saved, () => { throw new Error("receipt exists"); }), /receipt exists/);
  assert.equal(store.roster(saved.id), roster("Busy").ics);
  store.publish(roster(), 100, saved);
  assert.equal(store.roster(saved.id), roster().ics);
  assert.throws(() => store.publish(roster("Stale"), 100, saved));
  store.revoke(saved.id);
  assert.throws(() => store.roster(saved.id));
});

test("old feed URLs still work and only feed rows are managed or counted", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "terno-feed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "test.db");
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec(`CREATE TABLE offers (id TEXT PRIMARY KEY, revision INTEGER, expires INTEGER, payload TEXT);
    CREATE TABLE claims (offer TEXT REFERENCES offers(id) ON DELETE CASCADE);`);
  const insert = db.prepare("INSERT INTO offers VALUES(?, 1, ?, ?)");
  insert.run("feed", 100, JSON.stringify(roster("Busy")));
  insert.run("old", 100, JSON.stringify(slots));
  insert.run("retired", 1, null);
  db.exec("INSERT INTO claims VALUES ('old')");
  let now = 2;
  const store = publications(file, () => now);
  t.after(() => store.close());
  assert.equal(store.roster("feed"), roster("Busy").ics);
  assert.throws(() => store.roster("old"));
  assert.throws(() => store.publish(roster("Shift"), 100, { id: "old", revision: 1 }));
  assert.equal(store.revoke("old"), 0);
  for (let i = 1; i < 64; i++) store.publish(roster("Busy"), 100);
  assert.throws(() => store.publish(roster(), 100));
  now = 101;
  store.purge();
  assert.deepEqual(db.prepare("SELECT id FROM offers ORDER BY id").all().map((row) => row.id), ["old", "retired"]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM claims").get().n, 1);
});
