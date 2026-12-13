import { placeIcon } from "@terno/client/icon-fit";
import type { ShownIcon } from "@terno/client/sender-icons";
import { memo, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { SvgXml } from "react-native-svg";
import { useIconFailed, useSenderIcon } from "../lib/sender-icons";
import { usePalette } from "../theme";
import { useReduceMotion } from "./reduce-motion";

const SVG_PREFIX = "data:image/svg+xml;base64,";

/**
 * The icon layer (plan 252, as the desktop's): empty until an icon arrives, then a muted plate the avatar's size with the
 * icon on it: a fill in an inset disc (a hairline when its edge is near white or black), a mark at its own size. It fades
 * in within the motion cap only when it arrives after this sender showed (a recycled row's cached icon shows at once);
 * none with Reduce Motion. An image that doesn't decode goes back to initials.
 */
export const SenderIcon = memo(function SenderIcon({ email, size }: { email: string; size: number }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const failed = useIconFailed();
  const icon = useSenderIcon(email, true);
  // what this sender showed first (a recycled row is a new sender): an icon there from the start never fades
  const [first, setFirst] = useState({ email, url: icon?.url ?? null });
  if (first.email !== email) setFirst({ email, url: icon?.url ?? null });
  if (!icon) return null;
  const fade = !reduced && first.email === email && icon.url !== first.url;
  return (
    <Animated.View key={icon.url} entering={fade ? FadeIn.duration(100) : undefined} style={[StyleSheet.absoluteFill, styles.plate, { backgroundColor: p.fill, borderRadius: size / 2 }]}>
      <Placed icon={icon} size={size} hair={p.hair} onError={() => failed(email)} />
    </Animated.View>
  );
});

function Placed({ icon, size, hair, onError }: { icon: ShownIcon; size: number; hair: string; onError: () => void }) {
  const at = placeIcon({ fit: icon.fit, px: icon.ref.px, photo: icon.ref.photo }, size);
  const image = <Picture url={icon.url} side={at.side} left={at.left} top={at.top} onError={onError} />;
  if (at.disc === null) return image;
  return (
    <View style={[styles.disc, { width: at.disc, height: at.disc, borderRadius: at.disc / 2 }]}>
      {image}
      {at.ring ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: at.disc / 2, borderWidth: StyleSheet.hairlineWidth, borderColor: hair }]} /> : null}
    </View>
  );
}

/** a raster through Image (PNG, JPEG, WebP, ICO); an SVG through react-native-svg (the backend's sanitizer let it through) */
function Picture({ url, side, left, top, onError }: { url: string; side: number; left: number; top: number; onError: () => void }) {
  const box = { position: "absolute" as const, width: side, height: side, left, top };
  if (url.startsWith(SVG_PREFIX)) {
    let xml: string | null = null;
    try {
      xml = new TextDecoder().decode(Uint8Array.from(atob(url.slice(SVG_PREFIX.length)), (c) => c.charCodeAt(0)));
    } catch {
      xml = null;
    }
    if (xml === null) return null;
    return (
      <View style={box}>
        <SvgXml xml={xml} width={side} height={side} onError={onError} />
      </View>
    );
  }
  return <Image source={{ uri: url }} style={box} resizeMode="contain" fadeDuration={0} onError={onError} />;
}

const styles = StyleSheet.create({
  plate: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  disc: { overflow: "hidden" },
});
