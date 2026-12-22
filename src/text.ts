// Typography shared by the carousel slides and the video subtitles, so both read as one brand.

import path from "node:path";

import { GlobalFonts } from "@napi-rs/canvas";
import type { SKRSContext2D } from "@napi-rs/canvas";

import { ACCENT, FONTS_DIR } from "./config.js";

export const BOLD = "MontserratBold";
export const SEMI = "MontserratSemi";
export const LINE_HEIGHT = 1.3;

export interface Word {
  text: string;
  accent: boolean;
}

let fontsReady = false;

export function registerFonts(): void {
  if (fontsReady) return;
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, "Montserrat-Bold.ttf"), BOLD);
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, "Montserrat-SemiBold.ttf"), SEMI);
  fontsReady = true;
}

export interface Block {
  lines: Word[][];
  top: number;
  size: number;
  family: string;
  /** Left edge of ragged text, and of the box centred text is centred inside. */
  left: number;
  width: number;
  centred: boolean;
  /** Overrides the per-word accent colouring — used for the headline, which is all accent. */
  colour?: string;
  outline?: { colour: string; width: number };
}

export function drawLines(ctx: SKRSContext2D, block: Block): void {
  const { lines, top, size, family, left, width, centred, colour, outline } = block;
  ctx.font = `${size}px ${family}`;
  ctx.textAlign = "left";
  const space = ctx.measureText(" ").width;

  if (outline) {
    ctx.strokeStyle = outline.colour;
    ctx.lineWidth = outline.width;
    ctx.lineJoin = "round";
  }

  lines.forEach((line, i) => {
    const y = top + i * size * LINE_HEIGHT + size;
    let x = centred ? left + (width - lineWidth(ctx, line)) / 2 : left;
    for (const word of line) {
      ctx.fillStyle = colour ?? (word.accent ? ACCENT : "#ffffff");
      if (outline) ctx.strokeText(word.text, x, y);
      ctx.fillText(word.text, x, y);
      x += ctx.measureText(word.text).width + space;
    }
  });
}

/**
 * Emphasis is marked `*like this*` and may span several words, so the asterisks sit only on
 * the first and last of them: the flag is carried across tokens rather than re-derived from
 * each one, or the middle of a three-word span loses its accent.
 */
function tokenize(text: string): Word[] {
  let open = false;
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const accent = open || token.startsWith("*");
      if ((token.match(/\*/g) ?? []).length % 2 === 1) open = !open;
      return { text: token.replace(/\*/g, ""), accent };
    })
    .filter((word) => word.text.length > 0);
}

export function layout(
  ctx: SKRSContext2D,
  raw: string,
  maxWidth: number,
  size: number,
  family: string,
): Word[][] {
  return raw
    .split("\n")
    .flatMap((segment) => wrap(ctx, tokenize(segment), maxWidth, size, family));
}

function wrap(
  ctx: SKRSContext2D,
  words: Word[],
  maxWidth: number,
  size: number,
  family: string,
): Word[][] {
  ctx.font = `${size}px ${family}`;
  const lines: Word[][] = [];
  let current: Word[] = [];

  for (const word of words) {
    const candidate = [...current, word];
    if (current.length > 0 && lineWidth(ctx, candidate) > maxWidth) {
      lines.push(current);
      current = [word];
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

export function lineWidth(ctx: SKRSContext2D, line: Word[]): number {
  const space = ctx.measureText(" ").width;
  const words = line.reduce((sum, w) => sum + ctx.measureText(w.text).width, 0);
  return words + space * Math.max(0, line.length - 1);
}
