import { writeFileSync } from "node:fs";
import path from "node:path";

import { GlobalFonts, createCanvas, loadImage } from "@napi-rs/canvas";
import type { SKRSContext2D } from "@napi-rs/canvas";

import { FONTS_DIR, SLIDE_HEIGHT, SLIDE_WIDTH } from "./config.js";
import type { Script } from "./types.js";

const BOLD = "MontserratBold";
const SEMI = "MontserratSemi";

const SIDE_PADDING = 96;
const LINE_HEIGHT = 1.32;

// TikTok draws its own chrome over the photo: username, caption and music ticker along
// the bottom, and the like/comment/share column down the right. Text is kept out of both.
const BOTTOM_PADDING = 380;
const RIGHT_SAFE_AREA = 170;

let fontsReady = false;

// Fonts ship in the repo rather than coming from the OS, so local renders and CI renders
// are byte-identical instead of silently picking different system faces.
function registerFonts(): void {
  if (fontsReady) return;
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, "Montserrat-Bold.ttf"), BOLD);
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, "Montserrat-SemiBold.ttf"), SEMI);
  fontsReady = true;
}

export async function composeSlides(
  script: Script,
  backgrounds: string[],
  outDir: string,
): Promise<string[]> {
  registerFonts();
  const files: string[] = [];

  for (const slide of script.slides) {
    const background = backgrounds[slide.n - 1];
    if (!background) throw new Error(`No background generated for slide ${slide.n}`);

    const isHook = slide.n === 1;
    const canvas = createCanvas(SLIDE_WIDTH, SLIDE_HEIGHT);
    const ctx = canvas.getContext("2d");

    drawCover(ctx, await loadImage(background));
    drawScrim(ctx, isHook);
    drawText(ctx, isHook ? script.hook : slide.text, isHook);
    drawCounter(ctx, slide.n, script.slides.length);

    const file = path.join(outDir, `${String(slide.n).padStart(2, "0")}.png`);
    writeFileSync(file, await canvas.encode("png"));
    files.push(file);
    console.log(`  [slide] ${path.basename(file)}`);
  }

  return files;
}

/** Scales the background to fill 9:16 and centre-crops the overflow. */
function drawCover(ctx: SKRSContext2D, image: Awaited<ReturnType<typeof loadImage>>): void {
  const scale = Math.max(SLIDE_WIDTH / image.width, SLIDE_HEIGHT / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  ctx.drawImage(image, (SLIDE_WIDTH - width) / 2, (SLIDE_HEIGHT - height) / 2, width, height);
}

/** Dark gradient behind the text. Without it, light backgrounds swallow white type. */
function drawScrim(ctx: SKRSContext2D, isHook: boolean): void {
  if (isHook) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
    return;
  }
  const gradient = ctx.createLinearGradient(0, SLIDE_HEIGHT * 0.38, 0, SLIDE_HEIGHT);
  gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
  gradient.addColorStop(0.55, "rgba(0, 0, 0, 0.62)");
  gradient.addColorStop(1, "rgba(0, 0, 0, 0.88)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
}

function drawText(ctx: SKRSContext2D, text: string, isHook: boolean): void {
  const maxWidth = SLIDE_WIDTH - SIDE_PADDING * 2 - (isHook ? 0 : RIGHT_SAFE_AREA);
  const maxHeight = isHook ? SLIDE_HEIGHT * 0.5 : SLIDE_HEIGHT * 0.36;
  const family = isHook ? BOLD : SEMI;

  let size = isHook ? 96 : 62;
  let lines = wrap(ctx, text, maxWidth, size, family);
  while (size > 28 && lines.length * size * LINE_HEIGHT > maxHeight) {
    size -= 2;
    lines = wrap(ctx, text, maxWidth, size, family);
  }

  const blockHeight = lines.length * size * LINE_HEIGHT;
  const startY = isHook
    ? (SLIDE_HEIGHT - blockHeight) / 2 + size
    : SLIDE_HEIGHT - BOTTOM_PADDING - blockHeight + size;

  ctx.font = `${size}px ${family}`;
  ctx.textAlign = isHook ? "center" : "left";
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 3;

  const x = isHook ? SLIDE_WIDTH / 2 : SIDE_PADDING;
  lines.forEach((line, i) => {
    ctx.fillText(line, x, startY + i * size * LINE_HEIGHT);
  });

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function drawCounter(ctx: SKRSContext2D, current: number, total: number): void {
  ctx.font = `34px ${SEMI}`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.fillText(`${current}/${total}`, SLIDE_WIDTH - SIDE_PADDING, 110);
}

function wrap(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  size: number,
  family: string,
): string[] {
  ctx.font = `${size}px ${family}`;
  const lines: string[] = [];
  let current = "";

  for (const word of text.split(/\s+/)) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}
