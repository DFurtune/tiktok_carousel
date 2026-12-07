import { readFile } from "node:fs/promises";
import path from "node:path";

import { requireEnv } from "./config.js";

function api(method: string): string {
  return `https://api.telegram.org/bot${requireEnv("TG_BOT_TOKEN")}/${method}`;
}

const ATTEMPTS = 4;
const RETRYABLE = new Set([420, 429, 500, 502, 503, 504]);

/**
 * Publishing is the last step and the only one that has already spent image quota, so a
 * transient blip here is the most expensive failure in the pipeline. The slide upload is a
 * single multipart request of several megabytes, which is exactly what a flaky runner link
 * drops — and a dropped connection rejects fetch outright, with no status to inspect.
 * Retries cover that and 5xx; a 4xx other than rate limiting is a real rejection, so it stops.
 */
async function call(
  method: string,
  body: () => string | FormData,
  headers?: Record<string, string>,
): Promise<void> {
  let last = "";
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const res = await fetch(api(method), {
        method: "POST",
        body: body(),
        headers,
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) return;
      last = `${res.status} ${(await res.text()).slice(0, 300)}`;
      if (!RETRYABLE.has(res.status)) break;
    } catch (err) {
      last = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
    console.warn(`  [tg] ${method} attempt ${attempt + 1}: ${last.slice(0, 120)}`);
    await sleep(5000 * (attempt + 1));
  }
  throw new Error(`Telegram ${method} failed after ${ATTEMPTS} attempts: ${last}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Telegram rejects anything past 4096 characters. Splitting here is cheap insurance against
// an over-long caption failing the run after the images have already been paid for.
const MAX_MESSAGE = 4000;

export async function sendMessage(text: string): Promise<void> {
  for (const chunk of splitMessage(text)) {
    await call(
      "sendMessage",
      () =>
        JSON.stringify({
          chat_id: requireEnv("TG_CHAT_ID"),
          text: chunk,
          disable_web_page_preview: true,
        }),
      { "Content-Type": "application/json" },
    );
  }
}

/** Splits on paragraph boundaries so a long caption never breaks mid-sentence. */
function splitMessage(text: string): string[] {
  if (text.length <= MAX_MESSAGE) return [text];

  const chunks: string[] = [];
  let current = "";
  for (const paragraph of text.split("\n\n")) {
    if (current && current.length + paragraph.length + 2 > MAX_MESSAGE) {
      chunks.push(current);
      current = paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Slides go as documents, never as photos: sendPhoto re-encodes to lossy JPEG and
 * downscales past ~1280px, which visibly degrades the text baked into the slide.
 */
export async function sendSlides(files: string[]): Promise<void> {
  for (let start = 0; start < files.length; start += 10) {
    const chunk = files.slice(start, start + 10);
    const loaded = await Promise.all(
      chunk.map(async (file) => ({ name: path.basename(file), bytes: await readFile(file) })),
    );
    const media = loaded.map((_, i) => ({ type: "document", media: `attach://file${i}` }));

    // Rebuilt per attempt: a FormData carrying Blobs is consumed by the first fetch,
    // so reusing the same instance would retry with an empty body.
    await call("sendMediaGroup", () => {
      const form = new FormData();
      form.append("chat_id", requireEnv("TG_CHAT_ID"));
      form.append("media", JSON.stringify(media));
      for (const [i, { name, bytes }] of loaded.entries()) {
        form.append(`file${i}`, new Blob([bytes], { type: "image/png" }), name);
      }
      return form;
    });
  }
}

export async function publish(
  day: string,
  title: string,
  caption: string,
  slides: string[],
): Promise<void> {
  await sendMessage(`📌 ${day} — ${title}\n${slides.length} слайдів`);
  await sendSlides(slides);
  // Caption last so it sits at the bottom of the channel, ready to copy on a phone.
  await sendMessage(caption);
}
