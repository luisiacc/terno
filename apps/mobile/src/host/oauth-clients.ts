import type { BackendCoreOptions } from "@terno/backend/portable";

type ClientSet = NonNullable<BackendCoreOptions["microsoftClients"]>;

/**
 * Plan 379 §5: the phone's OAuth clients, Google's iOS client and Terno's Entra app. Both are public clients (PKCE and the
 * registered redirect protect the code; there's no secret), and their ids are in every authorization URL, so they live in
 * app.json's `extra.oauth` rather than the build's secrets. A refresh token works only with the client that issued it:
 * an account remembers its client, as on the desktop.
 */
export interface PhoneOAuth {
  google?: string;
  microsoft?: string;
}

const set = (id: string | undefined): ClientSet | null => (id ? { preferred: id, clients: [{ clientId: id, clientSecret: "" }] } : null);

export function phoneClients(oauth: PhoneOAuth | undefined): Pick<BackendCoreOptions, "googleClients" | "microsoftClients"> {
  return { googleClients: set(oauth?.google), microsoftClients: set(oauth?.microsoft) };
}
