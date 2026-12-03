import { readFileSync } from "node:fs";
import path from "node:path";

import { MAX_SLIDES, MIN_SLIDES, PROMPTS_DIR, TEXT_MODELS } from "./config.js";
import { generateJson } from "./gemini.js";
import type { Script, Topic } from "./types.js";

const SCHEMA = {
  type: "OBJECT",
  required: ["hook", "slides", "caption"],
  properties: {
    hook: { type: "STRING" },
    slides: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["n", "text", "image_prompt"],
        properties: {
          n: { type: "INTEGER" },
          text: { type: "STRING" },
          image_prompt: { type: "STRING" },
        },
      },
    },
    caption: { type: "STRING" },
  },
};

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export async function writeScript(topic: Topic): Promise<Script> {
  const template = readFileSync(path.join(PROMPTS_DIR, "script.txt"), "utf8");
  const prompt = fill(template, {
    title: topic.title,
    angle: topic.angle,
    era: topic.era,
    minSlides: String(MIN_SLIDES),
    maxSlides: String(MAX_SLIDES),
  });

  const script = await generateJson<Script>(TEXT_MODELS, prompt, SCHEMA);
  return normalise(script);
}

/**
 * The model routinely overshoots the stated character limits and sometimes mis-numbers
 * slides, so length and ordering are enforced in code rather than trusted to the prompt.
 */
function normalise(script: Script): Script {
  const slides = script.slides
    .filter((s) => s.text?.trim() && s.image_prompt?.trim())
    .slice(0, MAX_SLIDES)
    .map((s, i) => ({
      n: i + 1,
      text: collapse(s.text),
      image_prompt: collapse(s.image_prompt),
    }));

  if (slides.length < MIN_SLIDES) {
    throw new Error(`Script has only ${slides.length} usable slides, need ${MIN_SLIDES}`);
  }

  return {
    hook: collapse(script.hook),
    slides,
    // Emphasis markers are a rendering instruction; the Telegram caption is plain text.
    caption: collapseParagraphs(script.caption).replace(/\*/g, ""),
  };
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Same tidy-up as collapse(), but paragraph breaks survive — the caption is multi-paragraph
 * prose, and a blanket \s+ collapse would fuse it into one block.
 * Splits on any run of newlines because the model is inconsistent about using one or two.
 */
function collapseParagraphs(value: string): string {
  return value
    .split(/\n+/)
    .map((paragraph) => paragraph.replace(/[^\S\n]+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}
