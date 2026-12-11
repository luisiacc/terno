import { devicesAccount, proAccount, type DevicesAccount, type ProAccount } from "@terno/client/pro";
import type { DevicesState } from "@terno/core";
import { useEffect, useMemo, useState } from "react";
import { useClient } from "../client-context";
import { useTakeBoot } from "./boot";

/**
 * Plan 380 §3: Terno Pro and the account's devices on the phone, over `@terno/client/pro`. The plan lives in the live
 * bootstrap (its event and every answer's plan); the devices' state is read when My Account opens and follows its event.
 */
export function usePro(): ProAccount {
  const client = useClient();
  const take = useTakeBoot();
  return useMemo(() => proAccount(client, (plan) => take("plan", plan)), [client, take]);
}

export function useDevices(): { state: DevicesState | null; devices: DevicesAccount } {
  const client = useClient();
  const [held, setHeld] = useState<{ client: object; state: DevicesState } | null>(null);
  const devices = useMemo(() => devicesAccount(client, (state) => setHeld({ client, state })), [client]);
  useEffect(() => {
    let live = true;
    const off = client.on("devices", (state) => live && setHeld({ client, state }));
    // where it stands with no request, then the server's list (a pull while paired)
    client.call("devices.current", {}).then(
      (state) => live && setHeld((h) => (h?.client === client ? h : { client, state })),
      () => {},
    );
    void devices.read();
    return () => {
      live = false;
      off();
    };
  }, [client, devices]);
  // another mailbox's devices are never this one's
  return { state: held?.client === client ? held.state : null, devices };
}
