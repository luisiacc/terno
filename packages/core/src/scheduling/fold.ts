/** Accents, curly quotes and case gone, so `\b` works on Spanish words. One character for one, in composed text. */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").toLowerCase();
