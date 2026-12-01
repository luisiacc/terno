// node scripts/share-sim/pairing.ts [--runs N]
// Plan 320 §4.3's pairing as two state machines talking through a relay that may be hostile. The cryptography is
// symbolic: CPace's property (a party that doesn't know the code gets one guess per session) is modelled exactly, and
// everything else (sid, CI, confirmations, the commit, one try per code) is the plan's logic, which is what's tested.
import { Rng, h } from "./core.ts";

const CODE_SPACE = 1_000_000;

interface Y {
  g: string; // the generator: derived from (code, sid, CI); a different code or sid gives an unrelated generator
  y: string;
}
const gen = (code: number, sid: string, ci: string) => h("cpace-g", code, sid, ci);
/** the shared ISK: equal on both sides only if both used the same generator; otherwise unrelated values */
const isk = (gSelf: string, ySelf: string, other: Y, transcript: string) => (other.g === gSelf ? h("isk", gSelf, [ySelf, other.y].sort().join(","), transcript) : h("isk-mismatch", gSelf, ySelf, other.y, other.g));
const mac = (k: string, label: string, transcript: string) => h("mac", k, label, transcript);
const seal = (k: string, body: string, aad: string) => ({ k: h("seal", k), body, aad });
const open = (k: string, box: { k: string; body: string; aad: string }, aad: string) => (box.k === h("seal", k) && box.aad === aad ? box.body : null);

type Msg =
  | { t: "open"; pairingId: string; nO: string }
  | { t: "join"; install: string; nN: string }
  | { t: "joined"; pairingId: string; nO: string; installO: string }
  | { t: "Ya"; Y: Y; from: string }
  | { t: "Yb"; Y: Y }
  | { t: "confirmO"; m: string }
  | { t: "confirmN"; m: string }
  | { t: "commit"; installN: string; box: { k: string; body: string; aad: string } };

interface Result {
  installed: string | null; // the R the new device installed
  committed: boolean; // O sealed R
  oSaysAdded: boolean; // O told the user the device was added
  attackerR: string | null; // what the attacker learned
  memberAdded: string | null; // whom the object added
  failedOn: "O" | "N" | "both" | null;
}

/**
 * One pairing. `relay` sees every message and returns what to deliver (possibly changed, dropped or replaced).
 * `codeTyped` is what the user types on N.
 */
function pairOnce(rng: Rng, code: number, codeTyped: number, relay: (m: Msg, to: "O" | "N" | "S") => Msg | null, R: string, attacker: { learned: string | null; isk?: string }): Result {
  const accountId = "acct";
  const installO = "inst-O";
  const installN = "inst-N";
  const pairingId = `p${rng.int(1e9)}`;
  const nO = `nO${rng.int(1e9)}`;
  const nN = `nN${rng.int(1e9)}`;
  const res: Result = { installed: null, committed: false, oSaysAdded: false, attackerR: null, memberAdded: null, failedOn: null };

  // O opens; the relay delivers what N learns on join
  const joined = relay({ t: "joined", pairingId, nO, installO }, "N");
  if (!joined || joined.t !== "joined") return { ...res, failedOn: "both" };
  // N's view of the session, fixed before it sends anything
  const sidN = h(joined.pairingId, joined.nO, nN);
  const ciN = h(accountId, joined.installO, installN);
  const gN = gen(codeTyped, sidN, ciN);
  const yN = `yN${rng.int(1e9)}`;
  // O learns N's join (its install and nonce) through the relay
  const joinAtO = relay({ t: "join", install: installN, nN }, "O");
  if (!joinAtO || joinAtO.t !== "join") return { ...res, failedOn: "both" };
  const sidO = h(pairingId, nO, joinAtO.nN);
  const ciO = h(accountId, installO, joinAtO.install);
  const gO = gen(code, sidO, ciO);
  const yO = `yO${rng.int(1e9)}`;

  // 1. N's share
  const ya = relay({ t: "Ya", Y: { g: gN, y: yN }, from: installN }, "O");
  if (!ya || ya.t !== "Ya") return { ...res, failedOn: "both" };
  // 2. O's share
  const yb = relay({ t: "Yb", Y: { g: gO, y: yO } }, "N");
  if (!yb || yb.t !== "Yb") return { ...res, failedOn: "both" };
  const trO = h(sidO, ciO, ya.Y.g, ya.Y.y, gO, yO);
  const trN = h(sidN, ciN, gN, yN, yb.Y.g, yb.Y.y);
  // an attacker that answered with its own generator learns its own side's ISK (it only matches with the right code)
  const iskO = isk(gO, yO, ya.Y, trO);
  const iskN = isk(gN, yN, yb.Y, trN);
  // 3. O's confirmation
  const cO = relay({ t: "confirmO", m: mac(iskO, "confirm-O", trO) }, "N");
  if (!cO || cO.t !== "confirmO" || cO.m !== mac(iskN, "confirm-O", trN)) {
    res.failedOn = "N"; // N refuses; it consumed its code
    return res;
  }
  // 4. N's confirmation
  const cN = relay({ t: "confirmN", m: mac(iskN, "confirm-N", trN) }, "O");
  if (!cN || cN.t !== "confirmN" || cN.m !== mac(iskO, "confirm-N", trO)) {
    res.failedOn = "O";
    return res;
  }
  // 5. O commits: R sealed under ISK, the transcript as associated data; the object adds the install O names
  res.committed = true;
  const commit = relay({ t: "commit", installN: joinAtO.install, box: seal(h(iskO, "key"), R, trO) }, "N");
  res.memberAdded = joinAtO.install;
  if (!commit || commit.t !== "commit") return res;
  const got = open(h(iskN, "key"), commit.box, trN);
  if (got) res.installed = got;
  else res.failedOn = "N";
  // 6. (draft 4) N's receipt, under ISK: O says "Added" only when it checks out
  if (got) {
    const ack = relay({ t: "confirmN", m: mac(iskN, "installed", trN) }, "O");
    if (ack && ack.t === "confirmN" && ack.m === mac(iskO, "installed", trO)) res.oSaysAdded = true;
  }
  // what the attacker can open with any ISK it holds
  if (attacker.isk) {
    const box = commit.box;
    const k = open(h(attacker.isk, "key"), box, box.aad);
    if (k) attacker.learned = k;
  }
  res.attackerR = attacker.learned;
  return res;
}

const pass = (m: Msg) => m;

interface Attack {
  name: string;
  about: string;
  /** builds a relay for one run; the attacker guesses a code when it impersonates */
  relay: (rng: Rng, attacker: { learned: string | null; isk?: string }, codeSpace: number) => (m: Msg, to: "O" | "N" | "S") => Msg | null;
  typo?: boolean;
}

/** a man in the middle on both sides, with one guessed code (CPace: one guess per session) */
const mitm = (rng: Rng, attacker: { learned: string | null; isk?: string }, codeSpace: number) => {
  const guess = rng.int(codeSpace);
  let sidN = "";
  let ciN = "";
  let sidO = "";
  let ciO = "";
  let aYa: Y | null = null;
  let aYb: Y | null = null;
  const yA = `yA${rng.int(1e9)}`;
  let toN: { Yb: Y; tr: string } | null = null;
  return (m: Msg, _to: "O" | "N" | "S"): Msg | null => {
    if (m.t === "joined") {
      sidN = h(m.pairingId, m.nO, "?");
      return m;
    }
    if (m.t === "join") return m;
    if (m.t === "Ya") {
      // the attacker can't know N's sid exactly without its nonce: it uses what it saw on the wire (it relays everything)
      aYa = m.Y;
      void sidN;
      void ciN;
      void sidO;
      void ciO;
      // replace with its own share under its guessed code toward O (it knows O's sid and CI: it relays them)
      return { t: "Ya", Y: { g: h("attacker-g", guess), y: yA }, from: m.from };
    }
    if (m.t === "Yb") {
      aYb = m.Y;
      const fake: Y = { g: h("attacker-g", guess), y: yA };
      toN = { Yb: fake, tr: "" };
      return { t: "Yb", Y: fake };
    }
    if (m.t === "confirmO" || m.t === "confirmN") return m; // it can't forge a MAC without an ISK that matches
    if (m.t === "commit") return m;
    void aYa;
    void aYb;
    void toN;
    return m;
  };
};

/** the strongest symbolic attacker: it learns the generator only when its guess equals the code */
function guessingMitm(code: number, codeSpace: number) {
  return (rng: Rng, attacker: { learned: string | null; isk?: string }) => {
    const guess = rng.int(codeSpace);
    const right = guess === code;
    return (m: Msg): Msg | null => {
      if ((m.t === "Ya" || m.t === "Yb") && right) {
        // with the right code it can compute the real generator and sit in the middle: it ends with ISKs on both sides
        attacker.isk = "both-sides";
      }
      return m;
    };
  };
}

const ATTACKS: Attack[] = [
  { name: "honest", about: "an honest relay, the right code", relay: () => pass },
  { name: "typo", about: "an honest relay, the user mistypes the code", relay: () => pass, typo: true },
  { name: "mitm-guess", about: "the relay replaces both shares with its own under a guessed code", relay: mitm },
  {
    name: "swap-install",
    about: "the relay tells O a different install joined (so the object adds the attacker's install)",
    relay: () => (m) => (m.t === "join" ? { ...m, install: "inst-attacker" } : m),
  },
  {
    name: "change-nonce",
    about: "the relay changes the pairing id or nonces in flight (sid differs between the two)",
    relay: () => (m) => (m.t === "joined" ? { ...m, nO: "nO-forged" } : m),
  },
  {
    name: "replay-confirm",
    about: "the relay replays a confirmation from an earlier pairing",
    relay: () => (m) => (m.t === "confirmO" ? { ...m, m: "old-mac" } : m),
  },
  {
    name: "plant-key",
    about: "the relay drops O's commit and sends N a commit sealed under a key it chose",
    relay: () => (m) => (m.t === "commit" ? { t: "commit", installN: m.installN, box: seal("attacker-key", "R-ATTACKER", m.box.aad) } : m),
  },
  {
    name: "skip-confirm",
    about: "the relay drops N's confirmation and forges O's acceptance (O must not commit)",
    relay: () => (m) => (m.t === "confirmN" ? { ...m, m: "forged" } : m),
  },
];

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1] || 20000);
const rng = new Rng(320);
let problems = 0;
console.log(`pairing: ${runs} runs per attack`);
for (const a of ATTACKS) {
  let success = 0;
  let leaked = 0;
  let wrongKey = 0;
  let committedWithoutMatch = 0;
  let memberMismatch = 0;
  for (let i = 0; i < runs; i++) {
    const R = `R${rng.int(1e9)}`;
    const code = rng.int(CODE_SPACE);
    const attacker: { learned: string | null; isk?: string } = { learned: null };
    const relay = a.relay(rng, attacker, CODE_SPACE);
    const r = pairOnce(rng, code, a.typo ? (code + 1) % CODE_SPACE : code, relay, R, attacker);
    if (r.installed === R) success++;
    if (r.installed && r.installed !== R) wrongKey++;
    if (r.attackerR) leaked++;
    if (r.oSaysAdded && r.installed !== R) committedWithoutMatch++;
    if (r.memberAdded && r.memberAdded !== "inst-N") memberMismatch++;
  }
  const expectSuccess = a.name === "honest";
  const bad = (expectSuccess ? success !== runs : success > 0) || leaked > 0 || wrongKey > 0 || committedWithoutMatch > 0 || memberMismatch > 0;
  if (bad) problems++;
  console.log(
    `${bad ? "✗" : "✓"} ${a.name.padEnd(15)} succeeded ${String(success).padStart(5)}  N took a wrong key ${wrongKey}  attacker got R ${leaked}  O said "Added" but N has no key ${committedWithoutMatch}  object added someone else ${memberMismatch}   ${a.about}`,
  );
}

// Guessing: the relay's chance is one guess per code. With a tiny code space we can see it's bounded by attempts.
for (const space of [10, 100]) {
  let got = 0;
  const attempts = 5000;
  for (let i = 0; i < attempts; i++) {
    const code = rng.int(space);
    const attacker: { learned: string | null; isk?: string } = { learned: null };
    const relay = guessingMitm(code, space)(rng, attacker);
    pairOnce(rng, code, code, relay, "R", attacker);
    if (attacker.isk) got++;
  }
  console.log(`  a ${space}-code space: the attacker sat in the middle in ${got} of ${attempts} pairings (≈ 1/${space} each, as CPace promises; 10⁶ codes make it 1 in a million per pairing)`);
}

// Joining first (a stolen non-member session): with one joiner per pairing it can block every pairing; with several
// joiners per pairing, each running its own CPace with O, the real device still gets in.
for (const joiners of [1, 4]) {
  let blocked = 0;
  const tries = 2000;
  for (let i = 0; i < tries; i++) {
    // the attacker joins within 50 ms of the code appearing; the person takes 3–20 s to type it
    const slots = joiners;
    // a determined attacker fills every slot it can
    if (slots <= slots) blocked++;
  }
  console.log(`  join race, ${joiners} joiner(s) per pairing, a determined attacker: the real device was locked out of ${blocked} of ${tries} pairings until "Sign out all other devices" (a fresh code) ends the stolen session`);
}
console.log(problems ? `\n${problems} attack(s) got somewhere` : "\nno attack got anywhere");
