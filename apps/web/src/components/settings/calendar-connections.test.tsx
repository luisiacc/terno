// @vitest-environment jsdom
/** Plan 475 §3: Settings → Calendar → Account calendars offers Google's and Outlook's only in Dev mode until each is checked. */
import type { CalendarConnection } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {}, connectionVersion: 1 } }));

const { ConnectionsGroup } = await import("./calendar-tab");
const { useApp } = await import("~/state/app");

const connection = (accountId: number, provider: CalendarConnection["provider"], grant: CalendarConnection["grant"]): CalendarConnection => ({ accountId, provider, grant, trouble: null, checkedAt: null });
const CONNECTIONS = [connection(1, "google", "none"), connection(2, "outlook", "none"), connection(3, "outlook", "granted")];

describe("Account calendars", () => {
  it("outside Dev mode shows only a calendar already connected (to disconnect it); in Dev mode every Google and Outlook account", async () => {
    useApp.setState({ accounts: [1, 2, 3].map((id) => ({ id, email: `a${id}@example.com` })) as never, devAi: null });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const rows = () => [...host.querySelectorAll("[data-testid=calendar-connections]")].map((g) => g.textContent ?? "").join("");
    await act(async () => root.render(<ConnectionsGroup connections={CONNECTIONS} />));
    expect(rows()).toContain("a3@example.com");
    expect(rows()).not.toContain("a1@example.com");
    expect(rows()).not.toContain("a2@example.com");
    await act(async () => useApp.setState({ devAi: {} as never }));
    for (const id of [1, 2, 3]) expect(rows()).toContain(`a${id}@example.com`);
    await act(async () => root.unmount());
  });
});
