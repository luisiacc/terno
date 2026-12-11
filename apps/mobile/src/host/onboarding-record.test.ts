import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
let broken = false;

vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///phone/Documents/" } },
  File: class {
    constructor(private url: string) {
      if (broken) throw new Error("no Documents");
    }
    get exists() {
      return disk.has(this.url);
    }
    textSync() {
      return disk.get(this.url)!;
    }
    write(text: string) {
      disk.set(this.url, text);
    }
  },
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-web-browser", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

/** a cold launch: the module (and what it held) anew, over the same disk */
async function launch() {
  vi.resetModules();
  return (await import("./onboarding-record")).onboardingRecord;
}

const { onboardingStart } = await import("../lib/onboarding");

beforeEach(() => {
  disk.clear();
  broken = false;
});

describe("plan 386: this phone's onboarding record (Documents/onboarding.json)", () => {
  it("reads what it noted, on a later launch too; none yet is a phone that hasn't seen the intro", async () => {
    const onboardingRecord = await launch();
    expect(onboardingRecord.read()).toEqual({ introSeen: false, mailShown: false, proHandedOff: false });
    onboardingRecord.note({ introSeen: true });
    expect([...disk.keys()]).toEqual(["file:///phone/Documents/onboarding.json"]);
    expect(onboardingRecord.read()).toEqual({ introSeen: true, mailShown: false, proHandedOff: false });
    expect((await launch()).read()).toEqual({ introSeen: true, mailShown: false, proHandedOff: false });
  });

  it("an install that had mail, its last account removed, then quit: the next launch opens on Add your mail (Astra's code review, 3)", async () => {
    // upgraded with real mail, never the sample mail, and no record: the tabs show, so the root notes it
    const first = await launch();
    first.note({ mailShown: true });
    // the last account removed: Welcome this launch, and after a cold launch
    expect(onboardingStart({ ...first.read(), sampleKept: first.sampleKept() })).toBe("addMail");
    const next = await launch();
    expect(next.read()).toEqual({ introSeen: false, mailShown: true, proHandedOff: false });
    expect(onboardingStart({ ...next.read(), sampleKept: next.sampleKept() })).toBe("addMail");
    // noted once: the intro seen later keeps it
    next.note({ mailShown: true });
    next.note({ introSeen: true });
    expect((await launch()).read()).toEqual({ introSeen: true, mailShown: true, proHandedOff: false });
  });

  it("falls back quietly: an unreadable file or a broken disk shows the intro, a failed write throws nothing and holds for this launch", async () => {
    disk.set("file:///phone/Documents/onboarding.json", "{not json");
    expect((await launch()).read()).toEqual({ introSeen: false, mailShown: false, proHandedOff: false });
    broken = true;
    const onboardingRecord = await launch();
    expect(onboardingRecord.read()).toEqual({ introSeen: false, mailShown: false, proHandedOff: false });
    expect(() => onboardingRecord.note({ mailShown: true })).not.toThrow();
    expect(onboardingRecord.read()).toEqual({ introSeen: false, mailShown: true, proHandedOff: false });
    expect(onboardingRecord.sampleKept()).toBe(false);
  });

  it("keeps that the Terno Pro step handed a purchase off, on a later launch too (Astra's code review of step 3, 2)", async () => {
    const first = await launch();
    first.note({ introSeen: true });
    first.note({ proHandedOff: true });
    expect(first.read()).toEqual({ introSeen: true, mailShown: false, proHandedOff: true });
    expect((await launch()).read()).toEqual({ introSeen: true, mailShown: false, proHandedOff: true });
  });

  it("knows an install that opened the sample mail before the record existed", async () => {
    const onboardingRecord = await launch();
    expect(onboardingRecord.sampleKept()).toBe(false);
    disk.set("file:///phone/Documents/demo/terno.db", "");
    expect(onboardingRecord.sampleKept()).toBe(true);
  });
});
