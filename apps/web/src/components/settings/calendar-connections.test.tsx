// @vitest-environment jsdom
/** Plan 475 §3: Settings → Calendar → Account calendars offers Google's and Outlook's only in Dev mode until each is checked. */
import type { CalendarConnection } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const call = vi.fn(async (_method: string, _params?: unknown): Promise<unknown> => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));
const snack = vi.fn();
vi.mock("~/lib/snack", () => ({ snack: Object.assign(snack, { success: snack, error: snack }) }));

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

  it("disconnecting says when changes that hadn't reached the provider were kept in the Terno calendar", async () => {
    useApp.setState({ accounts: [{ id: 3, email: "a3@example.com" }] as never, devAi: null });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ConnectionsGroup connections={[connection(3, "outlook", "granted")]} />));
    call.mockResolvedValueOnce({ state: { enabled: true, calendars: [], connections: [], revision: 1 }, kept: 2 });
    await act(async () => host.querySelector<HTMLElement>("[data-testid=calendar-disconnect-3]")!.click());
    expect(call).toHaveBeenCalledWith("calendar.disconnect", { accountId: 3 });
    expect(snack).toHaveBeenCalledWith(expect.stringContaining("2 events changed here hadn’t reached Microsoft yet"));
    await act(async () => root.unmount());
  });
});
