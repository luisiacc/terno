import { checkedAttachments, checkMimeSize, yieldPreparation } from "./attachment-payload";
import { asciiEmail, type Address } from "@terno/core";
import type { SendPayload } from "./types";

const CRLF = "\r\n";
const ASCII = /^[\x20-\x7e]*$/;
/** Folding whitespace between header words: a line stays short (RFC 5322 §2.2.3: 78 recommended, 998 at most). */
const FOLD = `${CRLF} `;

/** No header can be smuggled through a value; no bidi control or invisible character goes out in one either. */
// oxlint-disable-next-line no-control-regex -- control characters are exactly what must go
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/[\u{0}-\u{8}\u{B}-\u{1F}\u{7F}\u{200B}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2060}\u{2066}-\u{2069}\u{FEFF}]/gu, "");

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** One RFC 2047 encoded word when the value isn't plain ASCII, unfolded (an attachment's quoted filename parameter). */
function encodeWord(value: string): string {
  const v = oneLine(value);
  return ASCII.test(v) ? v : `=?UTF-8?B?${base64(v)}?=`;
}

/** UTF-8 bytes per encoded word: `=?UTF-8?B?` + base64 of 45 bytes (60) + `?=` = 72, within RFC 2047's 75. */
const WORD_BYTES = 45;

/**
 * RFC 2047 encoded words when the value isn't plain ASCII: as many as it
 * takes, each at most 75 characters and never splitting a character
 * (plan 34), folded onto their own lines.
 */
function encodeWords(value: string, always = false): string {
  const v = oneLine(value);
  if (!always && ASCII.test(v)) return v;
  const words: string[] = [];
  let chunk = "";
  let size = 0;
  for (const ch of v) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > WORD_BYTES && chunk) {
      words.push(`=?UTF-8?B?${base64(chunk)}?=`);
      chunk = "";
      size = 0;
    }
    chunk += ch;
    size += n;
  }
  if (chunk) words.push(`=?UTF-8?B?${base64(chunk)}?=`);
  return words.join(FOLD);
}

/** a run longer than this has no space to fold at: it goes as encoded words (the line limit is 998 octets) */
const LONGEST_RUN = 900;

/**
 * Unstructured header text (Subject): plain ASCII as it is, folded at its spaces once past 78 characters (unfolding
 * gives the same text back); encoded words when it isn't ASCII or a run without a space would overflow a line.
 */
function headerText(value: string, label: number): string {
  const v = oneLine(value);
  if (!ASCII.test(v) || v.split(" ").some((word) => word.length > LONGEST_RUN)) return encodeWords(v, true);
  if (label + v.length <= 78) return v;
  const words = v.split(" ");
  let out = words[0]!;
  let line = label + out.length;
  for (const word of words.slice(1)) {
    // never a line of whitespace alone: an empty word (a double space) stays on its line
    if (word && line + 1 + word.length > 78) {
      out += FOLD + word;
      line = 1 + word.length;
    } else {
      out += " " + word;
      line += 1 + word.length;
    }
  }
  return out;
}

function formatAddress(a: Address): string {
  const email = asciiEmail(oneLine(a.email).replace(/[<>\s]/g, ""));
  const name = oneLine(a.name).trim();
  if (!name) return email;
  if (!ASCII.test(name)) return `${encodeWords(name)} <${email}>`;
  return `${/[()<>[\]:;@\\,."]/.test(name) ? `"${name.replace(/["\\]/g, "\\$&")}"` : name} <${email}>`;
}

/** An address list, one address a line (a reply-all to hundreds stays within the line limit). */
const addressList = (list: readonly Address[]) => list.map(formatAddress).join(`,${FOLD}`);
const pad = (n: number) => String(n).padStart(2, "0");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function rfc5322Date(d: Date): string {
  return `${DAYS[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`;
}

/** A boundary no base64 line can contain ("=" and "_" never appear together in one). */
const boundary = (messageId: string) => `=_terno_${base64(messageId).replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}_=`;

/**
 * The RFC 5322 source of a message without Node (the web sends Gmail through
 * the API with it; desktop keeps nodemailer): a single text/plain part, or
 * with html (plan 16) multipart/alternative, text first and the HTML last
 * (the preferred one). Bcc stays in the headers: the Gmail API reads
 * recipients from them and strips it. For SMTP (plan 387) it doesn't: Bcc
 * travels in the envelope only, and these same bytes become the Sent copy.
 */
export async function buildRawPortable(p: SendPayload, options: { now?: Date; smtp?: boolean } = {}): Promise<Uint8Array> {
  const attachments = await checkedAttachments(p);
  const headers: string[] = [
    `From: ${formatAddress(p.from)}`,
    ...(p.replyTo ? ["Reply-To: " + formatAddress({ email: p.replyTo, name: "" })] : []),
    // plan 392: a Bcc-only message has no To (RFC 5322 makes it optional), as buildRaw writes it
    ...(p.to.length ? [`To: ${addressList(p.to)}`] : []),
    ...(p.cc.length ? [`Cc: ${addressList(p.cc)}`] : []),
    ...(p.bcc.length && !options.smtp ? [`Bcc: ${addressList(p.bcc)}`] : []),
    `Subject: ${headerText(p.subject, "Subject: ".length)}`,
    `Date: ${rfc5322Date(options.now ?? new Date())}`,
    `Message-ID: <${oneLine(p.messageId)}>`,
    ...(p.inReplyTo ? [`In-Reply-To: <${oneLine(p.inReplyTo)}>`] : []),
    // one id a line: a long thread's chain stays within the line limit (RFC 5322 §2.1.1)
    ...(p.references.length ? [`References: ${p.references.map((r) => `<${oneLine(r)}>`).join(FOLD)}`] : []),
    "X-Mailer: Terno",
    "MIME-Version: 1.0",
  ];
  const chunks: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let size = 0;
  const write = (value: string) => {
    const bytes = encoder.encode(value);
    size += bytes.length;
    checkMimeSize(size);
    chunks.push(bytes);
  };
  // plan 351 (Astra review): the pictures the HTML shows by cid go with it in multipart/related (RFC 2387), so clients
  // show them in place, not as files; other files (and a plain message's) in the outer multipart/mixed
  const inline = p.html ? attachments.filter((a) => a.contentId) : [];
  const files = attachments.filter((a) => !inline.includes(a));
  const mixed = files.length ? boundary(p.messageId) + "mixed" : null;
  const related = inline.length ? boundary(p.messageId) + "related" : null;
  // plan 464: an iTIP REPLY is the last alternative (RFC 6047 §2.4), after the text and any HTML
  const alternative = p.html || p.calendar ? boundary(p.messageId) + "alt" : null;
  const alternativeHeaders = alternative ? [`Content-Type: multipart/alternative; boundary="${alternative}"`] : ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64"];
  const contentHeaders = related ? [`Content-Type: multipart/related; type="multipart/alternative"; boundary="${related}"`] : alternativeHeaders;
  write([...headers, ...(mixed ? [`Content-Type: multipart/mixed; boundary="${mixed}"`] : contentHeaders)].join(CRLF) + CRLF + CRLF);
  if (mixed) write(`--${mixed}` + CRLF + contentHeaders.join(CRLF) + CRLF + CRLF);
  if (related) write(`--${related}` + CRLF + alternativeHeaders.join(CRLF) + CRLF + CRLF);
  if (alternative) {
    const parts: [string, string][] = [["text/plain; charset=utf-8", p.text]];
    if (p.html) parts.push(["text/html; charset=utf-8", p.html]);
    if (p.calendar) parts.push([`text/calendar; method=${oneLine(p.calendar.method)}; charset=utf-8`, p.calendar.ics]);
    for (const [type, content] of parts) {
      write(`--${alternative}` + CRLF + `Content-Type: ${type}` + CRLF + "Content-Transfer-Encoding: base64" + CRLF + CRLF);
      await writeFolded(textBase64(content), write);
      write(CRLF);
    }
    write(`--${alternative}--`);
  } else {
    await writeFolded(textBase64(p.text), write);
  }
  const part = async (within: string, a: (typeof attachments)[number]) => {
    const filename = encodeWord(a.filename).replace(/["\\]/g, "\\$&");
    const cid = a.contentId?.replace(/[<>\r\n]/g, "");
    write(CRLF + `--${within}` + CRLF + [`Content-Type: ${a.mime}`, `Content-Disposition: ${cid ? "inline" : "attachment"}; filename="${filename}"`, ...(cid ? [`Content-ID: <${cid}>`] : []), "Content-Transfer-Encoding: base64", "", ""].join(CRLF));
    await writeFolded(attachmentBase64(a.dataBase64), write);
  };
  if (related) {
    for (const a of inline) await part(related, a);
    write(CRLF + `--${related}--`);
  }
  for (const a of files) await part(mixed!, a);
  if (mixed) write(CRLF + `--${mixed}--`);
  write(CRLF);
  // The only full wire allocation is capped; copies yield instead of joining a huge string.
  const raw = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    raw.set(chunk, offset);
    offset += chunk.length;
    await yieldPreparation();
  }
  return raw;
}

async function* attachmentBase64(value: string) {
  for (let i = 0; i < value.length; i += 16384) yield value.slice(i, i + 16384);
}

async function* textBase64(value: string) {
  const encoder = new TextEncoder();
  let rest = new Uint8Array(0);
  for (let i = 0; i < value.length;) {
    let end = Math.min(i + 8192, value.length);
    const last = value.charCodeAt(end - 1);
    if (end < value.length && (last === 13 || last >= 0xd800 && last <= 0xdbff)) end--;
    const encoded = encoder.encode(value.slice(i, end).replace(/\r?\n/g, CRLF));
    const bytes = new Uint8Array(rest.length + encoded.length);
    bytes.set(rest); bytes.set(encoded, rest.length);
    const full = bytes.length - bytes.length % 3;
    yield btoa(String.fromCharCode(...bytes.subarray(0, full)));
    rest = bytes.slice(full);
    i = end;
  }
  if (rest.length) yield btoa(String.fromCharCode(...rest));
}

async function writeFolded(source: AsyncIterable<string>, write: (value: string) => void) {
  let column = 0;
  for await (const chunk of source) {
    const lines: string[] = [];
    for (let i = 0; i < chunk.length;) {
      if (column === 76) { lines.push(CRLF); column = 0; }
      const end = Math.min(i + 76 - column, chunk.length);
      lines.push(chunk.slice(i, end));
      column += end - i;
      i = end;
    }
    write(lines.join(""));
    await yieldPreparation();
  }
}
