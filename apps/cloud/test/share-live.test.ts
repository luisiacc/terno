import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { another, record, shared, type Device } from "./share-kit";

let h: Harness;
const sockets: WebSocket[] = [];
beforeAll(async () => { h = await startWorker(); });
afterEach(() => { for (const s of sockets.splice(0)) s.close(); });
afterAll(() => h.dispose());

const path = "/v1/share/live";
const protocol = "terno-live-v1";

async function ticket(device: Device) {
  const res = await h.post(path, {}, device.auth);
  expect(res.status).toBe(200);
  return ((await res.json()) as { ticket: string }).ticket;
}

async function connect(key: string) {
  const socket = new WebSocket(h.origin.replace(/^http/, "ws") + path, [protocol, key]);
  sockets.push(socket);
  const heard: unknown[] = [];
  socket.onmessage = (e) => heard.push(e.data);
  await new Promise<void>((resolve) => { socket.onopen = socket.onerror = () => resolve(); });
  return { socket, heard };
}

it("delivers only the sequence on connect and on another device's committed What matters changes", async () => {
  const { O, N, keys } = await shared(h, "live");
  const push = (by: Device, ...records: ReturnType<typeof record>[]) => by.share("records/push", { epoch: 1, records }, { keys });
  await push(O, record({ kind: "act" }));
  const key = await ticket(N);
  const { socket, heard } = await connect(key);
  expect(socket.protocol).toBe(protocol);
  await vi.waitFor(() => expect(heard).toEqual(["1"]));
  expect((await connect(key)).socket.protocol).toBe("");
  await push(N, record({ kind: "act" }));
  const done = record({ kind: "needsYou" });
  await push(O, done, record({ kind: "act" }));
  await vi.waitFor(() => expect(heard).toEqual(["1", "4"]));
  await push(O, done);
  await push(O, record({ kind: "reminder" }));
  await vi.waitFor(() => expect(heard).toEqual(["1", "4", "5"]));
  expect(h.logs.some((line) => line.includes(key))).toBe(false);
  await h.db.prepare("UPDATE sessions SET revoked_at = ? WHERE install_id = ?").bind(Date.now(), N.id).run();
  expect((await push(O, record({ kind: "act" }))).status).toBe(200);
  await vi.waitFor(() => expect(socket.readyState).toBeGreaterThanOrEqual(WebSocket.CLOSING));
  expect(heard).toEqual(["1", "4", "5", ""]);
});

it("admits only members with a fresh ticket from a live session and disconnects a removed device", async () => {
  const { O, N, email } = await shared(h, "live-member");
  expect((await h.post(path, {})).status).toBe(401);
  const outsider = await another(h, O, email);
  const refused = await h.post(path, {}, outsider.auth);
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: "not_member", epoch: 1 });
  const expired = await ticket(N);
  await h.db.prepare("UPDATE sessions SET live_until = 0 WHERE install_id = ?").bind(N.id).run();
  expect((await connect(expired)).socket.protocol).toBe("");
  const { socket, heard } = await connect(await ticket(N));
  expect(socket.protocol).toBe(protocol);
  await O.stepUp();
  expect((await O.share("devices/remove", { installId: N.id })).status).toBe(200);
  await vi.waitFor(() => expect(heard.at(-1)).toBe(""));
  expect(socket.readyState).toBeGreaterThanOrEqual(WebSocket.CLOSING);
});

it("signals the remaining member when a peer unpairs without a mail subscription", async () => {
  const { O, N } = await shared(h, "live-unpair");
  const { heard } = await connect(await ticket(N));
  await vi.waitFor(() => expect(heard).toHaveLength(1));
  expect((await h.post("/v1/auth/signout", { unpair: true }, O.auth)).status).toBe(200);
  await vi.waitFor(() => expect(Number(heard[1])).toBe(Number(heard[0]) + 1));
});
