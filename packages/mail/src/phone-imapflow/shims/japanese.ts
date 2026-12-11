// Plan 387: encoding-japanese on the phone: the one call imapflow and libmime make (JIS, ISO-2022-JP and EUC-JP to a
// string), through the phone's native TextDecoder.
import { Buffer } from "buffer";

const LABELS: [RegExp, string][] = [[/^(jis|iso-?2022-?jp)/i, "iso-2022-jp"], [/^euc-?jp/i, "euc-jp"], [/^(sjis|shift[-_]?jis)/i, "shift_jis"], [/^utf-?8/i, "utf-8"]];

export function convert(data: Uint8Array | number[] | string, options: { to: string; from: string; type?: string }): string | number[] {
  const label = LABELS.find(([pattern]) => pattern.test(options.from))?.[1];
  if (!label || !/^unicode$/i.test(options.to)) throw new Error(`encoding-japanese: ${options.from} → ${options.to} isn't available on the phone`);
  const bytes = typeof data === "string" ? Buffer.from(data, "binary") : Uint8Array.from(data);
  const text = new TextDecoder(label).decode(bytes);
  return options.type === "string" ? text : Array.from(text, (ch) => ch.codePointAt(0)!);
}

export default { convert };
