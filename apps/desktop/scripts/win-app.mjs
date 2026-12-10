// What Terno for Windows is, however it's installed (plan 365's NSIS installer, plan 368's Microsoft Store package):
// the architectures asked for, electron-builder's settings for the app itself, and the checks every copy passes.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { assertFuses } from "./fuses.mjs";
import { assertWinExecutable } from "./mcp-bridge.mjs";
import { commonConfig, commonResources, productName, publisher, root, shipped } from "./package-stage.mjs";
import { WIN_ARCHES } from "./release-assets.mjs";

/** TERNO_WIN_ARCH=x64 (or arm64) packages one architecture; both by default. */
export function wantedArches(env) {
  const wanted = (env.TERNO_WIN_ARCH || WIN_ARCHES.map((a) => a.arch).join(",")).split(",").map((a) => a.trim());
  const arches = WIN_ARCHES.filter((a) => wanted.includes(a.arch));
  if (arches.length !== wanted.length) throw new Error(`TERNO_WIN_ARCH: only ${WIN_ARCHES.map((a) => a.arch).join(" and ")}`);
  return arches;
}

/** electron-builder's config for the app (no target's own settings); `signing`: Azure's options, or null. */
export function winAppConfig(signing) {
  return {
    ...commonConfig("win32"),
    // the window's and the tray's icon (Windows takes the executable's for the taskbar and Start)
    extraResources: [...commonResources, { from: join(root, "resources/icon.png"), to: "icon.png" }],
    win: {
      executableName: productName,
      icon: join(root, "resources/icon.png"),
      legalTrademarks: `Terno is a trademark of ${publisher}`,
      requestedExecutionLevel: "asInvoker",
      // Smart App Control checks every library on its own: Electron's DLLs are signed with the app
      ...(signing ? { azureSignOptions: signing, signExts: [".dll"] } : {}),
    },
  };
}

/** The app as packaged for one architecture: the right Electron, the bundles, the agents' bridge and skill, the License. */
export function assertWinApp(dir, arch, fail) {
  for (const f of [`${productName}.exe`, "resources/app.asar", "resources/bin/terno-mcp.exe", "resources/mcp/SKILL.md", "resources/LICENSE", "resources/icon.png"]) {
    if (!existsSync(join(dir, f))) fail(`${dir}/${f} is missing`);
  }
  assertWinExecutable(join(dir, `${productName}.exe`), { arch, console: false });
  // plan 283: what the package carries
  assertFuses(join(dir, `${productName}.exe`), { platform: "win32", shipped });
  // plan 293: its bridge runs where its Electron does, as a console program agents talk to through stdio
  assertWinExecutable(join(dir, "resources/bin/terno-mcp.exe"), { arch, console: true });
}
