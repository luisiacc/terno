import { onDraftSent } from "./compose";
import { tipMoment } from "./tips";

/** Plan 333: after five messages sent, a new draft names snippets (components/snippets-tip). */
export const SNIPPETS_AFTER = 5;

export const installSnippetsTip = (): (() => void) => onDraftSent(() => tipMoment("snippets", 0, SNIPPETS_AFTER));
