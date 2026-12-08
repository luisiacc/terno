// node scripts/share-sim/pairing.ts [--runs N]
// Plan 320 §4.3's pairing as state machines talking through a relay that may be hostile. The cryptography is symbolic
// but complete enough for an attacker to win when it should: a CPace share carries the generator it was made under, and
// two parties derive the same ISK only when both shares are under the same generator, which needs the same code, sid
// and CI. The relay sees every (public) sid and CI, so with the right guess it can make a share O accepts, finish
// CPace with O, forge N's confirmation and open O's commit: actual key recovery. Everything else (confirmations, the
// commit, the receipt, one try per code, joiners per pairing) is the plan's logic, which is what's tested.
// Post-quantum (2026-12-08): N's Ya carries an ML-KEM key, O's Yb a ciphertext to it, and K = (ISK, the KEM secret)
// keys the confirmations and the commit. A ciphertext gives its secret only to the holder of the key it was made to
// (implicit rejection otherwise). A recorder with a quantum computer breaks CPace (it learns every share's secret, so
// any ISK) but not ML-KEM, and must not reach R; the same recorder that also breaks ML-KEM does, so the check isn't empty.
import { Rng, h } from "./core.ts";

interface Share {
  g: string; // the generator it was made under
  y: string; // the maker's secret, opaque to everyone else
}
const generator = (code: number, sid: string, ci: string) => h("cpace-g", code, sid, ci);
/** ISK from my secret and their share: equal on both sides only under one generator */
const iskOf = (g: string, mine: string, theirs: Share, transcript: string) => (theirs.g === g ? h("isk", g, [mine, theirs.y].sort().join(","), transcript) : h("isk-x", g, mine, theirs.y, theirs.g, transcript));
const mac = (k: string, label: string, transcript: string) => h("mac", k, label, transcript);
/** ML-KEM, symbolic: a key pair is a secret and its public `ek`; a ciphertext names the key it was made to */
interface Ct {
  ek: string;
  ss: string; // read only through `decap`, or by a recorder that breaks ML-KEM
}
const ekOf = (dk: string) => h("ek", dk);
const encap = (rng: Rng, ek: string): Ct => ({ ek, ss: `ss${rng.int(1e9)}` });
const decap = (ct: Ct, dk: string) => (ct.ek === ekOf(dk) ? ct.ss : h("ss-reject", dk, ct.ek, ct.ss));
/** K: ISK and the KEM secret together */
const kOf = (isk: string, ss: string) => h("K", isk, ss);
interface Box {
  k: string;
  body: string;
  aad: string;
}
const seal = (k: string, body: string, aad: string): Box => ({ k: h("seal", k), body, aad });
const openBox = (k: string, box: Box, aad: string) => (box.k === h("seal", k) && box.aad === aad ? box.body : null);

type Msg =
  | { t: "joined"; pairingId: string; nO: string; installO: string }
  | { t: "join"; install: string; nN: string }
  | { t: "Ya"; share: Share; ek: string }
  | { t: "Yb"; share: Share; ct: Ct }
  | { t: "confirmO"; m: string }
  | { t: "confirmN"; m: string }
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
  recovered: string | null;
}
const newAttacker = (): Attacker => ({ made: new Map(), kem: new Set(), recovered: null });

const ACCOUNT = "acct";

/** one CPace session between O and the joiner `installN`, through `relay` */
function session(rng: Rng, code: number, typed: number, R: string, installN: string, relay: Relay, att: Attacker, pairingId: string, nO: string): Outcome {
  const installO = "inst-O";
  const nN = `nN${rng.int(1e9)}`;
  const out: Outcome = { nInstalled: null, oSaysAdded: false, objectAdded: null, leaked: false };
  // what each side sees (fixed before it sends)
  const sidOof = (nNseen: string) => h(pairingId, nO, nNseen);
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
  view.sidO = sidOof(join.nN);
  view.ciO = h(ACCOUNT, installO, join.install);
  const gO = generator(code, view.sidO, view.ciO);
  const yO = `yO${rng.int(1e9)}`;

  const ya = relay({ t: "Ya", share: { g: gN, y: yN }, ek: ekOf(dkN) }, "O", view);
  if (ya?.t !== "Ya") return out;
  const ctO = encap(rng, ya.ek);
  const yb = relay({ t: "Yb", share: { g: gO, y: yO }, ct: ctO }, "N", view);
  if (yb?.t !== "Yb") return out;
  const trO = h(view.sidO, view.ciO, ya.share.g, ya.share.y, ya.ek, gO, yO, ctO.ek, ctO.ss);
  const trN = h(view.sidN, view.ciN, gN, yN, ekOf(dkN), yb.share.g, yb.share.y, yb.ct.ek, yb.ct.ss);
  const iskO = kOf(iskOf(gO, yO, ya.share, trO), ctO.ss);
  const iskN = kOf(iskOf(gN, yN, yb.share, trN), decap(yb.ct, dkN));
  // the attacker finishes CPace with O when the share it slipped to O was under O's generator, and opens O's ciphertext
  // when the key it went to is one the attacker made
  const attSecretO = att.made.get(ya.share.g)?.has(ya.share.y) ? ya.share.y : null;
  const attSs = [...att.kem].find((dk) => ekOf(dk) === ctO.ek);
  const attIskO = attSecretO && ya.share.g === gO ? kOf(h("isk", gO, [yO, attSecretO].sort().join(","), trO), attSs ? decap(ctO, attSs) : h("no-ss")) : null;

  const cO = relay({ t: "confirmO", m: mac(iskO, "confirm-O", trO) }, "N", view);
  const nAcceptsO = cO?.t === "confirmO" && cO.m === mac(iskN, "confirm-O", trN);
  // N sends its confirmation only after O's checks out; the attacker may forge one if it holds O's ISK
  let toO: Msg | null = nAcceptsO ? { t: "confirmN", m: mac(iskN, "confirm-N", trN) } : null;
  if (attIskO) toO = { t: "confirmN", m: mac(attIskO, "confirm-N", trO) };
  const cN = toO ? relay(toO, "O", view) : null;
  if (cN?.t !== "confirmN" || cN.m !== mac(iskO, "confirm-N", trO)) return out; // O never commits
  out.objectAdded = join.install;
  const box = seal(h(iskO, "key"), R, trO);
  const commit = relay({ t: "commit", installN: join.install, box }, "N", view);
  if (attIskO) {
    const got = openBox(h(attIskO, "key"), box, trO);
    if (got) {
      att.recovered = got;
      out.leaked = true;
    }
  }
  if (nAcceptsO && commit?.t === "commit") {
    const got = openBox(h(iskN, "key"), commit.box, trN);
    if (got) {
      out.nInstalled = got;
      const receipt = relay({ t: "receipt", m: mac(iskN, "installed", trN) }, "O", view);
      if (receipt?.t === "receipt" && receipt.m === mac(iskO, "installed", trO)) out.oSaysAdded = true;
    }
  }
  // a receipt the attacker forges with O's ISK also makes O say "Added": that's the attacker's device, which it is
  if (attIskO && !out.oSaysAdded) out.oSaysAdded = true;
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
  const tr = h(sid, ci, ya.share.g, ya.share.y, ya.ek, yb.share.g, yb.share.y, yb.ct.ek, yb.ct.ss);
  // discrete logs: O's secret is its share's
  const isk = iskOf(yb.share.g, yb.share.y, ya.share, tr);
  const ss = breaksKem ? yb.ct.ss : decap(yb.ct, `guess${rng.int(1e9)}`);
  return openBox(h(kOf(isk, ss), "key"), commit.box, tr) === R;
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

/** a man in the middle on both sides, all under one guessed code */
function mitm(rng: Rng, att: Attacker, codeSpace: number, forceRight?: number): Relay {
  const guess = forceRight ?? rng.int(codeSpace);
  return (m, _to, v) => {
    if (m.t === "Ya") {
      // toward O: a share under the generator O would compute with the guessed code, and the attacker's own ML-KEM key
      const g = generator(guess, v.sidO, v.ciO);
      const y = `ya'${rng.int(1e9)}`;
      att.made.set(g, (att.made.get(g) ?? new Set()).add(y));
      const dk = `dkA${rng.int(1e9)}`;
      att.kem.add(dk);
      return { t: "Ya", share: { g, y }, ek: ekOf(dk) };
    }
    if (m.t === "Yb") {
      const g = generator(guess, v.sidN, v.ciN);
      const y = `yb'${rng.int(1e9)}`;
      att.made.set(g, (att.made.get(g) ?? new Set()).add(y));
      return { t: "Yb", share: { g, y }, ct: m.ct };
    }
    return m;
  };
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
  { name: "mitm-guess", about: "the relay sits in the middle under a guessed code (10⁶ codes)", relay: (rng, att) => mitm(rng, att, 1_000_000), expect: "fail" },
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
  { name: "plant-key", about: "the relay swaps O's commit for one sealed under its own key", relay: () => (m) => (m.t === "commit" ? { ...m, box: seal("attacker", "R-ATTACKER", m.box.aad) } : m), expect: "fail" },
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

// A forced right guess goes all the way: the attacker finishes CPace with O and opens the commit. Then the chance per
// pairing, with small code spaces, through the same protocol.
{
  const code = 4242;
  const att: Attacker = newAttacker();
  const o = session(rng, code, code, "R-secret", "inst-N", mitm(rng, att, 10, code), att, "p-forced", "n-forced");
  const ok = o.leaked && att.recovered === "R-secret";
  if (!ok) problems++;
  console.log(`${ok ? "✓" : "✗"} the model lets a right guess win: forced right guess recovered R = ${att.recovered === "R-secret"}`);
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
for (const space of [10, 100]) {
  let won = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) {
    const code = rng.int(space);
    const att: Attacker = newAttacker();
    session(rng, code, code, "R", "inst-N", mitm(rng, att, space), att, `p${i}`, `n${i}`);
    if (att.recovered) won++;
  }
  console.log(`  a ${space}-code space: the attacker recovered R in ${won} of ${n} pairings (${((100 * won) / n).toFixed(2)}%, one guess each: ${(100 / space).toFixed(2)}% expected)`);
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
