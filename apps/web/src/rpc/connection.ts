import { batchChanges } from "@terno/client/batch-changes";
import { isRpcMessage, RpcClient, type RpcMessage, type Transport } from "@terno/core/rpc";
import { translate } from "@terno/i18n";
import { observeRpc } from "~/lib/diag";

function portTransport(port: MessagePort): Transport {
  const listeners = new Set<(m: RpcMessage) => void>();
  const closeListeners = new Set<() => void>();
  port.onmessage = (e) => {
    if (isRpcMessage(e.data)) for (const l of listeners) l(e.data);
  };
  // Chromium fires "close" on MessagePort when the other side goes away (utility process crash).
  port.addEventListener("close", () => {
    for (const l of closeListeners) l();
  });
  port.start();
  return {
    send: (m) => port.postMessage(m),
    onMessage: (l) => (listeners.add(l), () => listeners.delete(l)),
    onClose: (l) => (closeListeners.add(l), () => closeListeners.delete(l)),
    close: () => port.close(),
  };
}

function wsTransport(url: string): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const listeners = new Set<(m: RpcMessage) => void>();
    const closeListeners = new Set<() => void>();
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data));
      if (isRpcMessage(msg)) for (const l of listeners) l(msg);
    };
    ws.onclose = () => {
      for (const l of closeListeners) l();
    };
    ws.onerror = () => reject(new Error(`Cannot reach backend at ${url}`));
    ws.onopen = () =>
      resolve({
        send: (m) => ws.send(JSON.stringify(m)),
        onMessage: (l) => (listeners.add(l), () => listeners.delete(l)),
        onClose: (l) => (closeListeners.add(l), () => closeListeners.delete(l)),
        close: () => ws.close(),
      });
  });
}

/** Desktop: wait for the preload to hand us a MessagePort to the backend utility process. */
function nextDesktopPort(): Promise<MessagePort> {
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window && e.data === "terno:backend-port" && e.ports[0]) {
        window.removeEventListener("message", onMessage);
        resolve(e.ports[0]);
      }
    };
    window.addEventListener("message", onMessage);
    // handshake: the preload hands over its port only when the page is listening
    window.postMessage("terno:request-port", "*");
  });
}

// errors the backend phrased as catalog messages arrive in the user's language
export const client = new RpcClient(undefined, { defaultTimeoutMs: 30_000, observe: observeRpc, translate });

export async function connectBackend(): Promise<void> {
  // the web build's backend is a worker in this tab (compile-time constant: desktop never bundles it)
  if (import.meta.env.VITE_TARGET === "web") {
    const { connectWorker } = await import("~/web/connect");
    return connectWorker(client);
  }
  if (window.ternoDesktop) {
    // a download's changes reach the window gathered (plan 547): a list reload per window, not per body
    const attach = (port: MessagePort) => client.attach(batchChanges(portTransport(port)));
    attach(await nextDesktopPort());
    // main re-sends a fresh port if the backend restarts; reattach transparently
    client.onClose(() => void nextDesktopPort().then(attach));
    return;
  }
  const params = new URLSearchParams(location.search);
  const url = params.get("backend") ?? import.meta.env.VITE_BACKEND_URL ?? "ws://127.0.0.1:5174";
  const token = params.get("token") ?? import.meta.env.VITE_BACKEND_TOKEN ?? "dev";
  client.attach(batchChanges(await wsTransport(`${url}?token=${encodeURIComponent(token)}`)));
}
