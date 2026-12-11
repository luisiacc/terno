import type { LocaleId } from "./locales/index";

/**
 * Words that announce a verification code in each language (plan 72). Mail
 * is matched against every language's words, whatever the UI's. A new language must add its own:
 * the Record makes the type check fail until it does. Written as people do;
 * matching folds case and accents.
 */
export const CODE_WORDS: Record<LocaleId, readonly string[]> = {
  en: ["code", "passcode", "OTP"],
  es: ["código", "clave de verificación", "clave de acceso", "clave dinámica"],
};

/**
 * Plan 394: phrases where a code word names something other than a one-time code ("promo code", "postal code", "code
 * of conduct"). A code word inside one announces nothing. Matched like CODE_WORDS (case and accents folded, every
 * language's at once).
 */
export const CODE_NOT_WORDS: Record<LocaleId, readonly string[]> = {
  en: [
    "promo code", "promotional code", "discount code", "coupon code", "voucher code", "gift card code", "gift code", "referral code",
    "postal code", "zip code", "area code", "country code", "tracking code", "product code", "item code", "SKU code", "tax code",
    "bank code", "SWIFT code", "IBAN code", "sort code", "QR code", "bar code", "source code", "dress code", "error code",
    "status code", "code of conduct", "code of ethics", "code of practice",
  ],
  es: [
    "código promocional", "código de promoción", "código de descuento", "código de cupón", "código del cupón", "código de regalo",
    "código de la tarjeta de regalo", "código de referido", "código postal", "código de área", "código de país", "código del país",
    "código de seguimiento", "código de rastreo", "código de producto", "código del producto", "código de artículo", "código SKU",
    "código fiscal", "código bancario", "código SWIFT", "código IBAN", "código QR", "código de barras", "código fuente",
    "código de error", "código de vestimenta", "código de conducta", "código ético", "código de ética", "código civil",
    "código penal",
  ],
};

/**
 * Plan 394: labels that name another kind of number ("Invoice No. 482913", "Factura Nº 482913"): a six-digit number
 * right after one is not a code. Each may be followed by a number sign ("no.", "nº", "number", "número", "#") and ":".
 */
export const CODE_NOT_LABELS: Record<LocaleId, readonly string[]> = {
  en: ["invoice", "order", "account", "acct", "reference", "ref", "registry", "registration", "reg", "ISO", "case", "ticket", "policy", "customer", "member", "contract", "tax ID", "VAT", "booking"],
  es: ["factura", "pedido", "orden", "cuenta", "referencia", "ref", "registro", "expediente", "póliza", "contrato", "cliente", "socio", "ticket", "CIF", "NIF", "NIT", "RUT", "RUC", "DNI", "folio", "tomo", "reserva"],
};
