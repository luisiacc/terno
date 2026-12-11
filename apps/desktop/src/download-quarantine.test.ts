import { describe, expect, it, vi } from "vitest";
import { quarantineDownloads, type QuarantinedDownload } from "./download-quarantine";
import { quarantineValue, ZONE_IDENTIFIER } from "./quarantine";

function setup(mark: (path: string) => Promise<void>) {
  let listener: ((event: unknown, item: QuarantinedDownload) => void) | undefined;
  const failed = vi.fn();
  quarantineDownloads({ on: (_event, l) => (listener = l) }, mark, failed);
  const download = (path: string) => {
    let done: ((event: unknown, state: "completed" | "cancelled" | "interrupted") => void) | undefined;
    listener!({}, { getSavePath: () => path, once: (_e, l) => (done = l) });
    return (state: "completed" | "cancelled" | "interrupted") => done!({}, state);
  };
  return { download, failed };
}

describe("plan 392: a saved file carries the internet's mark", () => {
  it("marks a finished download where it was saved, and nothing that didn't finish", async () => {
    const mark = vi.fn(async () => {});
    const { download } = setup(mark);
    download("/tmp/saved/Invoice.pdf")("completed");
    download("/tmp/saved/Gone.pdf")("cancelled");
    download("/tmp/saved/Cut.pdf")("interrupted");
    expect(mark.mock.calls).toEqual([["/tmp/saved/Invoice.pdf"]]);
  });

  it("logs a mark that failed, by its code only, and keeps the file", async () => {
    const { download, failed } = setup(async () => { throw Object.assign(new Error("/Users/someone/secret.pdf: denied"), { code: "EACCES" }); });
    download("/tmp/saved/Invoice.pdf")("completed");
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("EACCES"));
  });

  it("writes the same marks as an opened attachment", () => {
    expect(quarantineValue(Date.UTC(2026, 11, 11) + 999)).toBe(`0081;${Math.floor(Date.UTC(2026, 11, 11) / 1000).toString(16)};Terno;`);
    expect(ZONE_IDENTIFIER).toBe("[ZoneTransfer]\r\nZoneId=3\r\n");
  });
});
