/**
 * The mark a file from the internet carries (plans 212, 365, 392): an attachment Terno opens or saves came in the mail.
 * On macOS `com.apple.quarantine` (Office opens such a file in Protected View, Gatekeeper checks one that runs); on
 * Windows the Mark of the Web, the Internet zone in the file's Zone.Identifier stream; nothing elsewhere.
 */
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";

/** Plan 365: the Internet zone, as a browser's download carries it. */
export const ZONE_IDENTIFIER = "[ZoneTransfer]\r\nZoneId=3\r\n";

/** `0081`: a download not yet approved; the time in hex seconds; the app that wrote it. */
export const quarantineValue = (now: number): string => `0081;${Math.floor(now / 1000).toString(16)};Terno;`;

export function quarantine(path: string, platform: NodeJS.Platform = process.platform, now = Date.now()): Promise<void> {
  if (platform === "win32") return writeFile(`${path}:Zone.Identifier`, ZONE_IDENTIFIER);
  if (platform !== "darwin") return Promise.resolve();
  return new Promise((resolve, reject) => {
    // arguments and no shell; bounded, so a stuck xattr can't hold its caller
    execFile("/usr/bin/xattr", ["-w", "com.apple.quarantine", quarantineValue(now), path], { timeout: 5000 }, (error) => (error ? reject(error) : resolve()));
  });
}
