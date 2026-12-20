const ES = /(?<!\p{L})(?:el|la|los|las|que|de|del|en|con|para|por|una?|es|est[aá]s?|te|me|nos|tu|su|y|a|hola|gracias|podemos|puedes|jueves|viernes|lunes|martes|mi[eé]rcoles)(?!\p{L})/giu;
const EN = /(?<!\p{L})(?:the|is|are|we|you|to|of|for|and|on|at|in|it|this|that|i|me|my|can|could|would|hi|thanks|with|works?)(?!\p{L})/giu;

/** Whether an email is in Spanish rather than English, by their commonest words: enough to answer it in kind. */
export const wroteSpanish = (text: string): boolean => {
  const head = text.slice(0, 2_000);
  return (head.match(ES)?.length ?? 0) > (head.match(EN)?.length ?? 0);
};
