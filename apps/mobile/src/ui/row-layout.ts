/**
 * Where a person card's row puts its when (plan 375, from the simulator; What matters' rows always put it under, plan 450):
 * beside the sentence when it's short ("2:00 PM", "Tue"), else under it, so a long one ("You said Tue 8 (missed) ·
 * needed Mon") never squeezes the sentence to a word a line. Counted in characters: the column is the row's narrow end at
 * any text size.
 */
export const WHEN_BESIDE_MAX = 12;

export const whenBeside = (text: string | null | undefined): boolean => !text || text.length <= WHEN_BESIDE_MAX;
