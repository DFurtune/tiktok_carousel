import { writeFileSync } from "node:fs";
import path from "node:path";

import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { SKRSContext2D } from "@napi-rs/canvas";

import { ACCENT, CTA_BLUR_PX, SLIDE_HEIGHT, SLIDE_WIDTH } from "./config.js";
import { BOLD, LINE_HEIGHT, SEMI, drawLines, layout, registerFonts } from "./text.js";
import type { Word } from "./text.js";
import type { Script } from "./types.js";

const SIDE_PADDING = 88;
const BOTTOM_PADDING = 128;
const BAR_WIDTH = 84;
const BAR_HEIGHT = 10;
const BAR_GAP = 34;
const TITLE_SIZE = 52;
const TITLE_GAP = 40;

export async function composeSlides(
  script: Script,
  backgrounds: string[],
  outDir: string,
  ctaText: string,
  title: string,
): Promise<string[]> {
  const files: string[] = [];
  const total = script.slides.length + 1;

  for (const slide of script.slides) {
    const background = backgrounds[slide.n - 1];
    if (!background) throw new Error(`No background generated for slide ${slide.n}`);
    const style: SlideStyle = slide.n === 1 ? { centred: true, title } : { centred: false };
    files.push(await renderSlide(outDir, slide.n, total, background, slide.text, style));
  }

  const cover = backgrounds[0];
  if (!cover) throw new Error("No background to build the closing slide from");
  files.push(
    await renderSlide(outDir, total, total, cover, ctaText, {
      centred: true,
      blur: CTA_BLUR_PX,
      size: 68,
    }),
  );

  return files;
}

export interface SlideStyle {
  centred: boolean;
  blur?: number;
  size?: number;
  title?: string;
}

export async function renderSlide(
  outDir: string,
  n: number,
  total: number,
  background: string,
  text: string,
  style: SlideStyle,
): Promise<string> {
  registerFonts();
  const canvas = createCanvas(SLIDE_WIDTH, SLIDE_HEIGHT);
  const ctx = canvas.getContext("2d");

  drawCover(ctx, await loadImage(background), style.blur);
  drawScrim(ctx, style.centred);
  drawText(ctx, text, style);
  drawCounter(ctx, n, total);

  const file = path.join(outDir, `${String(n).padStart(2, "0")}.png`);
  writeFileSync(file, await canvas.encode("png"));
  console.log(`  [slide] ${path.basename(file)}`);
  return file;
}

function drawCover(
  ctx: SKRSContext2D,
  image: Awaited<ReturnType<typeof loadImage>>,
  blur?: number,
): void {
  const bleed = blur ? blur * 3 : 0;
  const scale = Math.max(
    (SLIDE_WIDTH + bleed * 2) / image.width,
    (SLIDE_HEIGHT + bleed * 2) / image.height,
  );
  const width = image.width * scale;
  const height = image.height * scale;

  if (blur) ctx.filter = `blur(${blur}px)`;
  ctx.drawImage(image, (SLIDE_WIDTH - width) / 2, (SLIDE_HEIGHT - height) / 2, width, height);
  ctx.filter = "none";
}

function drawScrim(ctx: SKRSContext2D, centred: boolean): void {
  if (centred) {
    const radial = ctx.createLinearGradient(0, 0, 0, SLIDE_HEIGHT);
    radial.addColorStop(0, "rgba(0, 0, 0, 0.62)");
    radial.addColorStop(0.5, "rgba(0, 0, 0, 0.5)");
    radial.addColorStop(1, "rgba(0, 0, 0, 0.72)");
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
    return;
  }
  const gradient = ctx.createLinearGradient(0, SLIDE_HEIGHT * 0.3, 0, SLIDE_HEIGHT);
  gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
  gradient.addColorStop(0.45, "rgba(0, 0, 0, 0.72)");
  gradient.addColorStop(1, "rgba(0, 0, 0, 0.94)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
}

function drawText(ctx: SKRSContext2D, raw: string, style: SlideStyle): void {
  const { centred } = style;
  const maxWidth = SLIDE_WIDTH - SIDE_PADDING * 2;
  const family = centred ? BOLD : SEMI;

  const title = style.title ? fitTitle(ctx, style.title, maxWidth) : undefined;
  const titleHeight = title ? title.lines.length * title.size * LINE_HEIGHT + TITLE_GAP : 0;

  const maxHeight = (centred ? SLIDE_HEIGHT * 0.48 : SLIDE_HEIGHT * 0.4) - titleHeight;
  let size = style.size ?? (centred ? 94 : 60);
  let lines = layout(ctx, raw, maxWidth, size, family);
  while (size > 28 && lines.length * size * LINE_HEIGHT > maxHeight) {
    size -= 2;
    lines = layout(ctx, raw, maxWidth, size, family);
  }

  const blockHeight = titleHeight + lines.length * size * LINE_HEIGHT;
  const top = centred
    ? (SLIDE_HEIGHT - blockHeight) / 2
    : SLIDE_HEIGHT - BOTTOM_PADDING - blockHeight;

  drawAccentBar(ctx, top - BAR_GAP - BAR_HEIGHT, centred);

  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;

  const box = { left: SIDE_PADDING, width: SLIDE_WIDTH - SIDE_PADDING * 2, centred };
  if (title) drawLines(ctx, { ...box, lines: title.lines, top, size: title.size, family: BOLD, colour: ACCENT });
  drawLines(ctx, { ...box, lines, top: top + titleHeight, size, family });

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function fitTitle(
  ctx: SKRSContext2D,
  raw: string,
  maxWidth: number,
): { lines: Word[][]; size: number } {
  const text = raw.toUpperCase();
  let size = TITLE_SIZE;
  let lines = layout(ctx, text, maxWidth, size, BOLD);
  while (size > 32 && lines.length > 2) {
    size -= 2;
    lines = layout(ctx, text, maxWidth, size, BOLD);
  }
  return { lines, size };
}

function drawAccentBar(ctx: SKRSContext2D, y: number, centred: boolean): void {
  ctx.fillStyle = ACCENT;
  const x = centred ? (SLIDE_WIDTH - BAR_WIDTH) / 2 : SIDE_PADDING;
  ctx.fillRect(x, y, BAR_WIDTH, BAR_HEIGHT);
}

function drawCounter(ctx: SKRSContext2D, current: number, total: number): void {
  ctx.font = `32px ${SEMI}`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
  ctx.fillText(`${current}/${total}`, SLIDE_WIDTH - SIDE_PADDING, 92);
  ctx.textAlign = "left";
}

