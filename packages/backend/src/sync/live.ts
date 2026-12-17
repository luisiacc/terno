import { LIVE_PATH, liveTicketResponse } from "@terno/cloud-protocol";
import { CLOUD_TIMEOUT_MS, CloudRequestError } from "../cloud/client";
import type { ShareAccess } from "../cloud/pro";
import type { NetworkPolicy } from "../net-policy";
import type { RecordsEngine } from "./engine";

const RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
type Timer = ReturnType<typeof setTimeout>;

/** Plan 487. One foreground subscription per syncing engine. A socket never writes the mirror or advances a cursor. */
export class RecordListener {
  private readonly abort = new AbortController();
  private socket: WebSocket | null = null;
  private connectTimer?: Timer;
  private connectDelay = RETRY_MS;
  private pullTimer?: Timer;
  private pullDelay = RETRY_MS;
  private pulling = false;
  private wanted = -1;

  constructor(
    readonly engine: Pick<RecordsEngine, "pullThrough" | "stopped">,
    readonly access: ShareAccess,
    private readonly open: NonNullable<NetworkPolicy["recordsSocket"]>,
  ) {}

  start(): void {
    void this.connect();
  }

  stop(): void {
    this.abort.abort();
    clearTimeout(this.connectTimer);
    clearTimeout(this.pullTimer);
    this.close();
  }

  private get stopped(): boolean {
    return this.abort.signal.aborted || this.engine.stopped;
  }

  private close(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const { client, session } = this.access;
    const { signal } = this.abort;
    try {
      const { ticket } = await client.post(LIVE_PATH, {}, liveTicketResponse, { session }, signal);
      if (this.stopped) return;
      const socket = await this.open(client.origin, ticket, signal);
      if (!socket) return;
      if (this.stopped) return socket.close();
      this.socket = socket;
      // Bound the handshake through the first sequence, including a connection that opens but never speaks.
      const lost = () => {
        if (this.socket !== socket) return;
        this.close();
        this.retry();
      };
      this.connectTimer = setTimeout(lost, CLOUD_TIMEOUT_MS);
      socket.onclose = socket.onerror = lost;
      socket.onmessage = ({ data }) => {
        if (this.socket !== socket || this.stopped) return;
        if (typeof data !== "string" || !/^\d{1,16}$/.test(data) || !Number.isSafeInteger(Number(data))) return lost();
        clearTimeout(this.connectTimer);
        this.connectDelay = RETRY_MS;
        const seq = Number(data);
        if (seq <= this.wanted) return;
        this.wanted = seq;
        if (!this.pulling && !this.pullTimer) void this.pull();
      };
    } catch (error) {
      // An older server has no ticket route. Normal wake and mail pulls continue as before.
      if (error instanceof CloudRequestError && [401, 403, 404, 410].includes(error.status)) return;
      this.retry();
    }
  }

  private retry(): void {
    clearTimeout(this.connectTimer);
    if (this.stopped) return;
    this.connectTimer = setTimeout(() => this.start(), this.connectDelay);
    this.connectDelay = Math.min(this.connectDelay * 2, MAX_RETRY_MS);
  }

  /** Coalesce bursts, retaining the high-water mark even when a pull fails with a healthy socket. */
  private async pull(): Promise<void> {
    this.pullTimer = undefined;
    this.pulling = true;
    while (!this.stopped) {
      const seq = this.wanted;
      if (!(await this.engine.pullThrough(seq, this.abort.signal))) {
        if (!this.stopped) this.pullTimer = setTimeout(() => void this.pull(), this.pullDelay);
        this.pullDelay = Math.min(this.pullDelay * 2, MAX_RETRY_MS);
        break;
      }
      this.pullDelay = RETRY_MS;
      if (seq === this.wanted) break;
    }
    this.pulling = false;
  }
}
