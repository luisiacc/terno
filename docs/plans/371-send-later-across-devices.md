# Plan 371: Send later, kept by every device

## The request

Owner, plan 370 (2026-12-10): "another device send it on time, whoever goes first, lets correctly coordinate this." Plan 370's decision 4: "a scheduled send goes out on time from whichever of the person's devices gets there first, coordinated so it goes once and only once. Without Pro (no linked devices) the phone sends on its next wake."

## What exists

**Send later is local.** A scheduled send is a row in `scheduled_sends`, kept beside its draft (`packages/db/src/scheduled.ts`). `ScheduledSends` (`packages/backend/src/scheduled.ts`) fires it:

- from one timer;
- on start;
- on a wake.

The send is fenced in one transaction (`queueComposeSend`): the time and the draft's revision unchanged, the Message-ID minted, the Sent copy written, the draft and the row gone, an `ops` send queued. A permanent failure gives the draft back (`drafts {reason:"scheduled"}`). An edit to the draft unschedules it.

**Devices of one Terno account share sealed records** (plans 320, 321, 348) through the account's Durable Object:

- AES-GCM under the account's key;
- 128 KB each;
- pulled only by devices that hold the mail account (`holds`);
- the newest HLC wins.

Drafts and scheduled sends aren't among them.

**The AI call cache's lease is at-least-once.** A lapsed lease is taken again, which is right for an AI job and wrong for a send. Plan 321's forward homes are at-most-once, but on hour scales.

## Design

### 1. A shared scheduled send (`sched` records)

When a device schedules a send on an account its Terno devices share, it also writes a `sched` record under that account's `holds`. A device without Pro, or not paired, schedules locally as today.

The record's id is the draft's sync id, a random id kept on the row. It carries:

- `sendAt`;
- the device that scheduled it;
- a **revision** (counting up);
- the exact `compose.send` parameters, with the **Message-ID minted at schedule time**, so every device would send the same message.

**Attachments.** They travel as sealed chunks under the same record family, as `sigImage` already does, up to a total of **4 MB** for the message. A send with more stays on the device that scheduled it, and the composer says so under the time: "Sends from this Mac."

**Changes.** Editing, cancelling or rescheduling writes a newer revision or a tombstone; the existing rule, that an edit unschedules, writes the tombstone.

**Undo send's hold never syncs.** It's seconds long and belongs to the device that held it.

### 2. A claim on the account's server (`sends/claim`)

The Durable Object keeps one small row per shared send: `id`, `revision`, `sendAt` and its state. The state moves only forward:

```
scheduled ──claim──▶ claimed(install, at) ──report──▶ sent(messageId) | givenBack(reason)
                              │
                              └── no report in 10 minutes ──▶ unknown
```

- **A claim is granted only** at or after `sendAt` on the server's clock, for the newest revision, to a device that's one of the account's.
- **The device that holds the claim** queues the send locally inside its own fence (the shared record turned into a local scheduled row), then reports `sent` with the Message-ID once the ops worker sent it, or `givenBack` with why.
- **A claim is never granted twice.** A device that dies holding one leaves it `unknown`. Every device then says "This message may not have been sent", and the device that scheduled it checks Sent for the Message-ID and says which. **At most once**: never a double send, never a silent loss.
- **When it fires.** Each device keeps its own timer for every shared send it holds. Whoever is awake first at `sendAt` claims it; the others' claims are refused with `taken` and they drop their copy when the record's tombstone arrives. Nothing new runs on the server's alarm: the claim needs no timer there.

### 3. Each device

- **The sender's fence.** Gmail's send rules (`assertGmailSendable`) and the size check run again on the device that claimed. Their refusal is `givenBack`, and the draft is given back on the device that scheduled it.
- **The phone.** It fires on start, on a wake, and in Stage 5's background refresh. A send that comes due while every device sleeps goes out on the first wake, as now.
- **The composer and Scheduled list** say where it sends from only when it's tied to one device. Otherwise there's nothing new to read.

## Tests

- **Durable Object:**
  - a claim before `sendAt` is refused, and so is one for an older revision;
  - a second claim is refused (`taken`);
  - a claim lapsed without a report becomes `unknown` and is never granted again;
  - a report from a device that didn't claim is refused.
- **Backend:**
  - two engines on one account, both awake at `sendAt`: exactly one sends; the other drops its copy;
  - an edit after scheduling makes a tombstone, and the other device's copy is gone;
  - the claimer killed between claim and report: `unknown` on both, never resent;
  - attachments over 4 MB stay local and say so;
  - without Pro, nothing is published.
- **Perf:** a shared send costs one record write when scheduled, and one claim when due.

## Privacy

The message's text and attachments reach the person's other devices sealed end to end. The server sees only sizes in 64-byte steps, the time and the state. This is plan 97's "the user's own devices".

## Out of scope

- Undo send across devices.
- Attachments over 4 MB.
- A send scheduled on an account only one device holds: it's local, as today.
