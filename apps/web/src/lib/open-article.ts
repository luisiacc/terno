/** A message in the conversation that's open: never one on a page only drawn ahead (`data-unopened`, plan 580). */
export function openArticle(messageId: number): HTMLElement | null {
  const article = document.querySelector<HTMLElement>(`[data-reader-scroller] article[data-message-id="${messageId}"]`);
  return article?.closest("[data-unopened]") ? null : article;
}
