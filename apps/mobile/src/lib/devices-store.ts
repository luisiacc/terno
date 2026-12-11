import type { DevicesState } from "@terno/core";

/**
 * Plan 380 §3 (Astra's review, 2, 3 and 11): the account's devices as one mailbox's engine last said, held once for every
 * screen (My Account, the code page, the watcher on the main screens), so none of them asks again for what another has.
 * Each holds the client it came from: another mailbox's devices are never shown in this one's. `notMe`: That's not me was
 * answered, so Sign out all other devices is offered until it's done or dismissed.
 */
export interface DevicesHeld {
  client: object | null;
  state: DevicesState | null;
  notMe: boolean;
}

let held: DevicesHeld = { client: null, state: null, notMe: false };
const listeners = new Set<() => void>();
const publish = (next: DevicesHeld) => {
  held = next;
  for (const l of listeners) l();
};

export const devicesStore = {
  get: (): DevicesHeld => held,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** the engine's answer or event, for `client`; another client's starts afresh */
  set(client: object, state: DevicesState): void {
    publish({ client, state, notMe: held.client === client ? held.notMe : false });
  },
  setNotMe(client: object, notMe: boolean): void {
    if (held.client === client) publish({ ...held, notMe });
  },
  /** what `client` may show: nothing of another mailbox's */
  of(client: object): DevicesHeld {
    return held.client === client ? held : { client, state: null, notMe: false };
  },
};
