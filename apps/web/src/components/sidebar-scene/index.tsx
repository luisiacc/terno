import type { SceneId } from "@terno/ui/themes/registry";
import { cn } from "@terno/ui/lib/utils";
import { useAppearance } from "~/lib/appearance";
import { FirstSnowScene } from "./first-snow";
import { GlassBaubleScene } from "./glass-bauble";
import "./scene.css";

const SCENES: Record<SceneId, () => React.JSX.Element> = { "first-snow": FirstSnowScene, "glass-bauble": GlassBaubleScene };

/**
 * Plan 465: the painted palette's scene, in the room the sidebar's rows leave between them and its footer: pinned to the
 * bottom, never over a control (it only takes the space the nav doesn't need) and nothing at all under 120 px of room.
 * Decorative (hidden from screen readers), and still: its motion is the First snowfall switch, which finds it by
 * `data-sidebar-scene` and moves its `data-part`s, and a hover over its moon or tree (hover.ts), the only pointer it takes. A custom palette has none (`useAppearance().scene`).
 */
export function SidebarScene() {
  const scene = useAppearance((s) => s.scene);
  if (!scene) return null;
  const Scene = SCENES[scene];
  return (
    <div data-sidebar-scene={scene} data-testid="sidebar-scene" aria-hidden className="pointer-events-none relative min-h-0 flex-[1_1_0] overflow-hidden [container-type:size] select-none">
      <div className="absolute inset-x-0 bottom-0 h-full max-h-51 [@container(max-height:120px)]:hidden [&>svg]:size-full">
        <Scene />
      </div>
    </div>
  );
}

/** A palette card's hint of its scene: a small fir and its star at the foot of the swatch's sidebar (ThemePreview) */
export function SceneSwatch({ scene, compact }: { scene: SceneId; compact?: boolean }) {
  const [fir, star] = scene === "first-snow" ? ["var(--scene-pine)", "var(--scene-gold)"] : ["var(--scene-fir)", "var(--scene-gold)"];
  return (
    <svg viewBox="0 0 16 20" aria-hidden focusable="false" className={cn("self-center", compact ? "h-3 w-2.5" : "mt-1 h-4 w-3.5")} data-testid={`scene-swatch-${scene}`}>
      <path d="M8 3 3 10h2.5L2 15h12l-3.5-5H13z" fill={fir} />
      <path d="M7 15h2v3H7z" fill={scene === "first-snow" ? "var(--scene-shade)" : "var(--scene-edge)"} />
      <path d="m8 0 .9 1.8 2 .3-1.5 1.4.4 2L8 4.6l-1.8.9.4-2-1.5-1.4 2-.3z" fill={star} />
    </svg>
  );
}
