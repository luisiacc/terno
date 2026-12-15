/** Plan 471: only a send says "send"; any other op that ended badly says what it was. */
import type { OpInfo } from "@terno/core/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, expect, it } from "vitest";
import { opNotice } from "./op-notice";

const op = (kind: string, state: OpInfo["state"], summary: string, key: string, params: Record<string, string | number>): OpInfo => ({
  id: "00000000-0000-4000-8000-000000000000",
  accountId: 1,
  kind,
  state,
  attempts: 3,
  lastError: "The server said no",
  createdAt: 0,
  summary,
  summaryI18n: { key, params } as OpInfo["summaryI18n"],
});
const send = (state: OpInfo["state"]) => op("send", state, "Send “Hola”", "backend.op.send", { subject: "Hola" });
const archive = (state: OpInfo["state"]) => op("archive", state, "Archive 3 messages", "backend.op.archive", { count: 3 });

it("keeps a send's own words", () => {
  expect(opNotice(send("failed"))).toEqual({ tone: "error", title: "Couldn’t send: Send “Hola”", description: "The server said no" });
  expect(opNotice(send("unknown"))).toEqual({ tone: "warning", title: "Not sure it was sent: Send “Hola”", description: "Check Sent before trying again." });
});

it("never calls another action a send", () => {
  expect(opNotice(archive("failed"))).toEqual({ tone: "error", title: "Couldn’t complete: Archive 3 messages", description: "The server said no" });
  expect(opNotice(archive("unknown"))).toEqual({ tone: "warning", title: "Not sure it went through: Archive 3 messages", description: "Check your messages in your provider’s app before trying again." });
});

it("says nothing about an op that hasn't ended badly", () => {
  for (const state of ["queued", "running", "succeeded"] as const) expect(opNotice(archive(state))).toBeNull();
});

afterEach(() => setLocale("en", en));

it("says it in the user's language, the server's reason too", () => {
  setLocale("es", es);
  const refused = { ...archive("failed"), lastErrorI18n: { key: "errors.opResolved" } } as OpInfo;
  expect(opNotice(refused)).toEqual({ tone: "error", title: "No se pudo completar: Archivar 3 mensajes", description: "Esa acción ya se resolvió." });
});
