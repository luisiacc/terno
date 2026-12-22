import { placeIcon } from "@terno/client/icon-fit";
import type { ShownIcon } from "@terno/client/sender-icons";
import { memo, useEffect, useMemo, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { SvgXml } from "react-native-svg";
import { useIconFailed, useSenderIcon } from "../lib/sender-icons";
import { isSvgUrl, svgToDraw } from "../lib/svg-icon";
import { usePalette, useScheme } from "../theme";
import { useReduceMotion } from "./reduce-motion";

/**
 * The icon layer (plan 252, as the desktop's): empty until an icon arrives, then a muted plate the avatar's size with the
 * icon on it: a fill in an inset disc (a hairline when its edge is near white or black), a mark at its own size. It fades
 * in within the motion cap only when it arrives after this sender showed (a recycled row's cached icon shows at once);
 * none with Reduce Motion. An image that doesn't decode goes back to initials. In dark a mark has the desktop's faint halo
 * in the secondary ink, so a black logo (GitHub's) keeps its edge on the dark plate (iOS draws it from the image's alpha).
 */
export const SenderIcon = memo(function SenderIcon({ email, size }: { email: string; size: number }) {
  const p = usePalette();
  const dark = useScheme() === "dark";
  const reduced = useReduceMotion();
  const failed = useIconFailed();
  const icon = useSenderIcon(email, true);
  // what this sender showed first (a recycled row is a new sender): an icon there from the start never fades
  const [first, setFirst] = useState({ email, url: icon?.url ?? null });
  if (first.email !== email) setFirst({ email, url: icon?.url ?? null });
  // an SVG's text, decoded once per icon; null: one the phone won't draw (Codex's review, 1), which goes back to initials
  const svg = useMemo(() => (icon && isSvgUrl(icon.url) ? svgToDraw(icon.url) : undefined), [icon]);
  useEffect(() => {
    if (svg === null) failed(email);
  }, [svg, failed, email]);
  if (!icon || svg === null) return null;
  const fade = !reduced && first.email === email && icon.url !== first.url;
  return (
    <Animated.View key={icon.url} entering={fade ? FadeIn.duration(100) : undefined} style={[StyleSheet.absoluteFill, styles.plate, { backgroundColor: p.plate, borderRadius: size / 2 }]}>
      <Placed icon={icon} svg={svg} size={size} hair={p.hair} halo={dark ? p.ink2 : null} onError={() => failed(email)} />
    </Animated.View>
  );
});

function Placed({ icon, svg, size, hair, halo, onError }: { icon: ShownIcon; svg: string | undefined; size: number; hair: string; halo: string | null; onError: () => void }) {
  const at = placeIcon({ fit: icon.fit, px: icon.ref.px, photo: icon.ref.photo }, size);
  if (at.disc === null) return <Picture url={icon.url} svg={svg} side={at.side} left={at.left} top={at.top} halo={halo} onError={onError} />;
  const image = <Picture url={icon.url} svg={svg} side={at.side} left={at.left} top={at.top} halo={null} onError={onError} />;
  return (
    <View style={[styles.disc, { width: at.disc, height: at.disc, borderRadius: at.disc / 2 }]}>
      {image}
      {at.ring ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: at.disc / 2, borderWidth: StyleSheet.hairlineWidth, borderColor: hair }]} /> : null}
    </View>
  );
}

/** a raster through Image (PNG, JPEG, WebP, ICO); an SVG (`svg`, its text, checked by `svgToDraw`) through react-native-svg */
function Picture({ url, svg, side, left, top, halo, onError }: { url: string; svg: string | undefined; side: number; left: number; top: number; halo: string | null; onError: () => void }) {
  const box = { position: "absolute" as const, width: side, height: side, left, top, ...(halo !== null && { shadowColor: halo, shadowOpacity: 1, shadowRadius: 0.5, shadowOffset: { width: 0, height: 0 } }) };
  if (svg !== undefined) {
    return (
      <View style={box}>
        <SvgXml xml={svg} width={side} height={side} onError={onError} />
      </View>
    );
  }
  return <Image source={{ uri: url }} style={box} resizeMode="contain" fadeDuration={0} onError={onError} />;
}

const styles = StyleSheet.create({
  plate: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  disc: { overflow: "hidden" },
});
