/**
 * Plan 366: real files for the demo mailbox's attachments, made here (no network, nothing from disk), so opening and
 * saving an attachment can be tried by clicking in a demo launch (`--demo-files`). The demo's own attachments are
 * names and sizes only ("Unavailable offline"). Each file is valid of its kind: the OS's own app opens it.
 */

export interface DemoFile {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** A one-page PDF of `lines` (Helvetica, ASCII), its cross-reference table at the offsets it has. */
export function demoPdf(lines: readonly string[]): Uint8Array {
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = ["BT", "/F1 20 Tf", "56 760 Td", "26 TL", ...lines.map((l, i) => `${i ? "T* " : ""}(${escape(l)}) Tj`), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return utf8(pdf);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1, b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib's stream of `data` in stored blocks: valid for any inflater, with no compressor needed here. */
function zlibStored(data: Uint8Array): Uint8Array {
  const BLOCK = 65_535;
  const blocks = Math.max(1, Math.ceil(data.length / BLOCK));
  const out = new Uint8Array(2 + blocks * 5 + data.length + 4);
  const view = new DataView(out.buffer);
  out.set([0x78, 0x01]);
  let at = 2;
  for (let i = 0; i < blocks; i++) {
    const part = data.subarray(i * BLOCK, (i + 1) * BLOCK);
    out[at] = i === blocks - 1 ? 1 : 0;
    view.setUint16(at + 1, part.length, true);
    view.setUint16(at + 3, ~part.length & 0xffff, true);
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  view.setUint32(at, adler32(data));
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(utf8(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** rows of a picture made between turns: a few milliseconds each */
const ROWS_PER_TURN = 16;

/**
 * A truecolour PNG whose pixel at (x, y) is `pixel(x, y)` ([r, g, b], 0–255). `turn`, awaited between a few rows' work,
 * lets a caller on a shared event loop (the backend) keep within its budget.
 */
export async function demoPng(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number], turn?: () => Promise<void>): Promise<Uint8Array> {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    if (turn && y && y % ROWS_PER_TURN === 0) await turn();
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), row + 1 + x * 3);
  }
  await turn?.();
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", header), pngChunk("IDAT", zlibStored(raw)), pngChunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const mix = (a: number, b: number, t: number) => Math.round(a + (b - a) * Math.min(1, Math.max(0, t)));

/** A sunset over the sea: a picture to open, not a pattern. */
function sunset(x: number, y: number, w: number, h: number): readonly [number, number, number] {
  const horizon = h * 0.62;
  const sun = Math.hypot(x - w * 0.5, y - horizon * 0.86) / (h * 0.12);
  if (y < horizon) {
    if (sun < 1) return [255, mix(236, 196, sun), mix(170, 110, sun)];
    const t = y / horizon;
    const glow = Math.max(0, 1 - sun / 4) * 0.5;
    return [mix(mix(72, 250, t), 255, glow), mix(mix(64, 150, t), 200, glow), mix(mix(140, 120, t), 150, glow)];
  }
  const t = (y - horizon) / (h - horizon);
  // the sun's path on the water: brighter rows near the middle
  const path = Math.max(0, 1 - Math.abs(x - w * 0.5) / (w * (0.06 + t * 0.12))) * (Math.sin(y * 1.7) > 0.2 ? 0.8 : 0.2);
  return [mix(mix(70, 18, t), 255, path), mix(mix(70, 40, t), 190, path), mix(mix(120, 70, t), 120, path)];
}

/**
 * What `--demo-files` attaches, in one conversation: a PDF, a photo and a table that open in the OS's apps, a text in
 * UTF-8, a name Windows reserves and one with a colon (both written under names it can hold), and a type that's saved
 * rather than opened (JSON), for the Save dialog.
 */
export async function demoFiles(turn?: () => Promise<void>): Promise<DemoFile[]> {
  return [
    { filename: "Quarterly report: Q3.pdf", mime: "application/pdf", bytes: demoPdf(["Quarterly report: Q3", "", "Revenue grew 12% on the quarter.", "Costs held at last quarter's level.", "", "A demo file from Terno: nothing here is real."]) },
    { filename: "Beach at sunset.png", mime: "image/png", bytes: await demoPng(480, 320, (x, y) => sunset(x, y, 480, 320), turn) },
    { filename: "Budget 2027.csv", mime: "text/csv", bytes: utf8("Item,Q1,Q2,Q3,Q4\r\nRent,3000,3000,3000,3000\r\nSoftware,420,420,450,450\r\nTravel,800,1200,600,900\r\n") },
    { filename: "Read me.txt", mime: "text/plain", bytes: utf8("Hola: a text file in UTF-8, so accents show: café, mañana, Zürich, naïve.\r\n") },
    { filename: "CON.txt", mime: "text/plain", bytes: utf8("Windows reserves this name (CON is the console), so Terno saves it under another.\r\n") },
    { filename: "Trip notes.json", mime: "application/json", bytes: utf8('{\n  "trip": "Lisbon",\n  "days": 4,\n  "note": "A type Terno saves rather than opens."\n}\n') },
  ];
}
