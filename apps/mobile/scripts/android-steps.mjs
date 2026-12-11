// Plan 384 §1: the pure parts of the Android build, apart from the commands that run them (android.mjs), so a unit test
// covers them. Nothing is uploaded or signed with a real key here: release builds use the debug keystore until the owner
// makes an upload key (plan 384, For the owner).
import { join } from "node:path";

/** React Native 0.88's NDK (its gradle/libs.versions.toml): Expo pins every module to it */
export const NDK = "27.1.12297006";
/** Android Studio's own Java on this Mac, used when JAVA_HOME isn't set */
export const STUDIO_JBR = "/Applications/Android Studio.app/Contents/jbr/Contents/Home";

/**
 * The build's settings from the environment: the SDK (ANDROID_HOME, else ANDROID_SDK_ROOT), Java (JAVA_HOME, else
 * Android Studio's), the architectures (TERNO_ANDROID_ABIS, else arm64-v8a: the emulator on Apple silicon and every
 * phone sold since 2019), debug or release, and whether the developer screens are bundled (EXPO_PUBLIC_DEV_TOOLS=1).
 */
export function androidSettings(env, argv) {
  const release = !argv.includes("--debug");
  return {
    sdk: env.ANDROID_HOME || env.ANDROID_SDK_ROOT || "",
    java: env.JAVA_HOME || STUDIO_JBR,
    abis: env.TERNO_ANDROID_ABIS || "arm64-v8a",
    release,
    devTools: env.EXPO_PUBLIC_DEV_TOOLS === "1" || argv.includes("--dev-tools"),
  };
}

/** What stops the build before it starts, in plain words, or [] */
export function androidPreflight(s, exists) {
  const problems = [];
  if (!s.sdk) problems.push("Set ANDROID_HOME to the Android SDK's folder (the one with platform-tools and ndk).");
  else if (!exists(join(s.sdk, "ndk", NDK))) problems.push(`The SDK at ANDROID_HOME has no NDK ${NDK}, the one React Native 0.88 builds with. Install it with the SDK Manager, then run this again.`);
  if (!exists(join(s.java, "bin", "java"))) problems.push("There's no Java at JAVA_HOME. Point it at Android Studio's (…/Android Studio.app/Contents/jbr/Contents/Home).");
  return problems;
}

/**
 * gradle's arguments. The JS bundle task is always run again: gradle doesn't see EXPO_PUBLIC_* as an input, so a build
 * with the developer screens would otherwise ship the last bundle (plan 384, found on the emulator).
 */
export function gradleArgs(s) {
  const variant = s.release ? "Release" : "Debug";
  const args = [`assemble${variant}`, `-PreactNativeArchitectures=${s.abis}`];
  if (s.release) args.push(":app:createBundleReleaseJsAndAssets", "--rerun");
  return args;
}

/** The APK gradle writes */
export const apkPath = (app, s) => join(app, "android/app/build/outputs/apk", s.release ? "release" : "debug", `app-${s.release ? "release" : "debug"}.apk`);
