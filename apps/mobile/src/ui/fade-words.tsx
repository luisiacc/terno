import { useEffect, useRef, useState } from "react";
import { Text, type StyleProp, type TextStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { fadeDone, fadeStart, fadeTo, fading, type Fade } from "../lib/fade";

/** a step every 50 ms: a word reaches the ink within the motion cap (100 ms) */
const STEP_MS = 50;

/**
 * A model's words as they come (plan 380: the desktop's word fade-in): what's new shows faint and reaches the ink in two
 * steps, the text staying one run (selectable, read whole by VoiceOver). With Reduce Motion the words are simply there.
 */
export function FadeWords({ text, color, style, selectable }: { text: string; color: string; style?: StyleProp<TextStyle>; selectable?: boolean }) {
  const reduced = useReducedMotion();
  const [held, setHeld] = useState<Fade>(() => fadeStart(text));
  const fade = reduced ? fadeDone(text) : held.text === text ? held : fadeTo(held, text, false);
  // the steps keep their pace while words stream in faster than a step (a timer restarted by each would never fire)
  const latest = useRef(text);
  latest.current = text;
  const moving = !reduced && fading(fade);
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setHeld((f) => fadeTo(f, latest.current, true)), STEP_MS);
    return () => clearInterval(timer);
  }, [moving]);
  return (
    <Text selectable={selectable} style={[style, { color }]}>
      {text.slice(0, fade.settled)}
      {fade.mid > fade.settled ? <Text style={{ color: faint(color, "a6") }}>{text.slice(fade.settled, fade.mid)}</Text> : null}
      {text.length > fade.mid ? <Text style={{ color: faint(color, "4d") }}>{text.slice(fade.mid)}</Text> : null}
    </Text>
  );
}

/** the ink at an alpha (a #rrggbb color; any other is left as it is) */
const faint = (color: string, alpha: string): string => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color);
