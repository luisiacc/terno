import { DEVICE_ROUTES, devicePath, shareMeta, WAIT_MS, type DeviceRoute, type ShareRoute } from "@terno/cloud-protocol";
import { CLOUD_TIMEOUT_MS, type CloudClient } from "../cloud/client";
import { shareFailureOf, type CallOptions, type PairTransport, type Schema, type ShareResult, type TimeSync } from "./transport";

/**
 * Plan 320, the one-code design (A): the pairing routes of a device without a session, by its install credential, for
 * the one code join it asked with its sign-in code (`/v1/auth/device/<route>`, `{ email, joinId, body }`). The server
 * reaches nothing else with it; its answers carry only the server's time, which moves the shared clock's offset.
 */
export class DeviceTransport implements PairTransport {
  constructor(
    private readonly client: CloudClient,
    private readonly install: { id: string; secret: string },
    private readonly email: string,
    private readonly joinId: string,
    private readonly time?: TimeSync,
    private readonly now: () => number = Date.now,
  ) {}

  get installId(): string {
    return this.install.id;
  }

  async call<T>(route: ShareRoute, body: unknown, schema: Schema<T>, o: CallOptions = {}): Promise<ShareResult<T>> {
    if (!(DEVICE_ROUTES as readonly string[]).includes(route)) return { ok: false, failure: { kind: "refused", code: "bad_request" } };
    const budget = AbortSignal.timeout(o.budgetMs ?? (route === "pair/wait" ? WAIT_MS + 4_000 : CLOUD_TIMEOUT_MS));
    const sentAt = this.now();
    try {
      const text = JSON.stringify({ email: this.email, joinId: this.joinId, body: body ?? {} });
      const value = await this.client.postText(devicePath(route as DeviceRoute), text, schema, { install: this.install }, { signal: o.signal ? AbortSignal.any([o.signal, budget]) : budget });
      const time = (value as { time?: unknown }).time;
      if (typeof time === "number") this.time?.note(time, sentAt, this.now());
      return { ok: true, value };
    } catch (error) {
      if (o.signal?.aborted) throw error;
      return { ok: false, failure: shareFailureOf(error) };
    }
  }

  /** the device's own join ends (a new code sent, the person stopped): the same answer whatever there was */
  async cancel(): Promise<void> {
    await this.call("join/cancel", { joinId: this.joinId }, shareMeta).catch(() => {});
  }
}
