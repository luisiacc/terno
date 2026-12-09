/**
 * Plan 365: an update's Authenticode signature, checked before Windows installs it. electron-updater's own check
 * passes an update when PowerShell fails or times out, and its cached-download path skips the check; this one runs on
 * every download (cached or not), refuses on anything but a valid signature by Terno's publisher, and tries again when
 * PowerShell is slow (an antivirus scanning the new installer can hold it past 20 s: t3code #25945).
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { signatureAccepted } from "./policy";

export const SIGNATURE_TRIES = 3;
const TRY_MS = 30_000;
/** the variable the file's path reaches PowerShell in: data, never part of the script (PowerShell also reads ‘ ’ as quotes) */
export const SIGNATURE_FILE_VAR = "TERNO_SIGNATURE_FILE";

export type RunPowerShell = (script: string, env: Record<string, string>, ms: number) => Promise<string>;

/** Windows PowerShell by its absolute path, never through PATH or a shell; the fixed script as UTF-16 base64. */
export const runPowerShell: RunPowerShell = (script, env, ms) =>
  new Promise((resolve, reject) => {
    const exe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    execFile(exe, ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-EncodedCommand", encoded], { env: { ...process.env, ...env }, timeout: ms, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });

/** The script that prints the signature of the file named in SIGNATURE_FILE_VAR as JSON (UTF-8, whatever the code page). */
export const SIGNATURE_SCRIPT = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-AuthenticodeSignature -LiteralPath $env:${SIGNATURE_FILE_VAR} | Select-Object Status, Path, @{n='SignerCertificate';e={@{Subject=$_.SignerCertificate.Subject}}} | ConvertTo-Json -Compress`;

/**
 * null when `file` is signed by one of `publishers`; otherwise why not (electron-updater's verifier contract). PowerShell
 * failing every try is a refusal too.
 */
export async function verifyUpdateSignature(file: string, publishers: readonly string[], run: RunPowerShell = runPowerShell, tries = SIGNATURE_TRIES): Promise<string | null> {
  if (!publishers.length) return "this copy names no publisher, so no update can be checked";
  for (let i = 0; i < tries; i++) {
    let out: string;
    try {
      out = await run(SIGNATURE_SCRIPT, { [SIGNATURE_FILE_VAR]: file }, TRY_MS);
    } catch {
      continue;
    }
    return signatureAccepted(out, file, publishers) ? null : "the update's code signature isn't Terno's";
  }
  return "the update's code signature couldn't be checked";
}
