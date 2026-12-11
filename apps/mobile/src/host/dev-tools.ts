/** Developer screens (plan 376's `/dev/*`): a development build, or a release bundled with EXPO_PUBLIC_DEV_TOOLS=1 for the simulator. */
export function devTools(): boolean {
  return __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";
}
