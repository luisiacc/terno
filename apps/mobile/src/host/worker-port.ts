import { createIncomingProcessor, INCOMING_IDLE_RETIRE_MS, type IncomingProcessor } from "@terno/mail/incoming-processing";
import type { BodyPreparationFactory } from "@terno/store";
import type { SignerPort } from "@terno/sync/ml-dsa-worker";
import { copied } from "../../worker/copy";

/** the phone's worker bundles (worker/, built into worker-bundles.ts) */
export type WorkerBundle = "incoming" | "prepare" | "signing";

/** a worker runtime with its bundle evaluated: messages in, and the replies to `reply` given when it was opened */
export interface WorkerChannel {
  post(value: unknown): void;
  /**
   * Done with it: nothing more is posted or heard. The runtime holds the reply's function, and through it whatever owns
   * the channel, the runtime included, so it could never be collected; closing cuts that (Astra's review of step 5, 1).
   */
  close(): void;
}

/**
 * Opens a worker runtime for a bundle (host/worklets.ts on the device; a Node context in the tests). Replies come later,
 * never during `post`; `{ fault: true }` says the runtime can't go on (its bundle didn't evaluate, or a call into it or
 * a reply out of it failed), and nothing it was asked will be answered.
 */
export type OpenWorker = (bundle: WorkerBundle, reply: (value: unknown) => void) => WorkerChannel;

const isFault = (value: unknown) => (value as { fault?: unknown } | null)?.fault === true;

/**
 * Plan 376 step 5: the incoming processor (Gmail's, Graph's and IMAP's parse) on a worker runtime. A runtime can't be
 * stopped mid-call, so each of the processor's workers is a runtime of its own: ending one (a job's timeout, a rest after
 * `INCOMING_IDLE_RETIRE_MS`) leaves it to finish its bounded parse unheard, and the next job opens another.
 */
export function phoneIncomingProcessor(open: OpenWorker): IncomingProcessor {
  return createIncomingProcessor(
    (events) => {
      let ended = false;
      const channel = open("incoming", (value) => {
        if (ended) return;
        if (isFault(value)) events.fault();
        else events.message(value);
      });
      return {
        postMessage: (request) => {
          if (!ended) channel.post(copied(request));
        },
        terminate: () => {
          ended = true;
          channel.close();
        },
      };
    },
    { idleRetireMs: INCOMING_IDLE_RETIRE_MS },
  );
}

/**
 * Body preparation (a long body's words for search) on one runtime for the app's life. The store asks for a worker per
 * body and ends it after; here that's a session on the runtime, and ending it drops only that session's state. A runtime
 * that faults fails its sessions, and the next body opens a new one.
 */
export function phoneBodyPreparation(open: OpenWorker): BodyPreparationFactory {
  type Session = { message(value: unknown): void; failure(): void; channel: WorkerChannel };
  const sessions = new Map<number, Session>();
  let channel: WorkerChannel | null = null;
  let next = 1;
  const opened = (): WorkerChannel => {
    const mine: WorkerChannel = open("prepare", (value) => {
      if (isFault(value)) {
        if (channel === mine) channel = null;
        mine.close();
        for (const [id, session] of sessions) {
          if (session.channel !== mine) continue;
          sessions.delete(id);
          session.failure();
        }
        return;
      }
      const { session, data } = value as { session: number; data: unknown };
      const owner = sessions.get(session);
      if (owner?.channel === mine) owner.message(data);
    });
    return mine;
  };
  return (message, failure) => {
    const id = next++;
    const mine = (channel ??= opened());
    sessions.set(id, { message, failure, channel: mine });
    return {
      post: (value) => {
        if (sessions.has(id)) mine.post({ session: id, data: copied(value) });
      },
      async terminate() {
        if (sessions.delete(id)) mine.post({ session: id, close: true });
      },
    };
  };
}

/**
 * ML-DSA-65 signing on a runtime of its own (`BackendCoreOptions.signingWorker`, made by the keyring once a run, and
 * again after a fault). A key's seed and a signature's randomness are wiped once sent: the copy that crossed is the
 * runtime's (worklets serializes a call's arguments before `scheduleOnRuntime` returns).
 */
export function phoneSigningWorker(open: OpenWorker): () => SignerPort {
  return () => {
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const channel = open("signing", (data) => {
      for (const listener of listeners) listener({ data });
      // a stopped runtime is let go; the keyring makes another
      if (isFault(data)) channel.close();
    });
    return {
      postMessage(value) {
        const sent = copied(value) as { seed?: Uint8Array; entropy?: Uint8Array };
        try {
          channel.post(sent);
        } finally {
          for (const request of [value as typeof sent, sent]) {
            request.seed?.fill(0);
            request.entropy?.fill(0);
          }
        }
      },
      addEventListener: (_type, listener) => void listeners.push(listener),
    };
  };
}
