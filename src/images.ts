import { writeFileSync } from "node:fs";
import path from "node:path";

import { IMAGE_MODEL, IMAGE_PROMPT_SUFFIX, hasEnv, requireEnv } from "./config.js";
import { generateImage } from "./gemini.js";
import type { Script, Topic } from "./types.js";

const CONCURRENCY = 3;

export function buildPrompt(topic: Topic, imagePrompt: string): string {
  return [imagePrompt, topic.style, IMAGE_PROMPT_SUFFIX].join(", ");
}

export async function generateBackgrounds(
  topic: Topic,
  script: Script,
  outDir: string,
): Promise<string[]> {
  const jobs = script.slides.map((slide) => ({
    slide,
    file: path.join(outDir, `bg-${String(slide.n).padStart(2, "0")}.png`),
  }));

  const results: string[] = new Array(jobs.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < jobs.length) {
      const index = cursor++;
      const job = jobs[index];
      if (!job) return;
      const prompt = buildPrompt(topic, job.slide.image_prompt);
      const buffer = await fetchImage(prompt);
      writeFileSync(job.file, buffer);
      results[index] = job.file;
      console.log(`  [img] slide ${job.slide.n} -> ${path.basename(job.file)}`);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

/**
 * Gemini first for style consistency across slides of one story, Cloudflare FLUX
 * as fallback once the free daily image quota runs out.
 */
async function fetchImage(prompt: string): Promise<Buffer> {
  try {
    return await generateImage(IMAGE_MODEL, prompt);
  } catch (err) {
    if (!hasEnv("CF_ACCOUNT_ID") || !hasEnv("CF_API_TOKEN")) throw err;
    console.warn(`  [img] Gemini failed (${String(err).slice(0, 120)}), falling back to FLUX`);
    return cloudflareImage(prompt);
  }
}

async function cloudflareImage(prompt: string): Promise<Buffer> {
  const account = requireEnv("CF_ACCOUNT_ID");
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requireEnv("CF_API_TOKEN")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, steps: 4 }),
      signal: AbortSignal.timeout(120_000),
    },
  );
  if (!res.ok) {
    throw new Error(`Cloudflare AI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as { result?: { image?: string } };
  if (!data.result?.image) throw new Error("Cloudflare AI returned no image");
  return Buffer.from(data.result.image, "base64");
}
