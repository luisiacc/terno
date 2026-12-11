import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { phoneClients } from "./oauth-clients";

const app = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../app.json"), "utf8")).expo;

describe("phoneClients", () => {
  it("gives the engine each public client with no secret, preferred for a new connection", () => {
    expect(phoneClients({ google: "1-a.apps.googleusercontent.com", microsoft: "ms" })).toEqual({
      googleClients: { preferred: "1-a.apps.googleusercontent.com", clients: [{ clientId: "1-a.apps.googleusercontent.com", clientSecret: "" }] },
      microsoftClients: { preferred: "ms", clients: [{ clientId: "ms", clientSecret: "" }] },
    });
  });

  it("gives none for a client the build lacks", () => {
    expect(phoneClients(undefined)).toEqual({ googleClients: null, microsoftClients: null });
  });

  // the phone's clients (plan 379 §5): Google's iOS client, whose reversed id is its redirect, and the Terno Entra app,
  // whose public-client redirects include msauth.dev.terno.mobile://auth
  it("are Google's iOS client and Terno's Entra app in app.json", () => {
    expect(app.extra.oauth.google).toMatch(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/);
    expect(app.extra.oauth.microsoft).toBe("aa6a1a73-b980-47e9-9b13-e0c62f443159");
  });
});
