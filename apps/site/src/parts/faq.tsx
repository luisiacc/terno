import type { SiteCopy } from "../copy";
import { ChevronDown } from "./icons";
import { Rich } from "./rich";

/**
 * The home page's questions (plan 341, the owner's follow-up): one native disclosure each (`details`/`summary`: the
 * keyboard and screen readers know it, and it needs no script), after pricing, the header's FAQ link landing on it. The
 * designs that show it pass their classes; the words are `copy.faq`, and the same words go to search engines as FAQPage
 * JSON-LD (`faqJsonLd`), each link left as its words.
 */

export const FAQ_ANCHOR = "faq";

/** an answer as plain text: a `[words](href)` link becomes its words */
export const plainAnswer = (text: string) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

export function faqJsonLd(copy: SiteCopy) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: copy.lang,
    mainEntity: copy.faq.items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: plainAnswer(i.a) } })),
  };
}

export interface FaqClasses {
  list: string;
  item: string;
  summary: string;
  answer: string;
}

export function Faq({ copy, classes }: { copy: SiteCopy; classes: FaqClasses }) {
  return (
    <ul className={classes.list} data-testid="faq-list">
      {copy.faq.items.map((i) => (
        <li key={i.id} className={classes.item}>
          <details className="group" data-faq={i.id}>
            <summary className={`flex cursor-pointer list-none items-start justify-between gap-4 [&::-webkit-details-marker]:hidden ${classes.summary}`}>
              <span>{i.q}</span>
              <ChevronDown size="1.15em" aria-hidden="true" className="mt-[0.2em] shrink-0 opacity-60 transition-transform duration-100 group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <p className={classes.answer}>
              <Rich text={i.a} />
            </p>
          </details>
        </li>
      ))}
    </ul>
  );
}
