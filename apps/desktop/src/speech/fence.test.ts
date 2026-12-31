import { describe, expect, it } from "vitest";
import { mediaAllowed, modelRequestAllowed } from "./fence";

const APP = ["app://renderer"];
const ask = (o: Partial<Parameters<typeof mediaAllowed>[0]> = {}) => mediaAllowed({ permission: "media", media: ["audio"], mainFrame: true, url: "app://renderer/index.html", ...o }, APP);

describe("who may listen, and what a model's download reaches (plan 587)", () => {
  it("the app's own page gets the microphone; mail, another page and the camera don't; other permissions are as they were", () => {
    expect(ask()).toBe(true);
    expect(ask({ mainFrame: false })).toBe(false);
    expect(ask({ url: "https://example.com/" })).toBe(false);
    expect(ask({ url: "about:blank" })).toBe(false);
    expect(ask({ media: ["audio", "video"] })).toBe(false);
    expect(ask({ media: ["video"] })).toBe(false);
    expect(ask({ media: [] })).toBe(false);
    expect(ask({ permission: "display-capture" })).toBe(false);
    expect(ask({ permission: "notifications" })).toBeNull();
  });

  it("a download reaches the models' server and its storage over HTTPS, and nothing else", () => {
    const get = (url: string, method = "GET") => modelRequestAllowed({ url, method });
    expect(get("https://huggingface.co/TelegramMessenger/TinyASR/x")).toBe(true);
    expect(get("https://us.aws.cdn.hf.co/x")).toBe(true);
    expect(get("http://huggingface.co/x")).toBe(false);
    expect(get("https://huggingface.co.example.com/x")).toBe(false);
    expect(get("https://evilhf.co/x")).toBe(false);
    expect(get("https://huggingface.co/x", "POST")).toBe(false);
    expect(get("nonsense")).toBe(false);
  });
});
