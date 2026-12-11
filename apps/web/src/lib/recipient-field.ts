// moved to @terno/client (plan 383): the phone's chips are the same model
export * from "@terno/client/recipient-field";

/** Send asks a field (the DOM event on it) to show its first invalid recipient (plan 34 §2.6). */
export const SELECT_INVALID = "terno:recipient-select-invalid";
