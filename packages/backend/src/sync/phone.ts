import { PHONE_PATH, phoneResponse, type PhoneTarget } from "@terno/cloud-protocol";
import type { SyncRecordsStore } from "@terno/store";
import { CloudRequestError } from "../cloud/client";
import type { ShareAccess } from "../cloud/pro";

/** A token can rotate without a relaunch. The native host registers only while the person has sync on. */
export type WatchPhone = (changed: (target: PhoneTarget) => void) => () => void;

/** the mark that this phone asked to be woken under an epoch (0: alone), kept until the server let it go */
export const phoneMark = (epoch: number, installId: string) => `phone:${epoch}:${installId}`;

/** Serialize registrations and withdrawals, including a switch off while Apple's token is on its way. */
export class PhoneRegistration {
  private off?: () => void;
  private target: PhoneTarget | null = null;
  private sent: { session: string; target: PhoneTarget | null; epoch: number; alerts: string; at: number } | null = null;
  private wanted: { access: ShareAccess; epoch: number; enabled: boolean; alerts: readonly string[] } | null = null;
  private pending = false;
  private generation = 0;
  private no: { session: string; epoch: number } | null = null;
  private readonly stop = new AbortController();

  constructor(
    private readonly watch: WatchPhone, private readonly now: () => number, private readonly state: SyncRecordsStore["state"],
    private readonly changed?: (force?: boolean) => void,
  ) {}

  invalidate() {
    this.generation++;
    this.sent = null;
  }

  get registered() {
    return !!this.wanted?.enabled && !!this.sent?.target && this.sent.session === this.wanted.access.session && this.sent.epoch === this.wanted.epoch;
  }

  /** The server doesn't know this phone under that epoch (plan 540: alone, and the account's devices are set up elsewhere). */
  refused(session: string, epoch: number): boolean {
    return this.no?.session === session && this.no.epoch === epoch;
  }

  /** `alerts`: the mailboxes another device may alert this phone about (plan 540 stage 3) */
  update(access: ShareAccess | null, epoch: number | null, enabled: boolean, online: boolean, alerts: readonly string[] = []) {
    if (this.stop.signal.aborted) return;
    this.wanted = access && epoch !== null && online ? { access, epoch, enabled, alerts } : null;
    if (!enabled || !access || epoch === null || (!online && !this.target)) {
      this.off?.();
      this.off = undefined;
      this.target = null;
    } else if (!this.off && online) {
      this.off = this.watch((target) => {
        this.target = target;
        this.send();
      });
    }
    this.send();
    this.changed?.();
  }

  private send() {
    const wanted = this.wanted;
    if (this.pending || !wanted || this.stop.signal.aborted) return;
    const { access, epoch, enabled } = wanted;
    const alerts = wanted.alerts.join();
    const target = enabled ? this.target : null;
    if (enabled && (!target || this.refused(wanted.access.session, epoch))) return;
    const { client, session, accountId, installId } = access;
    const sent = this.sent;
    if (sent?.session === session && sent.epoch === epoch && sent.target?.token === target?.token && sent.alerts === alerts &&
        sent.target?.sandbox === target?.sandbox && this.now() - sent.at < 86_400_000) return;
    this.pending = true;
    this.sent = null;
    const generation = this.generation;
    const key = phoneMark(epoch, installId);
    const submit = async () => {
      // Leave a marker before registering so an offline opt-out survives a restart.
      if (target) {
        await this.state.set(accountId, [{ k: key, v: "1" }]);
      } else if (!await this.state.get(accountId, key)) return;
      if (generation !== this.generation || this.target !== target || this.wanted?.access.session !== session ||
          this.wanted.epoch !== epoch || this.wanted.enabled !== enabled || this.wanted.alerts.join() !== alerts) return;
      const result = await client.post(PHONE_PATH, { epoch, target, ...(target && alerts && { alerts: wanted.alerts }) }, phoneResponse, { session }, this.stop.signal);
      if (result.registered !== !!target) return;
      if (!target) await this.state.set(accountId, [{ k: key, v: null }]);
      if (generation === this.generation) this.sent = { session, target, epoch, alerts, at: this.now() };
    };
    void submit().catch(async (error: unknown) => {
      if (!(error instanceof CloudRequestError) || error.status !== 403 || error.code !== "not_member") return;
      this.no = { session, epoch };
      await this.state.set(accountId, [{ k: key, v: null }]);
    }).catch(() => {}).finally(() => {
      this.pending = false;
      this.changed?.(!!this.sent?.target);
      // A failed submission waits for the next foreground or network event.
      if (wanted !== this.wanted || target !== this.target) this.send();
    });
  }

  close() {
    this.stop.abort();
    this.off?.();
    this.wanted = null;
    this.target = null;
    this.sent = null;
  }
}
