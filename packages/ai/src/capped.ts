import { L } from "@terno/i18n";
import { AiError, type ModelTransport } from "./types";

/**
 * At most `max` requests for a suggestion, whatever the output mode. Out of them with no reply at all, the server kept
 * refusing an output mode (the ladder steps down and starts again): no verdict, so the rules' answer stands (plan 434,
 * Codex code review 9). Out of them after replies that weren't answers: the model's answer was bad, and nothing comes of it.
 */
export function cappedTransport(transport: ModelTransport, max: number, detail: string): ModelTransport {
  let left = max;
  let replied = false;
  return {
    ...transport,
    complete: async (req) => {
      if (left-- <= 0) throw new AiError(L("errors.ai.invalidOutput", { detail }), replied ? "invalid_output" : "unavailable");
      const reply = await transport.complete(req);
      replied = true;
      return reply;
    },
  };
}
