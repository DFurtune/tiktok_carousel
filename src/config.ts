import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PROMPTS_DIR = path.join(ROOT, "prompts");
export const BUILD_DIR = path.join(ROOT, "build");
export const FONTS_DIR = path.join(ROOT, "assets", "fonts");
export const TOPICS_FILE = path.join(ROOT, "topics.yaml");

// Model names live here because Google renames them more often than the rest of this code changes.
// Pinned on purpose: the `-latest` aliases carry the whole platform's traffic and were
// returning 503 "high demand" and hanging requests, while a pinned version answered instantly.
export const TEXT_MODEL = process.env.TEXT_MODEL ?? "gemini-3.5-flash";
export const IMAGE_MODEL = process.env.IMAGE_MODEL ?? "gemini-2.5-flash-image";
// Gemini image models are billing-only (free tier reports limit: 0), so FLUX leads.
export const IMAGE_PROVIDER = process.env.IMAGE_PROVIDER ?? "cloudflare";
export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1920;
export const MIN_SLIDES = 7;
export const MAX_SLIDES = 9;

// Queue top-up: when fewer than this many topics are pending, ask for REFILL_COUNT more.
export const REFILL_THRESHOLD = 3;
export const REFILL_COUNT = 5;

// "period-accurate" and "no modern objects" are load-bearing: without them the image model
// happily drops a glass office tower and a computer monitor into a 1945 scene.
export const IMAGE_PROMPT_SUFFIX =
  "cinematic documentary still, vertical composition, period-accurate, " +
  "no modern objects, no text, no watermark, no logos";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required secret: ${name}`);
  return value;
}

export function hasEnv(name: string): boolean {
  return Boolean(process.env[name]);
}
