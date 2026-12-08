import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PROMPTS_DIR = path.join(ROOT, "prompts");
export const BUILD_DIR = path.join(ROOT, "build");
export const FONTS_DIR = path.join(ROOT, "assets", "fonts");
export const TOPICS_FILE = path.join(ROOT, "topics.yaml");

// Model names live here because Google renames them more often than the rest of this code changes.
// A list, not a single model: "high demand" 503s hit individual models, so moving to another
// one recovers far faster than waiting out a backoff on the one that is saturated.
// Ordered by output quality for Ukrainian prose; the lite models are the last resort.
export const TEXT_MODELS = (
  process.env.TEXT_MODELS ??
  "gemini-3.5-flash,gemini-3.8-flash,gemini-flash-latest,gemini-3.5-flash-lite"
)
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
export const IMAGE_MODEL = process.env.IMAGE_MODEL ?? "gemini-2.5-flash-image";
// Gemini image models are billing-only (free tier reports limit: 0), so FLUX leads.
export const IMAGE_PROVIDER = process.env.IMAGE_PROVIDER ?? "cloudflare";
export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

// 3:4 rather than 9:16: TikTok letterboxes a 3:4 photo, so its own chrome falls outside
// the image instead of sitting on top of the text.
export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1440;
export const ACCENT = "#e12b20";
export const MIN_SLIDES = 7;
export const MAX_SLIDES = 9;

export const CTA_BLUR_PX = 26;

/**
 * Closing slide copy. Kept in code rather than generated: the call to action is branding,
 * it must not drift per topic, and the model has no business inventing claims about the feed.
 * Each line stays literally true — an algorithmic feed genuinely does not guarantee a second
 * impression, whereas "you will never see this channel again" would simply be false.
 */
export const CTA_TEXTS = [
  "Алгоритм може більше не показати цей канал.\nПідпишись, щоб *не загубити*.",
  "Завтра цієї історії не буде у твоїй стрічці.\n*Підпишись.*",
  "Стрічка не гарантує, що ти побачиш нас удруге.\nПідпишись, щоб *не втратити*.",
  "Наступна історія — завтра.\nБез підписки стрічка її *не покаже*.",
];

// Queue top-up: when fewer than this many topics are pending, ask for REFILL_COUNT more.
export const REFILL_THRESHOLD = 3;
export const REFILL_COUNT = 5;

// Framing the request as a brief to a documentary photographer pulls FLUX away from
// generic moody haze and towards a concrete, readable scene.
// "cinematic" is deliberately absent: it pulls hard towards graded, staged movie stills,
// which is the opposite of the candid archive look this channel wants.
// The topic's era is appended to this sentence by buildPrompt, so the period lands
// in the opening clause where the model weights it most.
export const IMAGE_PROMPT_PREFIX =
  "Authentic documentary photograph, real photojournalism, shot on 35mm film in";

// "period-accurate" and "no modern objects" are load-bearing: without them the image model
// happily drops a glass office tower and a computer monitor into a 1945 scene.
// The sharpness clauses matter just as much — at 4 steps FLUX defaults to soft mush.
export const IMAGE_PROMPT_SUFFIX =
  "one clear focal subject in sharp focus, natural available light, " +
  "candid and unposed, imperfect handheld framing, true-to-life colour, " +
  "visible film grain and real photographic texture, " +
  "period-accurate clothing objects and architecture, no modern objects, " +
  "crisp detail, vertical 3:4 composition, not blurry, no heavy fog, " +
  "no text, no captions, no watermark, no logos, " +
  "not a painting, not an illustration, not a drawing, not CGI, not a 3D render, " +
  "not digital art, not AI-looking, no glossy retouching";

// FLUX schnell accepts up to 8 diffusion steps. The default 4 is visibly softer, and at
// roughly 100 neurons per image this still leaves ~100 images a day on the free tier.
export const FLUX_STEPS = 8;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required secret: ${name}`);
  return value;
}

export function hasEnv(name: string): boolean {
  return Boolean(process.env[name]);
}
