/** Plan 403. Compose measured slices of the actual app. All coordinates below are in the Inbox's CSS pixels. */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { type Box, encode, out } from "./lib";

interface Capture {
  inbox: { three: Box[] };
  wm: { content: Box; three: Box[]; paper: string };
  scale: number;
  window: { width: number; height: number };
}

const FPS = 30;
const FRAMES = 148;
const desktop = [{ suffix: "", width: 1920 }, { suffix: "-uhd", width: 3456 }];

const phone = [{ suffix: "-phone", width: 1440 }];
const cuts = (["light", "dark"] as const).flatMap(mode => [{ mode, mobile: false }, { mode, mobile: true }]);

export async function renderFilm(raw: string) {
  const browser = await chromium.launch();
  try {
    for (const { mode, mobile } of cuts) {
      const g: Capture = JSON.parse(readFileSync(join(raw, mode + ".json"), "utf8"));
      for (const rows of [g.inbox.three, g.wm.three]) {
        if (rows.length !== 3 || rows.some((row, i) => i && row.y < rows[i - 1]!.y + rows[i - 1]!.height)) throw new Error("Expected three ordered, distinct rows");
      }
      const page = await browser.newPage();
      // tsx adds a function-name helper to callbacks serialized into the capture page.
      await page.addScriptTag({ content: "window.__name = (fn) => fn" });
      const dir = join(raw, mobile ? mode + "-phone" : mode);
      mkdirSync(dir, { recursive: true });
      const capture = (name: string) => join(raw, "captures", `${name}-${mode}.png`);
      const source = (name: string) => "data:image/png;base64," + readFileSync(capture(name)).toString("base64");
      if (!mobile) copyFileSync(capture("inbox"), join(raw, `flow-${mode}.png`));
      const frame = await page.evaluateHandle(async ({ g, mode, inbox, matters, mobile }) => {
        const load = async (src: string) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          return image;
        };
        const [mail, feed] = await Promise.all([load(inbox), load(matters)]);
        const { width: w, height: h } = g.window;
        const canvas = document.createElement("canvas");
        const ratio = mobile ? 1 : g.scale;
        canvas.width = w * ratio;
        canvas.height = h * ratio;
        const ctx = canvas.getContext("2d", { alpha: false })!;
        ctx.scale(ratio, ratio);
        ctx.imageSmoothingQuality = "high";
        const soft = document.createElement("canvas");
        soft.width = canvas.width;
        soft.height = canvas.height;
        const bg = soft.getContext("2d")!;
        // Canvas filters and shadows use backing pixels, independent of the transform.
        const density = ratio / (1920 / w);
        bg.filter = `blur(${6 * density}px)`;
        bg.drawImage(mail, -8 * density, -8 * density, soft.width + 16 * density, soft.height + 16 * density);
        bg.fillStyle = mode === "light" ? "rgba(34,55,89,.2)" : "rgba(3,9,23,.52)";
        bg.fillRect(0, 0, soft.width, soft.height);
        const area = g.wm.content;
        const scale = 1.56;
        const left = (w - area.width * scale) / 2;
        const top = (h - area.height * scale) / 2;
        const ease = (t: number, start: number, length: number) => {
          const x = Math.max(0, Math.min(1, (t - start) / length));
          return x * x * x * (10 + x * (-15 + 6 * x));
        };
        const mix = (a: number, b: number, k: number) => a + (b - a) * k;
        const card = (x: number, y: number, width: number, height: number, radius: number, depth: number) => {
          ctx.beginPath();
          ctx.roundRect(x, y, width, height, radius);
          ctx.save();
          ctx.shadowColor = `rgba(7,19,45,${0.29 * depth})`;
          ctx.shadowBlur = 44 * depth * density;
          ctx.shadowOffsetY = 13 * depth * density;
          ctx.fillStyle = g.wm.paper;
          ctx.fill();
          ctx.restore();
          ctx.clip();
        };
        const slice = (image: HTMLImageElement, box: Box, x: number, y: number, k: number) =>
          ctx.drawImage(image, box.x * g.scale, box.y * g.scale, box.width * g.scale, box.height * g.scale, x, y, box.width * k, box.height * k);
        // Phone cut. Start on the full desktop, push into its Inbox, then stack the three
        // measured message rows under the unread count. Keep the action text at reading size.
        const drawPhone = (time: number) => {
          const zoom = ease(time, .65, .82);
          const focus = ease(time, 1.28, .32);
          const sheet = ease(time, 2.98, .58);
          const first = g.inbox.three[0]!;
          const x = (480 - first.width) / 2;
          const view = mix(1 / 3, 1, zoom);
          ctx.save();
          ctx.scale(3, 3);
          ctx.drawImage(mail, (x - first.x) * zoom, 0, w * view, h * view);
          ctx.fillStyle = g.wm.paper;
          ctx.globalAlpha = focus;
          ctx.fillRect(0, 0, 480, 300);
          ctx.globalAlpha = focus * (1 - sheet);
          slice(mail, { ...first, y: 4, height: 65 }, x, 6, 1);
          ctx.globalAlpha = sheet;
          slice(feed, { ...area, width: 440, height: 86 }, 19, 22, 1);
          g.inbox.three.forEach((row, i) => {
            const lift = ease(time, 1.6 + i * .31, .4);
            const resolve = ease(time, 2.91 + i * .24, .59);
            const y = mix(80 + i * 67 + 32 * (1 - lift), 22 + g.wm.three[i]!.y - area.y, resolve);
            ctx.save();
            ctx.globalAlpha = lift * (1 - ease(resolve, 0, .43));
            card(x, y, row.width, row.height, 10, .25);
            slice(mail, row, x, y, 1);
            ctx.fillStyle = mode === "light" ? "#3189ff24" : "#67abff38";
            ctx.fillRect(x, y, row.width * lift, row.height);
            ctx.restore();
            ctx.globalAlpha = ease(resolve, .56, .44);
            slice(feed, { ...g.wm.three[i]!, width: 440 }, 19, y, 1);
          });
          ctx.restore();
        };
        return (time: number) => {
          if (mobile) {
            drawPhone(time);
            return canvas.toDataURL("image/png").split(",")[1]!;
          }
          ctx.drawImage(mail, 0, 0, w, h);
          // As each card leaves its slot, only the defocused Inbox should remain behind it.
          ctx.fillStyle = g.wm.paper;
          g.inbox.three.forEach((row, i) => {
            if (time > 2.26 + i * .09) ctx.fillRect(row.x, row.y, row.width, row.height);
          });
          ctx.save();
          ctx.globalAlpha = .64 * ease(time, 1.3, 1.05) + .36 * ease(time, 2.4, .8);
          ctx.drawImage(soft, 0, 0, w, h);
          ctx.restore();
          const sheet = ease(time, 2.92, .62);
          if (sheet) {
            ctx.save();
            ctx.globalAlpha = sheet;
            ctx.translate(0, 24 * (1 - sheet));
            card(left - 58, top - 58, w - 2 * left + 116, h - 2 * top + 116, 26, 1.5);
            // The title and footer arrive behind the moving rows. Each line is painted only by its own row.
            const first = g.wm.three[0]!;
            const last = g.wm.three[2]!;
            const footer = last.y + last.height;
            ctx.globalAlpha = ease(time, 3.32, .38);
            slice(feed, { ...area, height: first.y - area.y }, left, top, scale);
            ctx.globalAlpha = ease(time, 4.1, .36);
            slice(feed, { ...area, y: footer, height: area.y + area.height - footer }, left, top + (footer - area.y) * scale, scale);
            ctx.restore();
          }
          g.inbox.three.forEach((row, i) => {
            const lift = ease(time, .65 + i * .47, .48);
            if (!lift) return;
            const gather = ease(time, 2.26 + i * .09, .95);
            const resolve = ease(time, 3.18 + i * .21, .68);
            const target = g.wm.three[i]!;
            const k = mix(1 + lift * .28, 1.52, gather);
            const width = mix(row.width * k, target.width * scale, ease(resolve, 0, .6));
            const height = mix(row.height * k, target.height * scale, resolve);
            const cx = mix(row.x + row.width / 2 + 28 * lift, w / 2, gather);
            const cy = mix(mix(row.y + row.height / 2, h / 2 + (i - 1) * 116, gather), top + (target.y + target.height / 2 - area.y) * scale, resolve);
            ctx.save();
            // Keep the moving text opaque so it never blends with the original underneath.
            card(cx - width / 2, cy - height / 2, width, height, 15 * lift, lift * (1 - resolve));
            // Carry the sender toward the new left edge, clearing the old subject before its action appears.
            const x = cx - width / 2;
            ctx.globalAlpha = 1 - ease(resolve, .09, .36);
            slice(mail, row, x, cy - row.height * k / 2, k);
            ctx.globalAlpha = lift * (1 - resolve);
            ctx.fillStyle = mode === "light" ? "#3189ff24" : "#67abff38";
            ctx.fillRect(cx - width / 2, cy - height / 2, width * lift, height);
            ctx.globalAlpha = ease(resolve, .52, .46);
            slice(feed, target, x, cy - target.height * scale / 2, scale);
            ctx.restore();
          });
          return canvas.toDataURL("image/png").split(",")[1]!;
        };
      }, { g, mode, mobile, inbox: source("inbox"), matters: source("wm") });
      for (let i = 0; i < FRAMES; i++) {
        const file = join(dir, i + ".png");
        // The still opening is already available at native resolution.
        if (!mobile && i / FPS <= .65) copyFileSync(capture("inbox"), file);
        else writeFileSync(file, Buffer.from(await frame.evaluate((draw, t) => draw(t), i / FPS), "base64"));
      }
      await page.close();
      const outputs = (mobile ? phone : desktop).flatMap(({ suffix, width }) => [
        "-vf", `scale=${width}:-2:flags=lanczos+accurate_rnd:out_color_matrix=bt709`,
        "-frames:v", String(FRAMES), "-an", "-c:v", "libx264", "-threads", "6", "-preset", "medium",
        "-crf", "15", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-movflags", "+faststart",
        join(raw, `flow-${mode}${suffix}.mp4`),
      ]);
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", String(FPS), "-i", join(dir, "%d.png"), ...outputs]);
      console.log(`Rendered ${mode} ${mobile ? "phone" : "desktop"}`);
    }
  } finally {
    await browser.close();
  }
  encode(raw, { only: ["flow"], scale: 3, lossless: true });
  for (const { mode, mobile } of cuts) {
    for (const { suffix } of mobile ? phone : desktop) {
      const file = `flow-${mode}${suffix}.mp4`;
      renameSync(join(raw, file), join(out, file));
    }
  }
}
