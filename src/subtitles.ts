import { writeFileSync } from "node:fs";
import path from "node:path";

import { createCanvas } from "@napi-rs/canvas";

import { alignTokens } from "./align.js";
import type { Word as SpokenWord } from "./align.js";
import {
  SUBTITLE_MARGIN,
  SUBTITLE_MAX_CHARS,
  SUBTITLE_SIZE,
  VIDEO_FPS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
} from "./config.js";
import { BOLD, LINE_HEIGHT, drawLines, layout, registerFonts } from "./text.js";
import type { Clip } from "./types.js";

const SIDE_PADDING = 72;
const MAX_LINES = 2;
const MIN_SIZE = 56;
/** Room for the outline and the drop shadow, which both bleed past the glyphs. */
const BLEED = 40;
const CARD_HEIGHT = Math.ceil(MAX_LINES * SUBTITLE_SIZE * LINE_HEIGHT + BLEED * 2);
const OUTLINE = { colour: "rgba(0, 0, 0, 0.92)", width: 11 };
/** No state may be shorter than a frame, or the concat demuxer drops it outright. */
const MIN_STATE = 1 / VIDEO_FPS;

/** Below this a clause is too short to deserve a card of its own, so punctuation is ignored. */
const MIN_CHARS = 14;
const ENDS_CLAUSE = /[.,:;!?—–]$/;

/**
 * Words that lean on whatever follows them. A card ending on one reads as a stumble — the
 * viewer finishes «вирушила на» and has nowhere to go until the next card appears.
 */
const LEANING = new Set([
  "і", "й", "та", "а", "але", "що", "як", "у", "в", "з", "із", "зі", "на", "до", "від", "за",
  "по", "під", "над", "при", "про", "через", "без", "для", "між", "не", "ні", "щоб", "бо",
  "коли", "де", "це", "його", "її", "їх", "свої", "своїх", "лише", "тільки", "навіть",
  "майже", "понад", "близько", "серед", "проти", "після", "перед", "крім", "якщо", "хоча",
  "the", "a", "an", "of", "to", "in", "on", "at", "by", "for", "with", "and", "or", "but",
  "as", "from", "into", "over", "under", "through", "that", "which", "who", "his", "her",
  "their", "its", "no", "not", "was", "were", "is", "are", "be", "been", "being", "am",
  "has", "have", "had", "will", "would", "can", "could", "should", "when", "where", "while",
  "than", "about", "after", "before", "between", "during", "without", "within", "until",
]);

export interface SubtitleLayer {
  /** A concat-demuxer playlist of card states, one per spoken word. */
  list: string;
  y: number;
  states: number;
}

function bare(word: string): string {
  return word.replace(/\*/g, "");
}

function weigh(words: string[]): number {
  return words.reduce((sum, word, i) => sum + bare(word).length + (i > 0 ? 1 : 0), 0);
}

/**
 * Breaks a beat into cards short enough to read in one glance, preferring the places the
 * sentence already breaks itself. The character cap is a ceiling, not a target: a clause that
 * ends early gets its own card, and a trailing preposition is pushed on to the next one even
 * when that takes the card over the cap — the font shrinks to fit before anything is lost.
 */
function split(text: string): string[][] {
  const cards: string[][] = [];
  let current: string[] = [];

  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (current.length > 0 && weigh([...current, word]) > SUBTITLE_MAX_CHARS) {
      cards.push(current);
      current = [];
    }
    current.push(word);
    if (weigh(current) >= MIN_CHARS && ENDS_CLAUSE.test(bare(word))) {
      cards.push(current);
      current = [];
    }
  }
  if (current.length > 0) cards.push(current);

  // Backwards, so a word pushed on to a card is seen when that card is itself examined.
  for (let i = cards.length - 2; i >= 0; i--) {
    const card = cards[i]!;
    while (card.length > 1 && LEANING.has(bare(card[card.length - 1]!).toLowerCase())) {
      cards[i + 1]!.unshift(card.pop()!);
    }
  }

  return cards;
}

/**
 * One card with one word lit. Subtitles are drawn here rather than handed to ffmpeg as a
 * subtitle file because the `ass`, `subtitles` and `drawtext` filters all need libass or
 * freetype and a stock ffmpeg build may have neither — Homebrew's has had neither since 9.1.
 *
 * The accent is spent on the word being spoken, so the `*emphasis*` the script carries is
 * deliberately ignored here and rendered white: two different meanings in one colour would
 * read as the highlight stuttering backwards.
 */
function renderCard(text: string, lit: number, file: string): void {
  const canvas = createCanvas(VIDEO_WIDTH, CARD_HEIGHT);
  const ctx = canvas.getContext("2d");
  const maxWidth = VIDEO_WIDTH - SIDE_PADDING * 2;

  let size = SUBTITLE_SIZE;
  let lines = layout(ctx, text, maxWidth, size, BOLD);
  while (size > MIN_SIZE && lines.length > MAX_LINES) {
    size -= 4;
    lines = layout(ctx, text, maxWidth, size, BOLD);
  }

  let index = 0;
  const marked = lines.map((line) => line.map((word) => ({ ...word, accent: index++ === lit })));

  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;

  // Anchored to the bottom of the card, which is itself at a fixed height on the frame, so a
  // one-line card and a two-line card share a baseline instead of hopping between them.
  drawLines(ctx, {
    lines: marked,
    top: CARD_HEIGHT - BLEED - marked.length * size * LINE_HEIGHT,
    size,
    family: BOLD,
    left: SIDE_PADDING,
    width: maxWidth,
    centred: true,
    outline: OUTLINE,
  });

  writeFileSync(file, canvas.encodeSync("png"));
}

/**
 * The subtitle track, as a playlist of stills rather than a chain of overlays: one state per
 * spoken word means over a hundred of them, and a hundred `overlay` filters would copy every
 * frame of the video a hundred times. Fed through the concat demuxer they cost one input and
 * one overlay no matter how many words the narration has.
 *
 * A word lights up when the previous one finishes rather than when its own timing starts, so
 * the pauses between words belong to the word about to be spoken and the highlight never sits
 * nowhere. That also makes the states contiguous, which is what the demuxer wants.
 */
export function renderSubtitles(clips: Clip[], spoken: SpokenWord[], outDir: string): SubtitleLayer {
  registerFonts();

  const cards = clips.flatMap((clip) => split(clip.text));
  const tokens = cards.flat();
  const spans = alignTokens(spoken, tokens);
  const duration = clips.reduce((sum, clip) => sum + clip.seconds, 0);

  const entries: string[] = ["ffconcat version 1.0"];
  let index = 0;
  let clock = 0;
  let file = "";

  for (const card of cards) {
    const text = card.map(bare).join(" ");
    card.forEach((_, lit) => {
      const last = index === tokens.length - 1;
      const end = Math.max(last ? duration : spans[index]!.end, clock + MIN_STATE);
      file = path.join(outDir, `sub-${String(index).padStart(3, "0")}.png`);
      renderCard(text, lit, file);
      entries.push(`file '${file}'`, `duration ${(end - clock).toFixed(3)}`);
      clock = end;
      index++;
    });
  }

  // The demuxer ignores the duration of the final entry, so the last still is listed twice.
  entries.push(`file '${file}'`);

  const list = path.join(outDir, "subs.txt");
  writeFileSync(list, `${entries.join("\n")}\n`, "utf8");
  console.log(`  [subs] ${cards.length} cards, ${index} states`);
  return { list, y: VIDEO_HEIGHT - SUBTITLE_MARGIN - CARD_HEIGHT, states: index };
}
