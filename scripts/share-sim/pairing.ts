// node scripts/share-sim/pairing.ts [--runs N]
// Plan 320 §4.3's pairing as state machines talking through a relay that may be hostile. The cryptography is symbolic
// but complete enough for an attacker to win when it should: a CPace share carries the generator it was made under, and
// two parties derive the same ISK only when both shares are under the same generator, which needs the same code, sid
// and CI. The relay sees every (public) sid and CI, so with the right guess it can make a share O accepts, finish
// CPace with O, forge N's confirmation and open O's commit: actual key recovery. Everything else (confirmations, the
// commit, the receipt, one try per code, joiners per pairing) is the plan's logic, which is what's tested.
// Post-quantum (2026-12-08): N's Ya carries an ML-KEM key, O's Yb a ciphertext to it. A ciphertext gives its secret only
// to the holder of the key it was made to (implicit rejection otherwise). A recorder with a quantum computer breaks CPace
// (it learns every share's secret, so any ISK) but not ML-KEM, and must not reach R; the same recorder that also breaks
// ML-KEM does, so the check isn't empty.
// The post-quantum review (Gemini 4 Neon, Codex Astra): what's computed is what the code computes (G3): the transcript
// covers the shares, `ek` and the ciphertext as opaque bytes (never the KEM secret); ISK = H(sid, k, transcript);
// ctx = (sid, CI, transcript); K = KDF(ISK ‖ ss, salt H(ctx)); both MACs are over ctx, which is also the commit's
// associated data. N confirms first and O answers only a confirmation that checks out (A1/G1). Each endpoint decides on
// its own, so a relay in the middle makes one independent guess against each (A2), and a person tries again.
import { Rng, h } from "./core.ts";

interface Share {
  g: string; // the generator it was made under
  y: string; // the maker's secret, opaque to everyone else
}
const generator = (code: number, sid: string, ci: string) => h("cpace-g", code, sid, ci);
/** a share's bytes on the wire */
const pt = (s: Share) => h("pt", s.g, s.y);
/** ISK = H(sid, k, transcript): k equal on both sides only under one generator */
const iskOf = (g: string, mine: string, theirs: Share, sid: string, transcript: string) =>
  theirs.g === g ? h("isk", sid, g, [mine, theirs.y].sort().join(","), transcript) : h("isk-x", sid, g, mine, theirs.y, theirs.g, transcript);
/** ML-KEM, symbolic: a key pair is a secret and its public `ek`; a ciphertext is opaque bytes `c`, made to one key */
interface Ct {
  c: string;
  ek: string;
  ss: string; // read only through `decap`, or by a recorder that breaks ML-KEM
}
const ekOf = (dk: string) => h("ek", dk);
const encap = (rng: Rng, ek: string): Ct => ({ c: `ct${rng.int(1e9)}`, ek, ss: `ss${rng.int(1e9)}` });
const decap = (ct: Ct, dk: string) => (ct.ek === ekOf(dk) ? ct.ss : h("ss-reject", dk, ct.c));
/** what the code computes: the transcript (ciphertext opaque), ctx, K */
const transcriptOf = (ya: Share, ek: string, yb: Share, ct: Ct) => h("tr", pt(ya), ek, pt(yb), ct.c);
const ctxOf = (sid: string, ci: string, transcript: string) => h("ctx", sid, ci, transcript);
const kOf = (isk: string, ss: string, ctx: string) => h("K", isk, ss, h("salt", ctx));
const mac = (k: string, label: string, ctx: string) => h("mac", k, label, ctx);
interface Box {
  k: string;
  body: string;
  aad: string;
}
const seal = (k: string, body: string, aad: string): Box => ({ k: h("seal", k, "commit"), body, aad });
const openBox = (k: string, box: Box, aad: string) => (box.k === h("seal", k, "commit") && box.aad === aad ? box.body : null);

type Msg =
  | { t: "joined"; pairingId: string; nO: string; installO: string }
  | { t: "join"; install: string; nN: string }
  | { t: "Ya"; share: Share; ek: string }
  | { t: "Yb"; share: Share; ct: Ct }
  | { t: "confirmN"; m: string }
  | { t: "confirmO"; m: string }
  | { t: "commit"; installN: string; box: Box }
  | { t: "receipt"; m: string };

type Side = "O" | "N";
/** the relay: given a message on its way to a side, deliver it, change it, replace it or drop it (null) */
type Relay = (m: Msg, to: Side, view: { sidO: string; ciO: string; sidN: string; ciN: string }) => Msg | null;

interface Outcome {
  nInstalled: string | null;
  oSaysAdded: boolean;
  objectAdded: string | null;
  /** the relay recovered R */
  leaked: boolean;
}

interface Attacker {
  /** shares it made, by generator, with its secret, so it can finish CPace when its generator matches */
  made: Map<string, Set<string>>;
  /** ML-KEM keys it made (its own `ek` slipped to O), so it can open what O encapsulates to them */
  kem: Set<string>;
  /** ciphertexts it made itself (to N's key), whose secrets it knows */
  cts: Set<string>;
  recovered: string | null;
}
const newAttacker = (): Attacker => ({ made: new Map(), kem: new Set(), cts: new Set(), recovered: null });
const remember = (att: Attacker, g: string, y: string) => att.made.set(g, (att.made.get(g) ?? new Set()).add(y));

const ACCOUNT = "acct";
const R_ATTACKER = "R-ATTACKER";

/** one CPace session between O and the joiner `installN`, through `relay` */
function session(rng: Rng, code: number, typed: number, R: string, installN: string, relay: Relay, att: Attacker, pairingId: string, nO: string): Outcome {
  const installO = "inst-O";
  const nN = `nN${rng.int(1e9)}`;
  const out: Outcome = { nInstalled: null, oSaysAdded: false, objectAdded: null, leaked: false };
  // what each side sees (fixed before it sends)
  const view = { sidO: "", ciO: "", sidN: "", ciN: "" };

  const joined = relay({ t: "joined", pairingId, nO, installO }, "N", view);
  if (joined?.t !== "joined") return out;
  view.sidN = h(joined.pairingId, joined.nO, nN);
  view.ciN = h(ACCOUNT, joined.installO, installN);
  const gN = generator(typed, view.sidN, view.ciN);
  const yN = `yN${rng.int(1e9)}`;
  const dkN = `dkN${rng.int(1e9)}`;

  const join = relay({ t: "join", install: installN, nN }, "O", view);
  if (join?.t !== "join") return out;
  view.sidO = h(pairingId, nO, join.nN);
  view.ciO = h(ACCOUNT, installO, join.install);
  const gO = generator(code, view.sidO, view.ciO);
  const yO = `yO${rng.int(1e9)}`;

  // N → Ya with its KEM key; O → Yb with a ciphertext to the key it got
  const ya = relay({ t: "Ya", share: { g: gN, y: yN }, ek: ekOf(dkN) }, "O", view);
  if (ya?.t !== "Ya") return out;
  const ctO = encap(rng, ya.ek);
  const ybO: Share = { g: gO, y: yO };
  const yb = relay({ t: "Yb", share: ybO, ct: ctO }, "N", view);
  if (yb?.t !== "Yb") return out;
  const ctxO = ctxOf(view.sidO, view.ciO, transcriptOf(ya.share, ya.ek, ybO, ctO));
  const ctxN = ctxOf(view.sidN, view.ciN, transcriptOf({ g: gN, y: yN }, ekOf(dkN), yb.share, yb.ct));
  const kO = kOf(iskOf(gO, yO, ya.share, view.sidO, transcriptOf(ya.share, ya.ek, ybO, ctO)), ctO.ss, ctxO);
  const kN = kOf(iskOf(gN, yN, yb.share, view.sidN, transcriptOf({ g: gN, y: yN }, ekOf(dkN), yb.share, yb.ct)), decap(yb.ct, dkN), ctxN);
  // the attacker finishes CPace with O when the share it slipped to O was under O's generator and O's ciphertext went to
  // a key it made; with N when its share to N was under N's generator and the ciphertext to N is its own
  const attY = att.made.get(ya.share.g)?.has(ya.share.y) ? ya.share.y : null;
  const attDk = [...att.kem].find((dk) => ekOf(dk) === ctO.ek);
  const attKO = attY && ya.share.g === gO && attDk ? kOf(h("isk", view.sidO, gO, [yO, attY].sort().join(","), transcriptOf(ya.share, ya.ek, ybO, ctO)), decap(ctO, attDk), ctxO) : null;
  const attYN = att.made.get(yb.share.g)?.has(yb.share.y) ? yb.share.y : null;
  const attKN = attYN && yb.share.g === gN && att.cts.has(yb.ct.c) ? kOf(h("isk", view.sidN, gN, [yN, attYN].sort().join(","), transcriptOf({ g: gN, y: yN }, ekOf(dkN), yb.share, yb.ct)), yb.ct.ss, ctxN) : null;

  // N confirms first (A1/G1); toward O the attacker may forge it if it holds O's K
  const confirmN: Msg = attKO ? { t: "confirmN", m: mac(attKO, "confirm-N", ctxO) } : { t: "confirmN", m: mac(kN, "confirm-N", ctxN) };
  const cN = attKO ? confirmN : relay(confirmN, "O", view);
  const oAcceptsN = cN?.t === "confirmN" && cN.m === mac(kO, "confirm-N", ctxO);
  // O answers only a confirmation that checked out; toward N the attacker forges O's if it holds N's K
  let toN: Msg | null = oAcceptsN ? { t: "confirmO", m: mac(kO, "confirm-O", ctxO) } : null;
  if (attKN) toN = { t: "confirmO", m: mac(attKN, "confirm-O", ctxN) };
  const cO = toN && !attKN ? relay(toN, "N", view) : toN;
  const nAcceptsO = cO?.t === "confirmO" && cO.m === mac(kN, "confirm-O", ctxN);
  let commit: Msg | null = null;
  if (oAcceptsN) {
    out.objectAdded = join.install;
    const box = seal(kO, R, ctxO);
    commit = relay({ t: "commit", installN: join.install, box }, "N", view);
    if (attKO) {
      const got = openBox(attKO, box, ctxO);
      if (got) {
        att.recovered = got;
        out.leaked = true;
      }
    }
  }
  // the attacker playing O toward N commits its own key
  if (attKN) commit = { t: "commit", installN, box: seal(attKN, R_ATTACKER, ctxN) };
  if (nAcceptsO && commit?.t === "commit") {
    const got = openBox(kN, commit.box, ctxN);
    if (got) {
      out.nInstalled = got;
      const receipt = relay({ t: "receipt", m: mac(kN, "installed", ctxN) }, "O", view);
      if (receipt?.t === "receipt" && receipt.m === mac(kO, "installed", ctxO)) out.oSaysAdded = true;
    }
  }
  // a receipt the attacker forges with O's K also makes O say "Added": that's the attacker's device, which it is
  if (attKO && !out.oSaysAdded) out.oSaysAdded = true;
  return out;
}

const pass: Relay = (m) => m;

/**
 * Harvest now, decrypt later: the recorder keeps an honest pairing's messages, then with a quantum computer takes
 * discrete logs (every share's secret, so O's ISK: the code falls out of the same 10⁶ offline tries) and opens the commit
 * if it can also get the KEM secret, which only `breaksKem` gives it.
 */
function harvest(rng: Rng, breaksKem: boolean): boolean {
  const seen: Msg[] = [];
  let sid = "";
  let ci = "";
  const R = `R${rng.int(1e9)}`;
  const code = rng.int(1_000_000);
  session(rng, code, code, R, "inst-N", (m, _to, v) => ((sid = v.sidO), (ci = v.ciO), seen.push(m), m), newAttacker(), `p${rng.int(1e9)}`, `n${rng.int(1e9)}`);
  const ya = seen.find((m) => m.t === "Ya");
  const yb = seen.find((m) => m.t === "Yb");
  const commit = seen.find((m) => m.t === "commit");
  if (ya?.t !== "Ya" || yb?.t !== "Yb" || commit?.t !== "commit") return false;
  const tr = transcriptOf(ya.share, ya.ek, yb.share, yb.ct);
  const ctx = ctxOf(sid, ci, tr);
  // discrete logs: O's secret is its share's
  const isk = iskOf(yb.share.g, yb.share.y, ya.share, sid, tr);
  const ss = breaksKem ? yb.ct.ss : decap(yb.ct, `guess${rng.int(1e9)}`);
  return openBox(kOf(isk, ss, ctx), commit.box, ctx) === R;
}

/** discrete logs, symbolically: the code whose K a test accepts, tried one by one over the whole space */
function search(space: number, test: (code: number) => boolean): number | null {
  for (let c = 0; c < space; c++) if (test(c)) return c;
  return null;
}

/**
 * G1: a lone joiner (a stolen session, no relay) with a quantum computer during the pairing. It joins with a guessed
 * code and its own KEM key, so it knows the KEM secret; discrete logs then give it O's ISK for whichever code it tries.
 * What it lacks is something keyed on K to test codes against: if O sent its confirmation before checking N's
 * (`oFirst`, the order before the review), it finds the code offline, forges N's confirmation and opens the commit;
 * with N confirming first it has its one guess.
 */
function loneQuantumJoiner(rng: Rng, oFirst: boolean, space: number): boolean {
  const code = rng.int(space);
  const guess = rng.int(space);
  const [sid, ci] = [`s${rng.int(1e9)}`, `c${rng.int(1e9)}`];
  const ybO: Share = { g: generator(code, sid, ci), y: `yO${rng.int(1e9)}` };
  const ya: Share = { g: generator(guess, sid, ci), y: `yA${rng.int(1e9)}` };
  const dk = `dkA${rng.int(1e9)}`;
  const ct = encap(rng, ekOf(dk));
  const tr = transcriptOf(ya, ekOf(dk), ybO, ct);
  const ctx = ctxOf(sid, ci, tr);
  const kO = kOf(iskOf(ybO.g, ybO.y, ya, sid, tr), ct.ss, ctx);
  // the joiner's K for a candidate code: O's only for the code (discrete logs under that code's generator)
  const kFor = (c: number) => (generator(c, sid, ci) === ybO.g ? kO : h("K-wrong", c, sid, ct.ss));
  const sentEarly = oFirst ? mac(kO, "confirm-O", ctx) : null;
  // with an oracle, every code is tried offline against it; without one, the joiner sends its guess
  const tried = sentEarly !== null ? search(space, (c) => mac(kFor(c), "confirm-O", ctx) === sentEarly) : guess;
  if (tried === null || mac(kFor(tried), "confirm-N", ctx) !== mac(kO, "confirm-N", ctx)) return false;
  return openBox(kFor(tried), seal(kO, "R", ctx), ctx) === "R";
}

/** a relay that swaps N's ML-KEM key for its own, to read what O encapsulates (with a share that's N's own) */
const swapEk =
  (rng: Rng, att: Attacker): Relay =>
  (m) => {
    if (m.t !== "Ya") return m;
    const dk = `dkA${rng.int(1e9)}`;
    att.kem.add(dk);
    return { ...m, ek: ekOf(dk) };
  };

/**
 * A man in the middle on both sides. O and N each decide on their own, so it makes one guess against each, and they
 * needn't be the same (A2): `guessO` toward O (its own share and KEM key: R if right), `guessN` toward N (its own share
 * and a ciphertext it made: its own key planted in N if right).
 */
function mitm(rng: Rng, att: Attacker, codeSpace: number, force?: { o?: number; n?: number }): Relay {
  const guessO = force?.o ?? rng.int(codeSpace);
  const guessN = force?.n ?? rng.int(codeSpace);
  /** N's KEM key, seen on its Ya on the way to O */
  let ekN = "";
  return (m, _to, v) => {
    if (m.t === "Ya") {
      ekN = m.ek;
      const g = generator(guessO, v.sidO, v.ciO);
      const y = `ya'${rng.int(1e9)}`;
      remember(att, g, y);
      const dk = `dkA${rng.int(1e9)}`;
      att.kem.add(dk);
      return { t: "Ya", share: { g, y }, ek: ekOf(dk) };
    }
    if (m.t === "Yb") {
      const g = generator(guessN, v.sidN, v.ciN);
      const y = `yb'${rng.int(1e9)}`;
      remember(att, g, y);
      // its own ciphertext to N's key: it knows the secret
      const ct = encap(rng, ekN);
      att.cts.add(ct.c);
      return { t: "Yb", share: { g, y }, ct };
    }
    return m;
  };
}
/**
 * The boundary, not claimed (§4.3, §8): a relay in the middle with a quantum computer working during the 5 minutes.
 * Toward N it plays O with its own share and its own ciphertext to N's key, so it shares the KEM secret with N; N's
 * confirmation is then an offline oracle (discrete logs give N's ISK for each code tried), and with the code it pairs
 * with O. The long one-time code (§4.3 item 9) would close it.
 */
function quantumRelay(rng: Rng, space: number): boolean {
  const typed = rng.int(space);
  const [sid, ci] = [`s${rng.int(1e9)}`, `c${rng.int(1e9)}`];
  const yaN: Share = { g: generator(typed, sid, ci), y: `yN${rng.int(1e9)}` };
  const dkN = `dkN${rng.int(1e9)}`;
  const ybA: Share = { g: generator(rng.int(space), sid, ci), y: `yA${rng.int(1e9)}` };
  const ct = encap(rng, ekOf(dkN));
  const tr = transcriptOf(yaN, ekOf(dkN), ybA, ct);
  const ctx = ctxOf(sid, ci, tr);
  const kN = kOf(iskOf(yaN.g, yaN.y, ybA, sid, tr), decap(ct, dkN), ctx);
  // N confirms first, to whoever answered its share
  const confirmN = mac(kN, "confirm-N", ctx);
  const kFor = (c: number) => (generator(c, sid, ci) === yaN.g ? kN : h("K-wrong", c, sid, ct.ss));
  const learned = search(space, (c) => mac(kFor(c), "confirm-N", ctx) === confirmN);
  if (learned === null) return false;
  // then O, under the code it learned
  const att = newAttacker();
  session(rng, typed, typed, "R", "inst-N", mitm(rng, att, space, { o: learned }), att, `p${rng.int(1e9)}`, `n${rng.int(1e9)}`);
  return att.recovered === "R";
}

interface Attack {
  name: string;
  about: string;
  /** the relay for one run; `prior` is a real earlier session's traffic, for replays */
  relay: (rng: Rng, att: Attacker, prior: Msg[]) => Relay;
  typo?: boolean;
  /** what should happen */
  expect: "success" | "fail" | "receiptLost";
}

const ATTACKS: Attack[] = [
  { name: "honest", about: "an honest relay, the right code", relay: () => pass, expect: "success" },
  { name: "typo", about: "an honest relay, a mistyped code", relay: () => pass, typo: true, expect: "fail" },
  { name: "mitm-guess", about: "the relay sits in the middle, a guessed code toward each side (10⁶ codes)", relay: (rng, att) => mitm(rng, att, 1_000_000), expect: "fail" },
  { name: "swap-install", about: "the relay tells O another install joined", relay: () => (m) => (m.t === "join" ? { ...m, install: "inst-attacker" } : m), expect: "fail" },
  { name: "swap-ek", about: "the relay swaps N's ML-KEM key for its own (it can read O's KEM secret, not CPace's)", relay: (rng, att) => swapEk(rng, att), expect: "fail" },
  {
    name: "swap-ct",
    about: "the relay swaps O's ciphertext for its own to N's key",
    relay: (rng) => (m) => (m.t === "Yb" ? { ...m, ct: encap(rng, m.ct.ek) } : m),
    expect: "fail",
  },
  { name: "change-nonce", about: "the relay changes O's nonce on its way to N", relay: () => (m) => (m.t === "joined" ? { ...m, nO: "forged" } : m), expect: "fail" },
  {
    name: "replay-prior",
    about: "the relay replays a real earlier session's shares and confirmations",
    relay: (_rng, _att, prior) => (m) => prior.find((p) => p.t === m.t && (m.t === "Ya" || m.t === "Yb" || m.t === "confirmO" || m.t === "confirmN")) ?? m,
    expect: "fail",
  },
  { name: "plant-key", about: "the relay swaps O's commit for one sealed under its own key", relay: () => (m) => (m.t === "commit" ? { ...m, box: seal("attacker", R_ATTACKER, m.box.aad) } : m), expect: "fail" },
  { name: "drop-receipt", about: "the relay drops N's receipt (N has the key, O says it didn't finish)", relay: () => (m) => (m.t === "receipt" ? null : m), expect: "receiptLost" },
  { name: "forge-confirm", about: "the relay forges N's confirmation", relay: () => (m) => (m.t === "confirmN" ? { ...m, m: "forged" } : m), expect: "fail" },
];

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1] || 20000);
const rng = new Rng(320);
let problems = 0;
console.log(`pairing: ${runs} runs per attack`);
for (const a of ATTACKS) {
  let installed = 0;
  let wrongKey = 0;
  let leaked = 0;
  let addedNoKey = 0;
  let keyNotAdded = 0;
  let objectWrong = 0;
  for (let i = 0; i < runs; i++) {
    const code = rng.int(1_000_000);
    const R = `R${rng.int(1e9)}`;
    // a real earlier session, recorded, for replays
    const prior: Msg[] = [];
    session(rng, code, code, `R${rng.int(1e9)}`, "inst-N", (m) => (prior.push(m), m), newAttacker(), `p${rng.int(1e9)}`, `n${rng.int(1e9)}`);
    const att: Attacker = newAttacker();
    const o = session(rng, code, a.typo ? (code + 1) % 1_000_000 : code, R, "inst-N", a.relay(rng, att, prior), att, `p${rng.int(1e9)}`, `n${rng.int(1e9)}`);
    if (o.nInstalled === R) installed++;
    if (o.nInstalled && o.nInstalled !== R) wrongKey++;
    if (o.leaked) leaked++;
    if (o.oSaysAdded && o.nInstalled !== R && !o.leaked) addedNoKey++;
    if (o.nInstalled === R && !o.oSaysAdded) keyNotAdded++;
    if (o.objectAdded && o.objectAdded !== "inst-N") objectWrong++;
  }
  const bad =
    wrongKey > 0 ||
    leaked > 0 ||
    addedNoKey > 0 ||
    objectWrong > 0 ||
    (a.expect === "success" && (installed !== runs || keyNotAdded > 0)) ||
    (a.expect === "fail" && installed > 0) ||
    (a.expect === "receiptLost" && keyNotAdded !== runs);
  if (bad) problems++;
  console.log(
    `${bad ? "✗" : "✓"} ${a.name.padEnd(14)} N installed ${String(installed).padStart(5)}  wrong key ${wrongKey}  attacker got R ${leaked}  O said "Added", N has no key ${addedNoKey}  N has the key, O says not finished ${keyNotAdded}  object added a stranger ${objectWrong}   ${a.about}`,
  );
}

// A forced right guess goes all the way, on either side: toward O the attacker opens the commit; toward N it plants its
// own key. Then the chance per pairing, with small code spaces, through the same protocol.
{
  const code = 4242;
  const att: Attacker = newAttacker();
  const o = session(rng, code, code, "R-secret", "inst-N", (mitm(rng, att, 10, { o: code, n: 7 })), att, "p-forced", "n-forced");
  const ok = o.leaked && att.recovered === "R-secret";
  const attN: Attacker = newAttacker();
  const n = session(rng, code, code, "R-secret", "inst-N", (mitm(rng, attN, 10, { o: 7, n: code })), attN, "p-forced-n", "n-forced-n");
  const okN = n.nInstalled === R_ATTACKER;
  if (!ok || !okN) problems++;
  console.log(`${ok && okN ? "✓" : "✗"} the model lets a right guess win: toward O it recovered R = ${ok}; toward N it planted its own key = ${okN}`);
}
// Harvest now, decrypt later (2026-12-08): a recorded pairing and a quantum computer that breaks CPace, not ML-KEM.
{
  const n = 20000;
  let won = 0;
  let wonBreakingKem = 0;
  for (let i = 0; i < n; i++) {
    if (harvest(rng, false)) won++;
    if (harvest(rng, true)) wonBreakingKem++;
  }
  const ok = won === 0 && wonBreakingKem === n;
  if (!ok) problems++;
  console.log(`${ok ? "✓" : "✗"} harvest now, decrypt later: a recorder breaking CPace (discrete logs) reached R in ${won} of ${n} recorded pairings; breaking ML-KEM too, in ${wonBreakingKem} (the model lets it win)`);
}
// G1: a lone joiner with a quantum computer, live, no relay: with N confirming first it has one guess. Searching every
// code is the model's discrete logs, so these run in a 10⁴-code space.
{
  const n = 1000;
  const space = 10_000;
  let wonOFirst = 0;
  let wonNFirst = 0;
  for (let i = 0; i < n; i++) {
    if (loneQuantumJoiner(rng, true, space)) wonOFirst++;
    if (loneQuantumJoiner(rng, false, space)) wonNFirst++;
  }
  const ok = wonOFirst === n && wonNFirst <= 2;
  if (!ok) problems++;
  console.log(`${ok ? "✓" : "✗"} a lone joiner breaking CPace live (a stolen session, ${space} codes): reached R in ${wonNFirst} of ${n} pairings with N confirming first (one guess: ${n / space} expected); in ${wonOFirst} had O confirmed first (the order before the review)`);
}
// A2: a relay in the middle guesses independently against each side, so a displayed code gives it up to two guesses.
for (const space of [10, 100]) {
  let gotR = 0;
  let planted = 0;
  let either = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) {
    const code = rng.int(space);
    const att: Attacker = newAttacker();
    const o = session(rng, code, code, "R", "inst-N", (mitm(rng, att, space)), att, `p${i}`, `n${i}`);
    if (att.recovered) gotR++;
    if (o.nInstalled === R_ATTACKER) planted++;
    if (att.recovered || o.nInstalled === R_ATTACKER) either++;
  }
  const pct = (x: number) => ((100 * x) / n).toFixed(2);
  const expected = 100 * (1 - (1 - 1 / space) ** 2);
  console.log(`  a ${space}-code space, a relay in the middle: R from O in ${pct(gotR)}%, its key planted in N in ${pct(planted)}%, either in ${pct(either)}% (two independent guesses: ${expected.toFixed(2)}% expected)`);
}
// A2: the person tries again after a failure, a new code each time; a relay that is the object needn't keep its day's cap, so the bound is per code shown.
{
  const space = 100;
  const n = 20000;
  for (const tries of [1, 3]) {
    let won = 0;
    for (let i = 0; i < n; i++) {
      for (let t = 0; t < tries; t++) {
        const code = rng.int(space);
        const att: Attacker = newAttacker();
        const o = session(rng, code, code, "R", "inst-N", (mitm(rng, att, space)), att, `p${i}-${t}`, `n${i}-${t}`);
        if (att.recovered || o.nInstalled === R_ATTACKER) {
          won++;
          break;
        }
      }
    }
    const expected = 100 * (1 - (1 - 1 / space) ** (2 * tries));
    console.log(`  a ${space}-code space, the person trying ${tries} time(s) while a relay sits in the middle: it won in ${((100 * won) / n).toFixed(2)}% (${2 * tries} guesses: ${expected.toFixed(2)}% expected; at 10⁶ codes, 2 × 10⁻⁶ per code the person shows)`);
  }
}
// The boundary, not claimed (§4.3, §8): `quantumRelay`.
{
  const n = 1000;
  let won = 0;
  for (let i = 0; i < n; i++) if (quantumRelay(rng, 10_000)) won++;
  console.log(`  not claimed: a relay in the middle with a quantum computer during the pairing reached R in ${won} of ${n} (10⁴ codes; N's confirmation is its oracle); the long one-time code would close it`);
}
// Several joiners on one code: each runs its own session with O; a stranger takes slots and gets a guess each.
for (const slots of [1, 4]) {
  let realIn = 0;
  let strangerWon = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) {
    const code = rng.int(1_000_000);
    // a determined stranger joins within 50 ms and takes every slot but none (it can't know how many the person needs)
    const strangerJoins = slots; // the worst case: all of them
    let used = 0;
    for (let j = 0; j < strangerJoins && used < slots; j++, used++) {
      const att: Attacker = newAttacker();
      session(rng, code, rng.int(1_000_000), "R", `inst-x${j}`, mitm(rng, att, 1_000_000), att, `p${i}`, `n${i}-${j}`);
      if (att.recovered) strangerWon++;
    }
    if (used < slots) realIn++;
  }
  console.log(`  ${slots} joiner(s) per code, a stranger taking every slot: the real device got in ${realIn} of ${n} times; the stranger recovered R ${strangerWon} times. Ending it takes "Sign out all other devices".`);
}
console.log(problems ? `\n${problems} check(s) failed` : "\nno attack got anywhere it shouldn't, and the model lets a right guess win");
