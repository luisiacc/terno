// Plan 462: Terno Pro's price (plan 459's), once for the whole site (the pages, the Terms, the blog and its feeds) and
// for `pnpm deploy:site`, which publishes it only while production's catalog sells Pro at it (deploy-steps.mjs). It
// equals core's PRO_MONTHLY and PRO_YEARLY, what the app shows before it reads the catalog (render.test.ts checks).

export const PRO_PRICE = { month: 11.99, year: 94.99, currency: "USD" };

/** an amount as cents, for the catalog's answer */
export const cents = (amount) => Math.round(amount * 100);

/** a month of the yearly price, to the cent (US$7.92) */
export const YEARLY_MONTH = Math.round((PRO_PRICE.year / 12) * 100) / 100;

/** what a year saves against twelve months, in whole percent (34) */
export const YEARLY_SAVING = Math.round((1 - PRO_PRICE.year / (12 * PRO_PRICE.month)) * 100);

/** an amount as the language writes its figures: 11.99 in English, 11,99 in Spanish; a whole amount has no cents */
export const figure = (amount, lang) => {
  const s = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return lang === "es" ? s.replace(".", ",") : s;
};

/** an amount in the site's own style, in either language: US$11.99 (the Spanish Terms write "11,99 US$" with `figure`) */
export const usd = (amount) => `US$${figure(amount, "en")}`;

/** the blog's and its feeds' way of saying it (English only): US$11.99/month or US$94.99/year */
export const PRO_PRICE_SHORT = `${usd(PRO_PRICE.month)}/month or ${usd(PRO_PRICE.year)}/year`;
