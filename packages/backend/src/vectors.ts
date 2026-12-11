/**
 * Plan 384 §3: what a client checks itself against, with nothing of Node (the phone runs these in Hermes at
 * `terno://dev/vectors`): the prompts' dates (`inWords`), and plan 320's shared jobs' first requests.
 */
export { wordsOf } from "./in-words";
export { checkInWords, INWORDS_ZONES, wallFieldsIn } from "./in-words-vectors";
export { VECTORS_ZONE } from "./request-vectors/mailbox";
export { checkSharedRequests, sharedRequestVectors, vectorsText, type SharedRequests, type VectorsRun } from "./request-vectors/run";
