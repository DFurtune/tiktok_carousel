import { readFileSync } from "node:fs";
import path from "node:path";

import { PROMPTS_DIR, TEXT_MODELS, WORDS_PER_MINUTE_UK, WORDS_PER_MINUTE_EN } from "./config.js";
import { generateJson } from "./gemini.js";
import type { Narration, Script, Topic } from "./types.js";

const SCHEMA = {
  type: "OBJECT",
  required: ["beats"],
  properties: {
    beats: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["n", "text"],
        properties: {
          n: { type: "INTEGER" },
          text: { type: "STRING" },
        },
      },
    },
  },
};

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

/** Beats must stay one per slide, so a missing or renumbered beat is a failure, not a gap. */
function merge(beats: Array<{ n: number; text: string }>, numbers: number[]): Narration {
  const byNumber = new Map(
    beats.filter((b) => b.text?.trim()).map((b) => [b.n, b.text.replace(/\s+/g, " ").trim()]),
  );
  return {
    beats: numbers.map((n) => {
      const text = byNumber.get(n);
      if (!text) throw new Error(`Narration is missing beat ${n}`);
      return { n, text };
    }),
  };
}

/**
 * Third pass over a finished script, alongside the English one: the carousel line is a
 * headline to be scanned, the beat is a sentence to be heard. Beats stay one-per-slide so a
 * beat's spoken length becomes its image's screen time, which is what keeps the two in sync
 * without any alignment step.
 */
export async function writeNarration(
  topic: Topic,
  script: Script,
  seconds: number,
): Promise<Narration> {
  const totalWords = Math.round((seconds / 60) * WORDS_PER_MINUTE_UK);
  const prompt = fill(readFileSync(path.join(PROMPTS_DIR, "narration-uk.txt"), "utf8"), {
    title: topic.title_uk,
    era: topic.era,
    source: script.slides.map((s) => `${s.n}. ${s.text}`).join("\n"),
    wordsPerBeat: String(Math.round(totalWords / script.slides.length)),
    totalWords: String(totalWords),
    seconds: String(seconds),
  });

  const result = await generateJson<Narration>(TEXT_MODELS, prompt, SCHEMA, 0.8);
  return merge(result.beats, script.slides.map((slide) => slide.n));
}

/**
 * The English voice-over, adapted from the Ukrainian one rather than written afresh from the
 * English carousel: both films are cut to the same beats over the same images, and taking
 * both from one source is what guarantees they stay that way. It also keeps the video path
 * independent of whether the English carousel was built at all.
 */
export async function adaptNarration(
  topic: Topic,
  source: Narration,
  seconds: number,
): Promise<Narration> {
  const totalWords = Math.round((seconds / 60) * WORDS_PER_MINUTE_EN);
  const prompt = fill(readFileSync(path.join(PROMPTS_DIR, "narration-en.txt"), "utf8"), {
    title: topic.title_en ?? topic.title_uk,
    era: topic.era,
    source: source.beats.map((b) => `${b.n}. ${b.text.replace(/\*/g, "")}`).join("\n"),
    wordsPerBeat: String(Math.round(totalWords / source.beats.length)),
    totalWords: String(totalWords),
    seconds: String(seconds),
  });

  const result = await generateJson<Narration>(TEXT_MODELS, prompt, SCHEMA, 0.7);
  return merge(result.beats, source.beats.map((beat) => beat.n));
}
