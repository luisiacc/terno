/** Same anchor the demo seed uses, so relative dates are stable. */
export const E2E_NOW = Date.UTC(2026, 9, 22, 15, 30);
export const TEMPLATE_ENV = "TERNO_E2E_TEMPLATE_DB";
/** Plan 161, pass 2: a snack's Undo names both of its keys, the platform's undo first (⌘Z here, Ctrl+Z elsewhere) and z. */
export const UNDO_KEYS = /^(Meta|Control)\+Z Z$/;
/** plans 297, 298: the checkout the fake Terno server of `backendOptions.pro` hands out (never opened: the backend records it) */
export const E2E_CHECKOUT = "https://checkout.creem.io/p/terno-e2e";
