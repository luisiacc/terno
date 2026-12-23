import { z } from "zod";

export const MAIL_WAKE_PATH = "/v1/share/mail-wakes";
export const GRAPH_WAKE_PATH = "/v1/push/graph";
export const GOOGLE_WAKE_PATH = "/v1/push/google";
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const graphId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
export const mailWakeRequest = z.discriminatedUnion("op", [
  // `epoch`: whose handles these are (0: a phone alone's); one from before the phone paired, arriving late, is refused (absent: a build from before plan 540)
  z.object({ op: z.literal("listen"), epoch: z.number().int().nonnegative().optional(), holds: z.array(opaque).max(64) }).strict(),
  z.object({ op: z.literal("retired"), holds: opaque, subscription: graphId }).strict(),
  z.object({ op: z.literal("claim"), holds: opaque, kind: z.enum(["gmail", "outlook"]) }).strict(),
  z.object({ op: z.literal("commit"), route: opaque, expires: z.number().int().positive(), subscription: graphId.nullable() }).strict(),
  z.object({ op: z.literal("arrived"), holds: opaque }).strict(),
  z.object({ op: z.literal("hint") }).strict(),
  z.object({ op: z.literal("ack"), ids: z.array(z.string().uuid()).min(1).max(64) }).strict(),
]);
export type MailWakeRequest = z.infer<typeof mailWakeRequest>;
export const mailWakeResponse = z.object({
  hints: z.array(z.object({ holds: opaque, id: z.string().uuid() })).max(64).optional(), renew: z.boolean().optional(),
  lease: z.object({ route: opaque, topic: z.string().optional(), subscription: graphId.nullable(), expires: z.number(), claimed: z.boolean() }).optional(),
  removed: z.array(z.object({ holds: opaque, subscription: graphId })).optional(),
});
export type MailWakeResponse = z.infer<typeof mailWakeResponse>;
