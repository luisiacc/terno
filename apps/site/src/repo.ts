/**
 * The GitHub repository the releases live in. Its own module with no imports, so `scripts/downloads.mjs` reads it under
 * plain Node (type stripping, no bundler) without loading the Worker's import graph.
 */
export const REPO = "luisiacc/terno";
