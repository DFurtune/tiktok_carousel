import { readFileSync } from "node:fs";
import path from "node:path";

import { PROMPTS_DIR, REFILL_COUNT, TEXT_MODELS } from "./config.js";
import { generateJson } from "./gemini.js";
import type { Topic } from "./types.js";

const SCHEMA = {
  type: "OBJECT",
  required: ["topics"],
  properties: {
    topics: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["id", "title", "angle", "era", "style"],
        properties: {
          id: { type: "STRING" },
          title: { type: "STRING" },
          angle: { type: "STRING" },
          era: { type: "STRING" },
          style: { type: "STRING" },
        },
      },
    },
  },
};

export async function proposeTopics(existing: Topic[]): Promise<Topic[]> {
  const template = readFileSync(path.join(PROMPTS_DIR, "topics.txt"), "utf8");
  const prompt = template
    .replaceAll("{count}", String(REFILL_COUNT))
    .replace("{existing}", existing.map((t) => `- ${t.title} (${t.era})`).join("\n"));

  const result = await generateJson<{ topics: Omit<Topic, "status">[] }>(
    TEXT_MODELS,
    prompt,
    SCHEMA,
    1.0,
  );

  const taken = new Set(existing.map((t) => t.id));
  const fresh: Topic[] = [];

  for (const candidate of result.topics) {
    const id = slugify(candidate.id || candidate.title);
    // The model occasionally returns a duplicate slug or re-proposes a used topic
    // under a different wording, so uniqueness is enforced here rather than in the prompt.
    if (!id || taken.has(id)) continue;
    taken.add(id);
    fresh.push({
      id,
      title: candidate.title.trim(),
      angle: candidate.angle.trim(),
      era: candidate.era.trim(),
      style: candidate.style.trim(),
      status: "pending",
    });
  }

  return fresh;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}
