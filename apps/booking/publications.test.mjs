import test from "node:test";
import assert from "node:assert/strict";
import { publications } from "./publications.mjs";
import { guestServer } from "./server.mjs";

const slots = [36, 40, 48].map((h) => ({ startMs: h * 3600000, endMs: (h + 1) * 3600000 }));
const file = { kind: "slots", slots, zone: "Europe/London" };
const expires = 4 * 86400000;

test("competing HTTP claims, organizer approval, reschedule, stale decisions, cancellation and revocation", async (t) => {
  const store = publications(":memory:", () => 100);
  const server = guestServer(store);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); store.close(); });
  const offer = store.publish(file, expires);
  assert.throws(() => store.publish({ ...file, slots: [] }, expires, offer, () => { throw new Error("receipt exists"); }), /receipt exists/);
  const request = { action: "request", ...offer, contact: "demo@example.org", startMs: slots[0].startMs };
  const send = () => fetch("http://127.0.0.1:" + server.address().port + "/guest", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request),
  });
  const results = await Promise.all([send(), send()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const { secret } = await results.find((r) => r.ok).json();
  const view = (secret) => store.visitor({ action: "view", id: offer.id, secret });
  assert.equal(view().slots.length, 2);
  assert.ok(!JSON.stringify(view()).includes("demo@"));
  const [row] = store.requests(offer.id);
  store.decide(offer.id, row.request, 1, true);
  assert.throws(() => store.publish({ ...file, slots: [] }, slots[0].startMs, offer));
  assert.equal(view(secret).booking.confirmed, true);
  assert.throws(() => store.visitor({ ...request, secret, version: 1, startMs: slots[1].startMs }));
  assert.throws(() => store.visitor({ ...request, secret, version: 2, startMs: 1 }));
  assert.equal(view(secret).booking.confirmed, true);
  store.visitor({ ...request, secret, version: 2, startMs: slots[1].startMs });
  assert.equal(view(secret).booking.confirmed, false);
  assert.throws(() => store.decide(offer.id, row.request, 2, true));
  store.visitor({ id: offer.id, secret, version: 3, action: "cancel" });
  assert.equal(view().slots.length, 3);
  assert.throws(() => view(secret));
  store.revoke(offer.id);
  assert.throws(() => view());
});

test("overlapping offers share one inventory, pending claims expire offline and withdrawn slots stay unavailable", () => {
  let now = 0;
  const store = publications(":memory:", () => now);
  const one = store.publish(file, expires);
  const other = store.publish(file, expires);
  const claim = { action: "request", contact: "someone@example.org", startMs: slots[0].startMs };
  store.visitor({ ...one, ...claim });
  assert.throws(() => store.visitor({ ...other, ...claim }));
  now = 86400001;
  assert.equal(store.requests(one.id).length, 0);
  store.publish({ ...file, slots: [] }, expires, one);
  assert.throws(() => store.visitor({ ...one, ...claim }));
  now = expires;
  assert.throws(() => store.visitor({ ...other, action: "view" }));
  store.purge();
  store.close();
});

test("a roster can be replaced and revoked at the same address, and personal event details are refused", () => {
  const store = publications(":memory:", () => 1);
  const roster = (name) => ({ kind: "roster", ics: "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:" + name + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n" });
  const saved = store.publish(roster("Busy"), expires);
  assert.throws(() => store.publish(roster("Busy\r\nORGANIZER:mailto:example@example.org"), expires));
  store.publish(roster("Shift"), expires, saved);
  assert.equal(store.roster(saved.id), roster("Shift").ics);
  assert.throws(() => store.publish(roster("Stale"), expires, saved));
  store.revoke(saved.id);
  assert.throws(() => store.roster(saved.id));
  store.close();
});

test("revocation withdraws the link and pending requests without double-booking confirmed time", (t) => {
  let now = 0;
  const store = publications(":memory:", () => now);
  t.after(store.close);
  const one = store.publish(file, expires);
  const other = store.publish(file, expires);
  const request = { action: "request", contact: "demo@example.org", ...one };
  const { secret } = store.visitor({ ...request, startMs: slots[0].startMs });
  store.visitor({ ...request, startMs: slots[1].startMs });
  const [row] = store.requests(one.id);
  store.decide(one.id, row.request, 1, true);
  store.revoke(one.id);
  assert.throws(() => store.visitor({ action: "view", id: one.id, secret }));
  assert.throws(() => store.publish(file, expires, one));
  assert.deepEqual(store.visitor({ action: "view", id: other.id }).slots, slots.slice(1));
  assert.equal(store.requests(one.id).length, 1);
  now = slots[0].endMs;
  assert.equal(store.requests(one.id).length, 0);
});

test("each retired booking expires independently and the last decline frees the offer", (t) => {
  let now = 0;
  const store = publications(":memory:", () => now);
  t.after(store.close);
  const one = store.publish(file, expires);
  for (const slot of slots.slice(0, 2)) {
    store.visitor({ action: "request", contact: "guest@example.org", ...one, startMs: slot.startMs });
  }
  for (const row of store.requests(one.id)) store.decide(one.id, row.request, 1, true);
  store.revoke(one.id);
  now = slots[0].endMs;
  store.purge();
  const remaining = store.requests(one.id);
  assert.equal(remaining.length, 1);
  store.decide(one.id, remaining[0].request, 2, false);
  for (let i = 0; i < 64; i++) store.publish({ ...file, slots: [] }, expires);
});
