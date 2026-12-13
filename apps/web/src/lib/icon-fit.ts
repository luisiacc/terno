/**
 * Plan 252: measuring a website's icon in the renderer, by drawing it on a canvas; what the pixels say is the shared
 * `classify` (`@terno/client/icon-fit`, the phone's too, plan 445).
 */
import { classify, FIT_PX, WHOLE, type IconFit } from "@terno/client/icon-fit";

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;

/** The fit of an icon's `data:` URL; the whole image as a mark when it can't be measured (no DOM, a bad image). */
export async function measureIcon(url: string): Promise<IconFit> {
  if (typeof Image === "undefined" || typeof document === "undefined" || typeof document.createElement !== "function") return WHOLE;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const [w, h] = [img.naturalWidth || FIT_PX, img.naturalHeight || FIT_PX];
    if (!ctx) {
      canvas = document.createElement("canvas");
      canvas.width = canvas.height = FIT_PX;
      ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return WHOLE;
    }
    const s = FIT_PX / Math.max(w, h);
    ctx.clearRect(0, 0, FIT_PX, FIT_PX);
    ctx.drawImage(img, (FIT_PX - w * s) / 2, (FIT_PX - h * s) / 2, w * s, h * s);
    return classify(ctx.getImageData(0, 0, FIT_PX, FIT_PX).data, FIT_PX);
  } catch {
    return WHOLE;
  }
}
