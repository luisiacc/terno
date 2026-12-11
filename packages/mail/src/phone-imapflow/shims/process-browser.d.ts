// the npm `process` package's browser build (no types of its own): what readable-stream asks of Node's process
declare module "process/browser.js" {
  const process: { nextTick(fn: (...args: unknown[]) => void, ...args: unknown[]): void; env: Record<string, string | undefined> };
  export default process;
}
