import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PROMPTS_DIR = path.join(ROOT, "prompts");
export const BUILD_DIR = path.join(ROOT, "build");
export const FONTS_DIR = path.join(ROOT, "assets", "fonts");
export const TOPICS_FILE = path.join(ROOT, "topics.yaml");

export const TEXT_MODELS = (
  process.env.TEXT_MODELS ??
  "gemini-3.5-flash,gemini-3.8-flash,gemini-flash-latest,gemini-3.5-flash-lite"
)
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
export const IMAGE_MODEL = process.env.IMAGE_MODEL ?? "gemini-2.5-flash-image";
export const IMAGE_PROVIDER = process.env.IMAGE_PROVIDER ?? "cloudflare";
export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1440;
export const ACCENT = "#e12b20";
export const MIN_SLIDES = 7;
export const MAX_SLIDES = 9;

export const CTA_BLUR_PX = 26;

export const CTA_TEXTS_UK = [
  "Алгоритм може більше не показати цей канал.\nПідпишись, щоб *не загубити*.",
  "Завтра цієї історії не буде у твоїй стрічці.\n*Підпишись.*",
  "Стрічка не гарантує, що ти побачиш нас удруге.\nПідпишись, щоб *не втратити*.",
  "Наступна історія — завтра.\nБез підписки стрічка її *не покаже*.",
];

export const CTA_TEXTS_EN = [
  "This channel may not reach you again.\nFollow so you *don't lose it*.",
  "Tomorrow's story might not reach your feed.\n*Follow.*",
  "Your feed does not guarantee a second look.\nFollow so you *don't miss it*.",
  "The next story is tomorrow.\nWithout a follow your feed *may skip it*.",
];

export const EDITIONS = [
  { code: "uk", chatIdEnv: "TG_CHAT_ID_UK", cta: CTA_TEXTS_UK },
  { code: "en", chatIdEnv: "TG_CHAT_ID_EN", cta: CTA_TEXTS_EN },
] as const;

export type Edition = (typeof EDITIONS)[number];

// Video. 9:16 rather than the carousel's 3:4 — a TikTok video fills the screen, so there is
// no letterbox for the app's own chrome to fall into and the text has to sit above it.
export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;
export const VIDEO_FPS = 30;
export const TTS_MODEL = process.env.TTS_MODEL ?? "gemini-3.8-flash-tts";
export const TTS_VOICE = process.env.TTS_VOICE ?? "Charon";
/**
 * Measured, not guessed: the same paragraph read by this voice with no style directive lands
 * at this rate. It turns a target duration into a word budget for the narration prompt.
 */
export const WORDS_PER_MINUTE_UK = 135;
/** Measured the same way, on the English voice-over of the same story. */
export const WORDS_PER_MINUTE_EN = 147;
export const TARGET_SECONDS = 60;
/** Ken Burns depth. Past ~1.15 the softness of an upscaled still starts to show. */
export const ZOOM_DEPTH = 0.1;
export const SUBTITLE_SIZE = 84;
/** Distance from the bottom edge: TikTok's caption and buttons cover anything lower. */
export const SUBTITLE_MARGIN = 420;
export const SUBTITLE_MAX_CHARS = 30;

export const REFILL_THRESHOLD = 3;
export const REFILL_COUNT = 5;

export const IMAGE_PROMPT_PREFIX =
  "Authentic documentary photograph, real photojournalism, shot on 35mm film in";

export const IMAGE_PROMPT_SUFFIX =
  "one clear focal subject in sharp focus, natural available light, " +
  "candid and unposed, imperfect handheld framing, true-to-life colour, " +
  "visible film grain and real photographic texture, " +
  "period-accurate clothing objects and architecture, no modern objects, " +
  "crisp detail, vertical 3:4 composition, not blurry, no heavy fog, " +
  "no text, no captions, no watermark, no logos, " +
  "not a painting, not an illustration, not a drawing, not CGI, not a 3D render, " +
  "not digital art, not AI-looking, no glossy retouching";

export const FLUX_STEPS = 8;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required secret: ${name}`);
  return value;
}

export function hasEnv(name: string): boolean {
  return Boolean(process.env[name]);
}
