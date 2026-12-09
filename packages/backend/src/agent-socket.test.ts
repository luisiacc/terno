import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newPipeName, startAgentSocket } from "./agent-socket";
import type { BackendCore } from "./core";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** short: unix socket paths are limited to ~104 bytes on macOS */
function setup() {
  const dir = mkdtempSync(join("/tmp", "tsock-"));
  dirs.push(dir);
  const backend = { now: () => 1_000, connect: vi.fn(() => () => {}), agents: null } as unknown as BackendCore;
  const serve = vi.fn(async () => {});
  return { dir, backend, serve, socketPath: join(dir, "agent.sock"), tokenPath: join(dir, "agent.token") };
}

/** one line to an endpoint, and its first answer */
function hello(address: string, line: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = connect(address);
    sock.once("error", reject);
    sock.once("data", (d) => {
      resolve(String(d));
      sock.destroy();
    });
    sock.write(`${line}\n`);
  });
}

describe("plan 365: the agents' endpoint on Windows (a pipe named in a file)", () => {
  it("listens on the pipe, writes exactly its name where agent.sock would be, and answers there", async () => {
    const { dir, backend, serve, socketPath, tokenPath } = setup();
    const pipe = join(dir, "the-pipe.sock");
    const endpoint = await startAgentSocket(backend, socketPath, tokenPath, serve, { platform: "win32", pipeName: () => pipe });
    // the file holds the name and nothing else: the bridge reads it whole
    expect(readFileSync(socketPath, "utf8")).toBe(pipe);
    expect(statSync(socketPath).isFile()).toBe(true);
    expect(endpoint.socketPath).toBe(socketPath);
    // the endpoint itself is at the pipe, not at the file
    expect(statSync(pipe).isSocket()).toBe(true);
    expect(await hello(pipe, "wrong")).toBe('{"error":"unauthorized"}\n');
    expect(await hello(pipe, readFileSync(tokenPath, "utf8"))).toBe('{"ok":true}\n');
    expect(serve).toHaveBeenCalledTimes(1);
    expect(backend.agents).toBe(endpoint);
    await endpoint.close();
  });

  it("close() removes the token and the pipe's name file, and nothing listens any more", async () => {
    const { dir, backend, serve, socketPath, tokenPath } = setup();
    const pipe = join(dir, "the-pipe.sock");
    const endpoint = await startAgentSocket(backend, socketPath, tokenPath, serve, { platform: "win32", pipeName: () => pipe });
    expect(existsSync(tokenPath)).toBe(true);
    await endpoint.close();
    expect(existsSync(socketPath)).toBe(false);
    expect(existsSync(tokenPath)).toBe(false);
    expect(existsSync(pipe)).toBe(false);
    expect(backend.agents).toBeNull();
    await expect(hello(pipe, "x")).rejects.toThrow();
  });

  it("a pipe that can't be listened on leaves no name or token behind, so nothing says agents can connect", async () => {
    const { dir, backend, serve, socketPath, tokenPath } = setup();
    await expect(startAgentSocket(backend, socketPath, tokenPath, serve, { platform: "win32", pipeName: () => join(dir, "missing", "p.sock") })).rejects.toThrow();
    expect(existsSync(socketPath)).toBe(false);
    expect(existsSync(tokenPath)).toBe(false);
    expect(backend.agents).toBeNull();
  });

  it("each start names a new pipe: \\\\.\\pipe\\terno-agent- and 32 random hex digits", () => {
    const [a, b] = [newPipeName(), newPipeName()];
    expect(a).toMatch(/^\\\\\.\\pipe\\terno-agent-[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });
});

describe("plan 365: the agents' endpoint elsewhere is unchanged", () => {
  it("a Unix socket at socketPath, private, with the token beside it, both gone on close", async () => {
    const { backend, serve, socketPath, tokenPath } = setup();
    const endpoint = await startAgentSocket(backend, socketPath, tokenPath, serve);
    expect(statSync(socketPath).isSocket()).toBe(true);
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);
    expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
    expect(await hello(socketPath, readFileSync(tokenPath, "utf8"))).toBe('{"ok":true}\n');
    await endpoint.close();
    expect(existsSync(socketPath)).toBe(false);
    expect(existsSync(tokenPath)).toBe(false);
  });
});
