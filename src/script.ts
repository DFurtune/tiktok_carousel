import { readFileSync } from "node:fs";
import path from "node:path";

import { MAX_SLIDES, MIN_SLIDES, PROMPTS_DIR, TEXT_MODELS } from "./config.js";
import { generateJson } from "./gemini.js";
import type { Script, Topic } from "./types.js";

const SCHEMA = {
  type: "OBJECT",
  required: ["slides", "caption"],
  properties: {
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

const ADAPT_SCHEMA = {
  type: "OBJECT",
  required: ["slides", "caption"],
  properties: {
    slides: {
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
    caption: { type: "STRING" },
  },
};

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export async function writeScript(topic: Topic): Promise<Script> {
  const template = readFileSync(path.join(PROMPTS_DIR, "script-uk.txt"), "utf8");
  const prompt = fill(template, {
    title: topic.title_uk,
    angle: topic.angle,
    era: topic.era,
    minSlides: String(MIN_SLIDES),
    maxSlides: String(MAX_SLIDES),
  });

  const script = await generateJson<Script>(TEXT_MODELS, prompt, SCHEMA);
  return normalise(script);
}

export async function adaptScript(topic: Topic, source: Script): Promise<Script> {
  const template = readFileSync(path.join(PROMPTS_DIR, "script-en.txt"), "utf8");
  const prompt = fill(template, {
    title: topic.title_en ?? topic.title_uk,
    era: topic.era,
    source: [
      ...source.slides.map((s) => `${s.n}. ${s.text}`),
      "",
      "CAPTION:",
      source.caption,
    ].join("\n"),
  });

  const adapted = await generateJson<{ slides: Array<{ n: number; text: string }>; caption: string }>(
    TEXT_MODELS,
    prompt,
    ADAPT_SCHEMA,
    0.7,
  );

  const byNumber = new Map(
    adapted.slides.filter((s) => s.text?.trim()).map((s) => [s.n, collapse(s.text)]),
  );
  const slides = source.slides.map((slide) => {
    const text = byNumber.get(slide.n);
    if (!text) throw new Error(`English adaptation is missing slide ${slide.n}`);
    return { n: slide.n, text, image_prompt: slide.image_prompt };
  });

  return { slides, caption: collapseParagraphs(adapted.caption).replace(/\*/g, "") };
}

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
    slides,
    caption: collapseParagraphs(script.caption).replace(/\*/g, ""),
  };
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function collapseParagraphs(value: string): string {
  return value
    .split(/\n+/)
    .map((paragraph) => paragraph.replace(/[^\S\n]+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}
