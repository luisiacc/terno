import { POST_MS } from "./background";
import type { LifecyclePort, PhonePush } from "./lifecycle-native";
import type { Which } from "./mailbox";

interface WakeHost {
  active(): boolean;
  which(): Which;
  pull(signal: AbortSignal, kind: PhonePush["kind"], left: () => number): Promise<"updated" | "idle" | "failed">;
  /** plan 475: the Calendar's alerts handed to iOS as the check left the calendar (BackgroundDeps'), waited for up to `ms` */
  alerts(ms: number): Promise<boolean>;
  posted(ms: number): Promise<boolean>;
}

/** Native completion expires at 25 s from receipt. Overlap is independent of BGAppRefresh and its completion. */
export function phoneWakes(port: Pick<LifecyclePort, "pushDone">, host: WakeHost) {
  const running = new Set<AbortController>();
  const cancel = () => { for (const stop of running) stop.abort(); };
  return {
    cancel,
    async push(event: PhonePush) {
      const left = () => 23_000 - Math.max(0, Date.now() - event.at);
      if (host.active() || host.which() !== "mail" || left() <= 0) return port.pushDone(event.id, "idle");
      const stop = new AbortController();
      running.add(stop);
      const timer = setTimeout(() => stop.abort(), left());
      let result: "updated" | "idle" | "failed" = "failed";
      try {
        const complete = await host.pull(stop.signal, event.kind, left);
        // a cold launch for a push never went behind other apps, where they're handed otherwise; the notices keep their time
        if (event.kind === "mail" && !stop.signal.aborted && !host.active() && host.which() === "mail") await host.alerts(Math.max(POST_MS / 2, left() - POST_MS)).catch(() => {});
        if (stop.signal.aborted || host.active() || host.which() !== "mail") result = "idle";
        else if (event.kind === "sync" && complete !== "updated") result = complete;
        else if (left() > 0 && await host.posted(left())) result = complete;
      } catch {
        // The normal foreground pull and scheduled check remain available.
      } finally {
        clearTimeout(timer);
        running.delete(stop);
        port.pushDone(event.id, result);
      }
    },
  };
}
