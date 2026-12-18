import { PHONE_PATH, phoneResponse, type PhoneTarget } from "@terno/cloud-protocol";
import type { ShareAccess } from "../cloud/pro";

/** A token can rotate without a relaunch. The native host registers only while the person has sync on. */
export type WatchPhone = (changed: (target: PhoneTarget) => void) => () => void;

/** Serialize registrations and withdrawals, including a switch off while Apple's token is on its way. */
export class PhoneRegistration {
  private off?: () => void;
  private target: PhoneTarget | null = null;
  private sent: { session: string; target: PhoneTarget | null; epoch: number; at: number } | null = null;
  private wanted: { access: ShareAccess; epoch: number; enabled: boolean } | null = null;
  private pending = false;
  private readonly stop = new AbortController();

  constructor(private readonly watch: WatchPhone, private readonly now: () => number, private readonly changed?: () => void) {}

  get registered() {
    return !!this.wanted?.enabled && !!this.sent?.target && this.sent.session === this.wanted.access.session && this.sent.epoch === this.wanted.epoch;
  }

  update(access: ShareAccess | null, epoch: number | null, enabled: boolean, online: boolean) {
    if (this.stop.signal.aborted) return;
    this.wanted = access && epoch !== null && online ? { access, epoch, enabled } : null;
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
    const target = enabled ? this.target : null;
    if (enabled && !target) return;
    const { client, session } = access;
    const sent = this.sent;
    if (sent?.session === session && sent.epoch === epoch && sent.target?.token === target?.token &&
        sent.target?.sandbox === target?.sandbox && this.now() - sent.at < 86_400_000) return;
    this.pending = true;
    this.sent = null;
    void client.post(PHONE_PATH, { epoch, target }, phoneResponse, { session }, this.stop.signal).then((result) => {
      if (result.registered === !!target) this.sent = { session, target, epoch, at: this.now() };
    }, () => {}).finally(() => {
      this.pending = false;
      this.changed?.();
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
