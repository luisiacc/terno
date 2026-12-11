// Plan 387: no streaming DEFLATE on the phone. imapflow checks for `createDeflateRaw` before COMPRESS and stays
// uncompressed without it (its path for runtimes with only synchronous zlib).
export const constants = {};
export default { constants };
