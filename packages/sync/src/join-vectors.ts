import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { buildJoinMessage, readJoinMessage } from "@terno/core";
import { joinContext, joinData, joinKey, joinProof, joinPublicKey, openHandover, requestBind, sealHandover, type JoinContext } from "./join";

/**
 * Plan 320 §4.7 item 10, plan 384 §3: the join's canonical vectors (`__vectors__/join-v1.json`) computed from their fixed
 * inputs with nothing of Node's (hex and base64 by hand), so the desktop's tests and a phone's Hermes run the same code and
 * compare with the same file. `checkJoinVectors` names every value that differs; [] means the runtime agrees byte for byte.
 */

export interface JoinVectors {
  about: string;
  inputs: { accountId: string; installO: string; installN: string; address: string; joinId: string; nN: string; nO: string; seed: string; eseed: string; cN: string; m: string; root: string; iv: string; epoch: number; expiresAt: number; date: number };
  outputs: { ek: string; ct: string; ss: string; ctx: string; K: string; proof: string; bindN: string; bindO: string; sealed: string; requestMime: string; answerMime: string };
  parsed: { request: ParsedJoin; answer: ParsedJoin; requestForAnotherAddress: { isJoin: false } };
}
interface ParsedJoin {
  kind: string;
  joinId: string;
  secret: string;
  bind: string;
  expiresAt: number;
  isJoin: true;
}

export const JOIN_VECTORS_ABOUT = "Plan 320 §4.7: joining by signing in. Inputs are hex (strings as UTF-8); messages are base64 of the exact MIME bytes. A client must reproduce every output and parse both messages to the same header fields.";

export const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (i + 1 < b.length ? B64[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? B64[n & 63]! : "=");
  }
  return out;
}
export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (const ch of clean) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out;
}

/** Every output and parse from the inputs, in the file's own shape (the desktop's test writes the file from this) */
export async function computeJoinVectors(inputs: JoinVectors["inputs"]): Promise<JoinVectors> {
  const i = { ...inputs, joinId: fromHex(inputs.joinId), nN: fromHex(inputs.nN), nO: fromHex(inputs.nO), seed: fromHex(inputs.seed), eseed: fromHex(inputs.eseed), cN: fromHex(inputs.cN), m: fromHex(inputs.m), root: fromHex(inputs.root), iv: fromHex(inputs.iv) };
  const ek = joinPublicKey(i.seed);
  const bindN = requestBind(i.accountId, i.installN, i.joinId, i.nN, ek);
  const proof = joinProof(i.cN, i.joinId);
  const sealed = await sealHandover({ accountId: i.accountId, installO: i.installO, installN: i.installN, joinId: i.joinId, epoch: i.epoch, nN: i.nN, nO: i.nO, ek }, { cN: i.cN, bindN, m: i.m, root: i.root, eseed: i.eseed, iv: i.iv });
  const ctx: JoinContext = { accountId: i.accountId, installO: i.installO, installN: i.installN, joinId: i.joinId, epoch: i.epoch, nN: i.nN, nO: i.nO, ek, ct: sealed.ct };
  const ss = ml_kem768_x25519.decapsulate(sealed.ct, i.seed);
  const ctxBytes = joinContext(ctx);
  const k = joinKey(ss.slice(), i.cN, i.m, ctxBytes);
  const message = (kind: "request" | "answer", secret: Uint8Array, bind: Uint8Array, subject: string, body: string) =>
    buildJoinMessage({ address: i.address, kind, joinId: i.joinId, data: joinData(kind, i.joinId, secret, bind, i.expiresAt), subject, body, date: i.date });
  const request = message("request", i.cN, bindN, "Terno: adding a device to your account", "Terno wrote this message to add a device you signed in on to your Terno account.");
  const answer = message("answer", i.m, sealed.bindO, "Terno: añadiendo un dispositivo a tu cuenta", "Terno escribió este mensaje para añadir a tu cuenta de Terno un dispositivo en el que iniciaste sesión.");
  return {
    about: JOIN_VECTORS_ABOUT,
    inputs,
    outputs: { ek: toHex(ek), ct: toHex(sealed.ct), ss: toHex(ss), ctx: toHex(ctxBytes), K: toHex(k), proof: toHex(proof), bindN: toHex(bindN), bindO: toHex(sealed.bindO), sealed: toHex(sealed.sealed), requestMime: toBase64(request), answerMime: toBase64(answer) },
    parsed: {
      request: { kind: "request", joinId: inputs.joinId, secret: inputs.cN, bind: toHex(bindN), expiresAt: inputs.expiresAt, isJoin: true },
      answer: { kind: "answer", joinId: inputs.joinId, secret: inputs.m, bind: toHex(sealed.bindO), expiresAt: inputs.expiresAt, isJoin: true },
      requestForAnotherAddress: { isJoin: false },
    },
  };
}

/** What this runtime gets wrong against the file: computed outputs, both messages parsed, and N opening O's seal; [] when none */
export async function checkJoinVectors(v: JoinVectors): Promise<string[]> {
  const problems: string[] = [];
  const got = await computeJoinVectors(v.inputs);
  for (const [name, want] of Object.entries(v.outputs)) if (got.outputs[name as keyof JoinVectors["outputs"]] !== want) problems.push(`output ${name}`);
  for (const kind of ["request", "answer"] as const) {
    const raw = fromBase64(v.outputs[`${kind}Mime`]);
    const h = readJoinMessage(raw, v.inputs.address);
    const want = v.parsed[kind];
    if (!h || h.kind !== want.kind || toHex(h.joinId) !== want.joinId || toHex(h.secret) !== want.secret || toHex(h.bind) !== want.bind || h.expiresAt !== want.expiresAt) problems.push(`parse ${kind}`);
    if (readJoinMessage(raw, "bob@example.com") !== null) problems.push(`${kind} read for another address`);
  }
  const i = v.inputs;
  const opened = await openHandover(
    { accountId: i.accountId, installO: i.installO, installN: i.installN, joinId: fromHex(i.joinId), epoch: i.epoch, nN: fromHex(i.nN), nO: fromHex(i.nO), ek: fromHex(v.outputs.ek), ct: fromHex(v.outputs.ct) },
    { seed: fromHex(i.seed), cN: fromHex(i.cN), m: fromHex(i.m), bindO: fromHex(v.outputs.bindO), sealed: fromHex(v.outputs.sealed) },
  ).catch(() => null);
  if (!opened || opened.epoch !== i.epoch || toHex(opened.root) !== i.root) problems.push("open the handover");
  return problems;
}
