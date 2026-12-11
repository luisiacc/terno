import { devicesAccount, proAccount, type DevicesAccount, type ProAccount } from "@terno/client/pro";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useClient } from "../client-context";
import { useTakeBoot } from "./boot";
import { devicesStore, type DevicesHeld } from "./devices-store";

/**
 * Plan 380 §3: Terno Pro and the account's devices on the phone, over `@terno/client/pro`. The plan lives in the live
 * bootstrap (its event and every answer's plan); the devices' state in `devicesStore`, fed by `useDevicesFeed` once for
 * the open mailbox and refreshed from the server only when My Account opens.
 */
export function usePro(): ProAccount {
  const client = useClient();
  const take = useTakeBoot();
  return useMemo(() => proAccount(client, (plan) => take("plan", plan)), [client, take]);
}

/** the devices' commands; each answer goes to the one store */
export function useDevicesCommands(): DevicesAccount {
  const client = useClient();
  return useMemo(() => devicesAccount(client, (state) => devicesStore.set(client, state)), [client]);
}

/** the devices as this mailbox's engine last said */
export function useDevicesState(): DevicesHeld {
  const client = useClient();
  const held = useSyncExternalStore(devicesStore.subscribe, devicesStore.get);
  return held.client === client ? held : devicesStore.of(client);
}

/** the root's: where this mailbox stands with its devices, with no request, then each `devices` event */
export function useDevicesFeed(): void {
  const client = useClient();
  useEffect(() => {
    let live = true;
    let heard = false;
    const off = client.on("devices", (state) => {
      if (!live) return;
      heard = true;
      devicesStore.set(client, state);
    });
    client.call("devices.current", {}).then(
      // an event heard first is newer
      (state) => live && !heard && devicesStore.set(client, state),
      () => {},
    );
    return () => {
      live = false;
      off();
    };
  }, [client]);
}
