import { describe, expect, it } from "vitest";
import { androidPreflight, androidSettings, apkPath, gradleArgs, NDK, STUDIO_JBR } from "./android-steps.mjs";

describe("Android build steps (plan 384 §1)", () => {
  it("reads the SDK, Java and architectures from the environment, with release and arm64 by default", () => {
    expect(androidSettings({ ANDROID_HOME: "/sdk" }, [])).toEqual({ sdk: "/sdk", java: STUDIO_JBR, abis: "arm64-v8a", release: true, devTools: false });
    expect(androidSettings({ ANDROID_SDK_ROOT: "/old", JAVA_HOME: "/jbr", TERNO_ANDROID_ABIS: "arm64-v8a,x86_64", EXPO_PUBLIC_DEV_TOOLS: "1" }, ["--debug"])).toEqual({ sdk: "/old", java: "/jbr", abis: "arm64-v8a,x86_64", release: false, devTools: true });
    expect(androidSettings({}, ["--dev-tools"]).devTools).toBe(true);
  });

  it("names what's missing before building: the SDK, its NDK, Java", () => {
    const has = (paths: string[]) => (p: string) => paths.includes(p);
    expect(androidPreflight(androidSettings({ JAVA_HOME: "/jbr" }, []), has(["/jbr/bin/java"]))).toEqual([expect.stringContaining("ANDROID_HOME")]);
    expect(androidPreflight(androidSettings({ ANDROID_HOME: "/sdk", JAVA_HOME: "/jbr" }, []), has(["/jbr/bin/java"]))).toEqual([expect.stringContaining(`NDK ${NDK}`)]);
    expect(androidPreflight(androidSettings({ ANDROID_HOME: "/sdk", JAVA_HOME: "/nope" }, []), has([`/sdk/ndk/${NDK}`]))).toEqual([expect.stringContaining("JAVA_HOME")]);
    expect(androidPreflight(androidSettings({ ANDROID_HOME: "/sdk", JAVA_HOME: "/jbr" }, []), has([`/sdk/ndk/${NDK}`, "/jbr/bin/java"]))).toEqual([]);
  });

  it("always bundles the JS again for a release, so EXPO_PUBLIC_* reaches it (gradle can't see them as inputs)", () => {
    expect(gradleArgs(androidSettings({}, []))).toEqual(["assembleRelease", "-PreactNativeArchitectures=arm64-v8a", ":app:createBundleReleaseJsAndAssets", "--rerun"]);
    expect(gradleArgs(androidSettings({}, ["--debug"]))).toEqual(["assembleDebug", "-PreactNativeArchitectures=arm64-v8a"]);
    expect(apkPath("/app", androidSettings({}, []))).toBe("/app/android/app/build/outputs/apk/release/app-release.apk");
  });
});
