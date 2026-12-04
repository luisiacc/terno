import { expect, it } from "vitest";
import { ATTACHMENT_CHUNK, base64Bytes, base64Size, bytesBase64, messageParts } from "./attachments";

// plan 220: which parts a conversation lists as files is read on the render that shows it: linear, whatever the markup
const parts = Array.from({ length: 12 }, (_, i) => ({ id: i, assetId: `a${i}`, contentId: `image${i}@sig`, filename: `image${i}.png`, mime: "image/png", size: 4000 }));
const time = (run: () => void) => { run(); const start = performance.now(); run(); return performance.now() - start; };

it("a long conversation of signed mail: 50 bodies of 200 KB each, scanned once each", () => {
  const signature = parts.map((p) => `<img width="80" alt="logo" src="cid:${p.contentId}">`).join("");
  const body = `<div>${"<p style=\"margin:0\"><span>Texto de la respuesta</span> <a href=\"https://e.test\">enlace</a></p>".repeat(2200)}${signature}</div>`;
  const bodies = Array.from({ length: 50 }, (_, i) => `${body}<!-- ${i} -->`);
  const ms = time(() => { for (const html of bodies) expect(messageParts(html, parts.map((p) => ({ ...p }))).images).toHaveLength(12); });
  expect(ms, "50 bodies of 200 KB").toBeLessThan(150);
});

it("malformed markup stays linear: unterminated tags, comments and raw text", () => {
  for (const html of [`${"<img src=cid:x ".repeat(100_000)}`, `${"<!--<img ".repeat(100_000)}`, `<textarea>${"<img src=cid:x>".repeat(100_000)}`, `${"<p a='>".repeat(100_000)}`]) {
    const ms = time(() => void messageParts(html, parts.map((p) => ({ ...p }))));
    expect(ms, `malformed, ${html.length} characters`).toBeLessThan(60);
  }
});

// plan 338: every incoming file's chunks are encoded, sized (stored) and decoded (read back, sent): 16 MB of chunks
it("16 MB of attachment chunks: encoded, sized and decoded", () => {
  const bytes = new Uint8Array(16 * 1024 * 1024);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) & 255;
  const ms = time(() => {
    for (let at = 0; at < bytes.length; at += ATTACHMENT_CHUNK) {
      const text = bytesBase64(bytes.subarray(at, at + ATTACHMENT_CHUNK));
      base64Size(text);
      base64Bytes(text);
    }
  });
  // Node 24's portable path measured 640 ms (the old helpers 2,500); Electron's native one 160 ms
  expect(ms, "16 MB of chunks").toBeLessThan(1200);
});
