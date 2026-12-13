// Plan 445: website icons on the phone. The engine's portable transport (resolve once, refuse any private answer, connect
// to a checked address with TLS for the name) over terno-socket's `resolve` and `openPinned`. A build whose module has
// neither gets no transport, so the phone reports no website icons, as before plan 445.
import { socketIconTransport, type ByteSocket, type IconTransport } from "@terno/backend/portable";
import type { TernoSocketNative } from "../../modules/terno-socket";

export function phoneIconTransport(native: TernoSocketNative | null): IconTransport | null {
  const resolve = native?.resolve?.bind(native);
  const openPinned = native?.openPinned?.bind(native);
  if (!native || !resolve || !openPinned) return null;
  return socketIconTransport({
    resolve: (host) => resolve(host),
    async connect(address, port, serverName, timeoutMs): Promise<ByteSocket> {
      const { id, tls } = await openPinned(address, port, serverName, timeoutMs);
      // the native side refuses unverified TLS; this holds it here too
      if (!tls?.authorized) {
        native.close(id);
        throw Object.assign(new Error("The site's certificate wasn't verified"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
      }
      let closed = false;
      return {
        read: () => native.read(id),
        write: (bytes) => native.write(id, bytes),
        close() {
          if (closed) return;
          closed = true;
          native.close(id);
        },
      };
    },
  });
}
