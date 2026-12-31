// Plan 328: the Mac's Contacts reader, Resources/bin/terno-contacts, is native/terno-contacts.swift: main runs it, so
// macOS credits Terno when it asks. macOS only (swift-helper.mjs builds it; mac-usage.mjs is the prompt's reason).
import { assertMacExecutable } from "./mcp-bridge.mjs";
import { macHelperPath, runMacHelper, swiftHelper } from "./swift-helper.mjs";

export const CONTACTS = swiftHelper("terno-contacts");
/** what `status` may print */
export const ACCESS = ["notDetermined", "denied", "restricted", "authorized"];

/**
 * Throws unless the .app's reader is a thin `arch` executable signed like the bridge, and runs (`status` prints a known
 * word, which never asks anything).
 */
export function assertMacContacts(app, { signed, hardened, arch }) {
  const reader = macHelperPath(app, CONTACTS);
  assertMacExecutable(app, reader, { signed, hardened, arch });
  const status = runMacHelper(reader, ["status"], arch);
  if (status !== null && !ACCESS.includes(status)) throw new Error(`${reader} status printed ${JSON.stringify(status)}`);
  console.log(`✓ ${reader}: ${status === null ? "not run on an Intel Mac" : `runs (${status})`}`);
}
