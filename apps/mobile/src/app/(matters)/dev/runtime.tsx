import { sha256 } from "@noble/hashes/sha2.js";
import { Redirect, Stack } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { devTools } from "../../../host/dev-tools";
import { metrics, usePalette } from "../../../theme";

const g = globalThis as Record<string, unknown>;

function probe(work: () => unknown): string {
  try {
    const v = work();
    return typeof v === "string" ? v : String(v);
  } catch (error) {
    return `throws ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;
  }
}

const decode = (label: string, bytes: number[], options?: { fatal?: boolean }) => () =>
  new (g.TextDecoder as new (l: string, o?: object) => { decode(b: Uint8Array): string })(label, options).decode(Uint8Array.from(bytes));

/** Plan 376 §3: what this JavaScript engine has, one line each (`terno://dev/runtime`, development builds only). */
const PROBES: [string, () => unknown][] = [
  ["TextEncoder", () => typeof g.TextEncoder],
  ["TextDecoder", () => typeof g.TextDecoder],
  ["utf-8 fatal on bad bytes", decode("utf-8", [0xff], { fatal: true })],
  ["utf-8 é", decode("utf-8", [0xc3, 0xa9])],
  ["windows-1252 0x80", decode("windows-1252", [0x80])],
  ["latin1 0xe9", decode("latin1", [0xe9])],
  ["iso-8859-2 0xb1", decode("iso-8859-2", [0xb1])],
  ["shift_jis", decode("shift_jis", [0x93, 0xfa])],
  ["utf-16le", decode("utf-16le", [0x41, 0])],
  ["crypto", () => typeof g.crypto],
  ["crypto.getRandomValues", () => typeof (g.crypto as { getRandomValues?: unknown } | undefined)?.getRandomValues],
  ["crypto.randomUUID", () => typeof (g.crypto as { randomUUID?: unknown } | undefined)?.randomUUID],
  ["crypto.subtle", () => typeof (g.crypto as { subtle?: unknown } | undefined)?.subtle],
  ["structuredClone", () => typeof g.structuredClone],
  ["DOMException", () => typeof g.DOMException],
  ["fetch", () => typeof g.fetch],
  ["Request", () => typeof g.Request],
  ["Headers", () => typeof g.Headers],
  ["ReadableStream", () => typeof g.ReadableStream],
  ["TransformStream", () => typeof g.TransformStream],
  ["MessageChannel", () => typeof g.MessageChannel],
  // Astra's review of step 2 (2): React Native's Response drops a stream it's given, so shared code reads bodies, not Responses
  ["new Response(stream).body", () => typeof new Response(new ReadableStream()).body],
  ["AbortController", () => typeof g.AbortController],
  ["AbortSignal.timeout", () => typeof (g.AbortSignal as { timeout?: unknown } | undefined)?.timeout],
  ["AbortSignal.any", () => typeof (g.AbortSignal as { any?: unknown } | undefined)?.any],
  ["Blob", () => typeof g.Blob],
  ["URL", () => typeof g.URL],
  ["URLSearchParams", () => typeof g.URLSearchParams],
  ["new URL(...).searchParams", () => new URL("https://a.b/c?d=1").searchParams.get("d")],
  ["atob/btoa", () => `${typeof g.atob}/${typeof g.btoa}`],
  ["queueMicrotask", () => typeof g.queueMicrotask],
  ["setImmediate", () => typeof g.setImmediate],
  ["WeakRef", () => typeof g.WeakRef],
  ["FinalizationRegistry", () => typeof g.FinalizationRegistry],
  ["Atomics", () => typeof g.Atomics],
  ["SharedArrayBuffer", () => typeof g.SharedArrayBuffer],
  ["BigInt", () => typeof g.BigInt],
  ["Intl.Segmenter", () => typeof (Intl as unknown as Record<string, unknown>).Segmenter],
  ["Intl.DateTimeFormat zone", () => new Intl.DateTimeFormat("en", { timeZone: "Europe/London", hour: "numeric" }).format(0)],
  ["normalize NFD", () => "é".normalize("NFD").length],
  ["\\p{L} regex", () => /\p{Script=Latin}/u.test("é")],
  ["regex v flag", () => new RegExp("[\\p{L}--a]", "v").test("b")],
  ["lookbehind", () => new RegExp("(?<=a)b").test("ab")],
  ["named groups", () => /(?<x>a)/.exec("a")?.groups?.x],
  ["Array.prototype.findLast", () => typeof [].findLast],
  ["Array.prototype.toSorted", () => typeof (Array.prototype as unknown as Record<string, unknown>).toSorted],
  ["Object.groupBy", () => typeof (Object as unknown as Record<string, unknown>).groupBy],
  ["Promise.withResolvers", () => typeof (Promise as unknown as Record<string, unknown>).withResolvers],
  ["Set.prototype.union", () => typeof (Set.prototype as unknown as Record<string, unknown>).union],
  ["Uint8Array.fromBase64", () => typeof (Uint8Array as unknown as Record<string, unknown>).fromBase64],
  ["Error cause", () => (new Error("a", { cause: 1 }) as { cause?: unknown }).cause],
  ["Symbol.asyncIterator", () => typeof Symbol.asyncIterator],
  ["String.prototype.isWellFormed", () => typeof (String.prototype as unknown as Record<string, unknown>).isWellFormed],
  ["Array.fromAsync", () => typeof (Array as unknown as Record<string, unknown>).fromAsync],
  ["Iterator helpers", () => typeof (g.Iterator as { prototype?: { map?: unknown } } | undefined)?.prototype?.map],
  ["using/Symbol.dispose", () => typeof (Symbol as unknown as Record<string, unknown>).dispose],
];

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16));

/** crypto.subtle's subset at work on the device, against known answers (FIPS 180's "abc", RFC 8032's first vector) */
async function subtleChecks(): Promise<[string, string][]> {
  const s = crypto.subtle;
  const run = async (name: string, work: () => Promise<unknown>): Promise<[string, string]> => {
    try {
      return [name, String(await work())];
    } catch (error) {
      return [name, `throws ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`];
    }
  };
  // one after another, so each time is its own
  const checks: [string, () => Promise<unknown>][] = [
    ["sha256(abc) ok", async () => hex(await s.digest("SHA-256", new TextEncoder().encode("abc"))) === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["aes-gcm round trip", async () => {
      const key = await s.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await s.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("terno"));
      return new TextDecoder().decode(await s.decrypt({ name: "AES-GCM", iv }, key, sealed));
    }],
    ["ed25519 RFC 8032 #1", async () => {
      const key = await s.importKey("raw", unhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"), { name: "Ed25519" }, false, ["verify"]);
      const sig = unhex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b");
      return s.verify({ name: "Ed25519" }, key, sig, new Uint8Array(0));
    }],
    ["ed25519 torsion in R refused", async () => {
      // a mixed-order nonce: noble's cofactored check takes it, Node's OpenSSL and this subset don't (Astra's review of step 2, 4)
      const key = await s.importKey("raw", unhex("c4c1227d7fff941a976049ecefad7b663fa5121d769cbbd79a53d344e4773e98"), { name: "Ed25519" }, false, ["verify"]);
      const sig = unhex("c79adf3715666d06daf6a5c3fb885da5620c07bd81f43c264d12c9acf62351e4e25a51c2ea2328d9bee289b5b34b02b0eda57c64cffb7e2fa86249f1ecee3f0e");
      return !(await s.verify({ name: "Ed25519" }, key, sig, new TextEncoder().encode("terno")));
    }],
    ["digest 18 MB (native), ms", async () => {
      const data = new Uint8Array(18 * 1024 * 1024);
      const start = Date.now();
      const hashing = s.digest("SHA-256", data);
      const held = Date.now() - start;
      await hashing;
      return `${held} on the thread, ${Date.now() - start} in all`;
    }],
    ["@noble sha256 1 MB, ms", async () => {
      const data = new Uint8Array(1024 * 1024);
      const start = Date.now();
      sha256(data);
      return Date.now() - start;
    }],
    ["setTimeout(0) x 20, ms", async () => {
      const start = Date.now();
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
      return Date.now() - start;
    }],
    ["runtime scheduler x 20 (low), ms", async () => {
      const rs = g.nativeRuntimeScheduler as { unstable_scheduleCallback(p: number, cb: () => void): unknown; unstable_LowPriority: number } | undefined;
      if (!rs) return "none";
      const start = Date.now();
      for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => rs.unstable_scheduleCallback(rs.unstable_LowPriority, resolve));
      return Date.now() - start;
    }],
    ["runtime scheduler x 20 (normal), ms", async () => {
      const rs = g.nativeRuntimeScheduler as { unstable_scheduleCallback(p: number, cb: () => void): unknown; unstable_NormalPriority: number } | undefined;
      if (!rs) return "none";
      const start = Date.now();
      for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => rs.unstable_scheduleCallback(rs.unstable_NormalPriority, resolve));
      return Date.now() - start;
    }],
    ["setImmediate x 20, ms", async () => {
      const start = Date.now();
      for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
      return Date.now() - start;
    }],
    ["gunzip", async () => {
      const gzip = unhex("1f8b08000000000000132b492dcacb0700fd308eb705000000");
      const stream = new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(gzip), c.close()) }).pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>);
      const reader = stream.getReader();
      const parts: number[] = [];
      for (let r = await reader.read(); !r.done; r = await reader.read()) parts.push(...r.value);
      return new TextDecoder().decode(Uint8Array.from(parts));
    }],
    ["ml-dsa falls back", async () => s.importKey("raw-seed" as "raw", new Uint8Array(32), { name: "ML-DSA-65" }, false, ["sign"]).then(() => "imported", (e: unknown) => (e instanceof DOMException ? e.name : String(e)))],
    ["randomUUID", async () => /^[0-9a-f-]{36}$/.test(crypto.randomUUID())],
    ["segmenter words", async () => [...new Intl.Segmenter("en", { granularity: "word" }).segment("Send the lease")].filter((x) => x.isWordLike).length],
  ];
  const results: [string, string][] = [];
  for (const [name, work] of checks) results.push(await run(name, work));
  return results;
}

export default function Runtime() {
  const p = usePalette();
  const [checks, setChecks] = useState<[string, string][]>([]);
  useEffect(() => {
    if (devTools()) void subtleChecks().then(setChecks);
  }, []);
  if (!devTools()) return <Redirect href="/" />;
  return (
    <>
      <Stack.Screen options={{ title: "Runtime" }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.body}>
        {checks.map(([name, value]) => (
          <Text key={name} style={[styles.line, { color: p.ink }]}>{`${name}: ${value}`}</Text>
        ))}
        {PROBES.map(([name, work]) => (
          <Text key={name} style={[styles.line, { color: p.ink }]}>{`${name}: ${probe(work)}`}</Text>
        ))}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: metrics.gutter, paddingVertical: 16, gap: 6 },
  line: { fontSize: 13 },
});
