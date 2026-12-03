import { writeFileSync } from "node:fs";
import path from "node:path";

import {
  FLUX_STEPS,
  IMAGE_MODEL,
  IMAGE_PROMPT_PREFIX,
  IMAGE_PROMPT_SUFFIX,
  IMAGE_PROVIDER,
  hasEnv,
  requireEnv,
} from "./config.js";
import { generateImage } from "./gemini.js";
import type { Script, Topic } from "./types.js";

const CONCURRENCY = 3;

/** The daily neuron allowance does not come back within a run, so there is nothing to retry. */
export class QuotaExhaustedError extends Error {}

export function buildPrompt(topic: Topic, imagePrompt: string): string {
  // topic.era is repeated here on purpose — the style suffix alone does not anchor the period.
  // The era leads the prompt because diffusion models weight the opening clause most
  // heavily; further back it loses to the scene and clothing drifts to the present day.
  return [
    `${IMAGE_PROMPT_PREFIX} ${topic.era}.`,
    `Scene: ${imagePrompt}.`,
    `Visual style: ${topic.style}.`,
    IMAGE_PROMPT_SUFFIX,
  ].join(" ");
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
  // Shared across workers: once the daily allowance is gone, the remaining slides
  // cannot succeed either, so the other workers stop instead of grinding through them.
  let exhausted: QuotaExhaustedError | null = null;

  async function worker(): Promise<void> {
    while (cursor < jobs.length && !exhausted) {
      const index = cursor++;
      const job = jobs[index];
      if (!job) return;
      try {
        const buffer = await fetchImage(buildPrompt(topic, job.slide.image_prompt));
        writeFileSync(job.file, buffer);
        results[index] = job.file;
        console.log(`  [img] slide ${job.slide.n} -> ${path.basename(job.file)}`);
      } catch (err) {
        if (err instanceof QuotaExhaustedError) {
          exhausted = err;
          return;
        }
        throw err;
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (exhausted) throw exhausted;
  return results;
}

/**
 * Cloudflare FLUX is the default because every Gemini image model reports
 * `limit: 0` on the free tier — image generation there is billing-only.
 * Gemini stays reachable via IMAGE_PROVIDER=gemini for a paid project.
 */
async function fetchImage(prompt: string): Promise<Buffer> {
  const providers =
    IMAGE_PROVIDER === "gemini" ? [geminiImage, cloudflareImage] : [cloudflareImage, geminiImage];

  let last: unknown;
  for (const provider of providers) {
    if (!provider.available()) continue;
    try {
      return await provider(prompt);
    } catch (err) {
      if (err instanceof QuotaExhaustedError) throw err;
      last = err;
      console.warn(`  [img] ${provider.label} failed: ${String(err).slice(0, 160)}`);
    }
  }
  throw new Error(`no image provider succeeded: ${String(last)}`);
}

type Provider = ((prompt: string) => Promise<Buffer>) & {
  label: string;
  available: () => boolean;
};

const cloudflareImage: Provider = Object.assign(
  async (prompt: string): Promise<Buffer> => {
    const account = requireEnv("CF_ACCOUNT_ID");
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${requireEnv("CF_API_TOKEN")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt, steps: FLUX_STEPS }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!res.ok) {
      const body = await res.text();
      if (body.includes("daily free allocation")) {
        throw new QuotaExhaustedError(
          "Cloudflare Workers AI: daily free allocation of 10,000 neurons is used up. " +
            "It resets at UTC midnight; one normal run costs about 770.",
        );
      }
      throw new Error(`Cloudflare AI ${res.status}: ${body.slice(0, 300)}`);
    }
    const data = (await res.json()) as { result?: { image?: string } };
    if (!data.result?.image) throw new Error("Cloudflare AI returned no image");
    return Buffer.from(data.result.image, "base64");
  },
  {
    label: "Cloudflare FLUX",
    available: () => hasEnv("CF_ACCOUNT_ID") && hasEnv("CF_API_TOKEN"),
  },
);

const geminiImage: Provider = Object.assign(
  (prompt: string): Promise<Buffer> => generateImage(IMAGE_MODEL, prompt),
  {
    label: `Gemini ${IMAGE_MODEL}`,
    // Opt-in only. Gemini image models report `limit: 0` without billing, so leaving this
    // as an automatic fallback just adds four doomed retries to every failed image.
    available: () => IMAGE_PROVIDER === "gemini" && hasEnv("GEMINI_API_KEY"),
  },
);
