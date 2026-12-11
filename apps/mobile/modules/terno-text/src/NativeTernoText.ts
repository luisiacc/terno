import { TurboModuleRegistry, type CodegenTypes, type TurboModule } from "react-native";

/**
 * Plan 384 §2: what Hermes lacks of text, from the system. Synchronous; strings are UTF-16 offsets.
 * - `decoder()`: a host object holding no runtime, so it can be handed to the incoming worker's runtime too, with
 *   `decode(bytes: Uint8Array, name: string, fatal: boolean): string | null` (null when `fatal` and the bytes aren't
 *   valid) and `supports(name: string): boolean`, for the Encoding Standard's names (`src/host/encodings.ts`).
 * - `wordBreaks(text, locale)`: `[end, wordLike, end, wordLike, …]` (1 or 0), each segment's end in UTF-16 units.
 */
export interface Spec extends TurboModule {
  decoder(): CodegenTypes.UnsafeObject;
  wordBreaks(text: string, locale: string): number[];
}

export default TurboModuleRegistry.getEnforcing<Spec>("TernoText");
