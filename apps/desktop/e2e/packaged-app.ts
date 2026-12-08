import { fileURLToPath } from "node:url";

/**
 * The packaged app the smoke and perf suites run (plan 359): TERNO_SMOKE_APP when named (the Intel app under Rosetta,
 * release/mac/Terno.app), else what `pnpm dist:mac` built for this Mac's own architecture.
 */
export const PACKAGED_APP = process.env.TERNO_SMOKE_APP ?? fileURLToPath(new URL(`../release/${process.arch === "x64" ? "mac" : "mac-arm64"}/Terno.app`, import.meta.url));
