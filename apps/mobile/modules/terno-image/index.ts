import { requireOptionalNativeModule } from "expo";

/**
 * Plan 445: an image's pixels for the phone's icon measuring (ios/TernoImageModule.swift, android/…/TernoImageModule.kt).
 * Null in a build from before it: icons are then drawn as marks, unmeasured.
 */
export interface TernoImageNative {
  /**
   * The image (PNG, JPEG, WebP, ICO: its largest entry) drawn `contain` into a size × size square, transparent around it,
   * as straight (not premultiplied) RGBA, row by row from the top; null when it can't be decoded.
   */
  pixels(base64: string, size: number): Promise<Uint8Array | null>;
}

export const ternoImage = requireOptionalNativeModule<TernoImageNative>("TernoImage");
