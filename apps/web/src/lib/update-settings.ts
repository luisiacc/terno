import type { SettingsPatch } from "@terno/core/rpc";
import { client } from "~/rpc/connection";
import { setApp } from "~/state/app";
import { reconcileSettings } from "./appearance";
import { snack } from "./snack";

/** Saves a settings patch; errors show as a snack, or are thrown to the caller with `quiet` (a field showing its own). */
export type SettingsUpdate = (patch: SettingsPatch, options?: { quiet?: boolean }) => Promise<void>;

export const updateSettings: SettingsUpdate = async (patch, options) => {
  try {
    setApp({ settings: reconcileSettings(await client.call("settings.update", patch)) });
  } catch (error) {
    // a field that shows its own error asks to hear about it; anything else says so in a snack
    if (options?.quiet) throw error;
    snack.error(error instanceof Error ? error.message : String(error));
  }
};
