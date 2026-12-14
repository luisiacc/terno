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
    // plan 452: a code that names who or where, not a one-time code
    "customer code", "client code", "member code", "employee code", "branch code", "store code", "reference code",
  ],
  es: [
    "código promocional", "código de promoción", "código de descuento", "código de cupón", "código del cupón", "código de regalo",
    "código de la tarjeta de regalo", "código de referido", "código postal", "código de área", "código de país", "código del país",
    "código de seguimiento", "código de rastreo", "código de producto", "código del producto", "código de artículo", "código SKU",
    "código fiscal", "código bancario", "código SWIFT", "código IBAN", "código QR", "código de barras", "código fuente",
    "código de error", "código de vestimenta", "código de conducta", "código ético", "código de ética", "código civil",
    "código penal", "código de cliente", "código de socio", "código de empleado", "código de sucursal", "código de tienda",
    "código de referencia",
  ],
};

/**
 * Plan 394: labels that name another kind of number ("Invoice No. 482913", "Factura Nº 482913"): a six-digit number
 * right after one is not a code. Each may be followed by a number sign ("no.", "nº", "number", "número", "#") and ":".
 */
export const CODE_NOT_LABELS: Record<LocaleId, readonly string[]> = {
  en: ["invoice", "order", "account", "acct", "reference", "ref", "registry", "registration", "reg", "ISO", "case", "ticket", "policy", "customer", "member", "contract", "tax ID", "VAT", "booking", "transaction", "transaction ID", "request ID"],
  es: ["factura", "pedido", "orden", "cuenta", "referencia", "ref", "registro", "expediente", "póliza", "contrato", "cliente", "socio", "ticket", "CIF", "NIF", "NIT", "RUT", "RUC", "DNI", "folio", "tomo", "reserva", "transacción", "ID de transacción", "ID de solicitud"],
};

/**
 * Plan 452: more labels, for four- and eight-digit numbers only (they are a card's last four, a phone or an address far
 * more often than a code; "verify your phone number: 482913" still gives six digits). With these, and with
 * CODE_NOT_LABELS, a four- or eight-digit number after any label is no code, "your" or not ("your account 4242").
 */
export const CODE_NOT_LABELS_SHORT: Record<LocaleId, readonly string[]> = {
  en: [
    "card", "Visa", "Mastercard", "Amex", "ending in", "ends in", "ending", "last four digits", "last 4 digits", "last four", "ID", "PIN",
    "phone", "telephone", "tel", "call", "call us", "contact us", "text us", "fax", "mobile", "cell", "WhatsApp", "support", "contact", "suite", "ste", "apt", "apartment", "floor", "room", "PO box",
  ],
  es: [
    "tarjeta", "terminada en", "termina en", "terminación", "últimos cuatro dígitos", "últimos 4 dígitos", "teléfono", "tel", "llama al",
    "llámanos al", "llámanos", "contáctanos", "escríbenos", "celular", "móvil", "fax", "WhatsApp", "soporte", "contacto", "oficina", "piso", "apto", "apartamento", "local", "apartado",
  ],
};

/**
 * Plan 452: words that, between a code word and a four- or eight-digit number, say the number is a time, a date or
 * something else ("code expires at 1730", "válido hasta 2030"). Six digits don't need them.
 */
export const CODE_NOT_BEFORE: Record<LocaleId, readonly string[]> = {
  en: ["at", "until", "till", "before", "after", "since", "through", "between", "expires", "expire", "expired", "expiring", "valid", "ends", "ending", "last"],
  es: ["a las", "hasta", "antes", "después", "desde", "entre", "vence", "vencimiento", "expira", "caduca", "válido", "válida", "termina", "terminada", "últimos", "a partir"],
};

/** Plan 452: words right after a four- or eight-digit number that make it a quantity ("1440 minutes", "5000 colones"). */
export const CODE_NOT_UNITS: Record<LocaleId, readonly string[]> = {
  en: ["hours", "hour", "hrs", "hr", "minutes", "minute", "mins", "min", "seconds", "days", "dollars", "euros", "pounds", "points", "pts", "miles", "items", "people"],
  es: ["horas", "hora", "minutos", "minuto", "segundos", "días", "dólares", "euros", "pesos", "colones", "soles", "puntos", "millas", "personas"],
};
