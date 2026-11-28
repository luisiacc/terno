import type { Creem } from "./creem";
import type { Env } from "./env";
import type { LogNote } from "./log";
import type { MailSink } from "./mail";

/** What a route handler gets: the request, the bindings, the clock read once, and the outside world as seams. */
export interface Ctx {
  req: Request;
  url: URL;
  env: Env;
  exec: ExecutionContext;
  now: number;
  creem: Creem;
  mail: MailSink;
  /** fixed notes for the request's log line */
  notes: LogNote[];
  /** for a line logged after the response has gone (a stream settling) */
  rid: string;
  route: string;
}
