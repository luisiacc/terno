import type { Bootstrap, Events } from "@terno/core/rpc";
import type { RpcLike } from "./rpc";

/**
 * Plan 377 (Neon's review, 9): what every screen reads of the app (accounts, categories, folders, counts, settings,
 * signatures, the plan), asked once and kept current from the backend's own events, for any host. An event that comes
 * while the first ask is on its way may be newer than its answer, so that answer is asked again once.
 */

const PATCHED = ["accounts", "categories", "folders", "counts", "settings", "signatures", "plan", "owner"] as const satisfies readonly (keyof Bootstrap & keyof Events)[];

export interface LiveBootstrap {
  stop(): void;
}

export function liveBootstrap(rpc: RpcLike, push: (boot: Bootstrap) => void, failed: (error: string) => void = () => {}): LiveBootstrap {
  let boot: Bootstrap | null = null;
  let live = true;
  let asking = false;
  let again = false;
  const ask = () => {
    asking = true;
    rpc.call("app.bootstrap", {}).then(
      (answer) => {
        if (!live) return;
        asking = false;
        if (again) {
          again = false;
          return ask();
        }
        boot = answer;
        push(boot);
      },
      (e: unknown) => {
        if (!live) return;
        asking = false;
        again = false;
        failed(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const offs = PATCHED.map((key) =>
    rpc.on(key, (value: unknown) => {
      if (!live) return;
      if (asking) {
        again = true;
        return;
      }
      if (!boot) return;
      boot = { ...boot, [key]: value };
      push(boot);
    }),
  );
  ask();
  return {
    stop() {
      live = false;
      for (const off of offs) off();
    },
  };
}
