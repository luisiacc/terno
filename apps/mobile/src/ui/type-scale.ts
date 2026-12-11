import type { TextStyle } from "react-native";

/** A role of the phone's type scale (plan 397 §1); a screen takes a role, never a bare size */
export type TypeRole = "largeTitle" | "title" | "title3" | "headline" | "body" | "callout" | "subhead" | "footnote" | "caption";

type RoleStyle = Pick<TextStyle, "fontSize" | "lineHeight" | "fontWeight" | "letterSpacing">;

/** iOS's text styles at the default size (design kit.css): SF's tracking, its semibold headlines */
const IOS: Record<TypeRole, RoleStyle> = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700", letterSpacing: 0.4 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: 0.36 },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: "600", letterSpacing: 0.38 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.43 },
  body: { fontSize: 17, lineHeight: 22, letterSpacing: -0.43 },
  callout: { fontSize: 16, lineHeight: 21, letterSpacing: -0.31 },
  subhead: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24 },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: -0.08 },
  caption: { fontSize: 12, lineHeight: 16 },
};

/**
 * Plan 384 §4: Material 3's type scale for the same roles on Android (Roboto): headline small and medium for the titles,
 * title large and medium, body large, medium and small, label small. Roboto's own tracking, never SF's negative one, and
 * regular or medium weights (Material's bold is the title's 500, not iOS's semibold).
 */
const ANDROID: Record<TypeRole, RoleStyle> = {
  largeTitle: { fontSize: 28, lineHeight: 36, fontWeight: "400", letterSpacing: 0 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: "400", letterSpacing: 0 },
  title3: { fontSize: 22, lineHeight: 28, fontWeight: "400", letterSpacing: 0 },
  headline: { fontSize: 16, lineHeight: 24, fontWeight: "500", letterSpacing: 0.15 },
  body: { fontSize: 16, lineHeight: 24, letterSpacing: 0.5 },
  callout: { fontSize: 16, lineHeight: 24, letterSpacing: 0.5 },
  subhead: { fontSize: 14, lineHeight: 20, letterSpacing: 0.25 },
  footnote: { fontSize: 12, lineHeight: 16, letterSpacing: 0.4 },
  caption: { fontSize: 11, lineHeight: 16, fontWeight: "500", letterSpacing: 0.5 },
};

export const typeScale = (os: string): Record<TypeRole, RoleStyle> => (os === "android" ? ANDROID : IOS);
