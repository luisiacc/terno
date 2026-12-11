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

const { onboardingRecord } = await import("./onboarding-record");

beforeEach(() => {
  disk.clear();
  broken = false;
});

describe("plan 386: this phone's onboarding record (Documents/onboarding.json)", () => {
  it("reads what it wrote; none yet is a phone that hasn't seen the intro", () => {
    expect(onboardingRecord.read()).toEqual({ introSeen: false });
    onboardingRecord.write({ introSeen: true });
    expect([...disk.keys()]).toEqual(["file:///phone/Documents/onboarding.json"]);
    expect(onboardingRecord.read()).toEqual({ introSeen: true });
  });

  it("falls back quietly: an unreadable file or a broken disk shows the intro, a failed write throws nothing", () => {
    disk.set("file:///phone/Documents/onboarding.json", "{not json");
    expect(onboardingRecord.read()).toEqual({ introSeen: false });
    broken = true;
    expect(onboardingRecord.read()).toEqual({ introSeen: false });
    expect(() => onboardingRecord.write({ introSeen: true })).not.toThrow();
    expect(onboardingRecord.sampleKept()).toBe(false);
  });

  it("knows an install that opened the sample mail before the record existed", () => {
    expect(onboardingRecord.sampleKept()).toBe(false);
    disk.set("file:///phone/Documents/demo/terno.db", "");
    expect(onboardingRecord.sampleKept()).toBe(true);
  });
});
