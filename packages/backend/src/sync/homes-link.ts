import { homesSetResponse, toBase64Url, type HomesSetRequest, type HomesSetResponse, type HomeView } from "@terno/cloud-protocol";
import { addressToken, type ShareKeys } from "@terno/sync";
import { isTerminal, type HomesSetBody } from "./engine";
import type { HomesEngine } from "./homes";
import { callSends, openOutcome, sealOutcome, type SendsLink, type SendsRoute } from "./sends-link";
import type { Schema, ShareFailure, ShareResult, ShareTransport, TimeSync } from "./transport";

/**
 * Plan 321 §5 (the code review's G1): a forward home's way to Terno while no records engine runs because Pro lapsed. A
 * lapse changes nothing for forwards: the home keeps confirming within its hour (`homes/set` confirm needs no Pro), and
 * learns from each answer whether it's still the home. Plan 371: a shared scheduled send's report, status and cancel need
 * no Pro either, and go this way too. Nothing else: no pull, no push, no timer of its own.
 */
export class HomesLink implements HomesEngine, SendsLink {
  private last: HomeView[] = [];

  constructor(
    private readonly o: {
      installId: string;
      epoch: number;
      keys: ShareKeys;
      transport: ShareTransport;
      time: TimeSync;
      now(): number;
      /** a refusal about this Mac's standing (sharing gone, removed): Devices hears it as the engine's */
      refused(failure: ShareFailure): void;
    },
  ) {}

  get installId(): string {
    return this.o.installId;
  }

  get acct(): string {
    return this.o.transport.access.accountId;
  }

  get access(): ShareTransport["access"] {
    return this.o.transport.access;
  }

  get epoch(): number {
    return this.o.epoch;
  }

  homes(): readonly HomeView[] {
    return this.last;
  }

  addressToken(address: string): string {
    return toBase64Url(addressToken(this.o.keys.kIndex, address));
  }

  serverNow(): number {
    return this.o.now() + this.o.time.offset;
  }

  async settled(): Promise<void> {}

  async setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null> {
    const body = { ...req, epoch: this.o.epoch } as HomesSetRequest;
    const res = await this.o.transport.call("homes/set", body, homesSetResponse, { sign: { keys: this.o.keys, epoch: this.o.epoch, route: "homes/set" } });
    if (res.ok) {
      const home = res.value.home;
      this.last = [...this.last.filter((h) => h.token !== home.token), home];
    } else if (isTerminal(res.failure)) this.o.refused(res.failure);
    return res;
  }

  async sends<T>(route: SendsRoute, body: Record<string, unknown>, schema: Schema<T>): Promise<ShareResult<T> | null> {
    const res = await callSends(this.o.transport, this.o.keys, this.o.epoch, route, body, schema);
    if (!res.ok && isTerminal(res.failure)) this.o.refused(res.failure);
    return res;
  }

  sealOutcome(sendId: string, revision: number, plain: string): Promise<string> {
    return sealOutcome(this.o.keys, this.o.epoch, sendId, revision, plain);
  }

  openOutcome(sendId: string, revision: number, sealed: string): Promise<string | null> {
    return openOutcome(this.o.keys, this.o.epoch, sendId, revision, sealed);
  }
}
