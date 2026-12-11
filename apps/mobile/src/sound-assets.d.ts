/** a bundled sound (plan 396): Metro gives an imported file its asset id, which expo-audio plays */
declare module "*.wav" {
  const asset: number;
  export default asset;
}
