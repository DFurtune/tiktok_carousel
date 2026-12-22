import { readFile } from "node:fs/promises";
import path from "node:path";

import { requireEnv } from "./config.js";

function api(method: string): string {
  return `https://api.telegram.org/bot${requireEnv("TG_BOT_TOKEN")}/${method}`;
}

const ATTEMPTS = 4;
const RETRYABLE = new Set([420, 429, 500, 502, 503, 504]);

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

const MAX_MESSAGE = 4000;

export async function sendMessage(text: string, chatId: string): Promise<void> {
  for (const chunk of splitMessage(text)) {
    await call(
      "sendMessage",
      () =>
        JSON.stringify({
          chat_id: chatId,
          text: chunk,
          disable_web_page_preview: true,
        }),
      { "Content-Type": "application/json" },
    );
  }
}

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

const MIME: Record<string, string> = { ".png": "image/png", ".mp4": "video/mp4" };

/**
 * Posts go as documents, never as photos or videos: Telegram re-encodes both of those, and
 * what arrives here is the master that gets uploaded to TikTok by hand.
 */
export async function sendFiles(files: string[], chatId: string): Promise<void> {
  for (let start = 0; start < files.length; start += 10) {
    const chunk = files.slice(start, start + 10);
    const loaded = await Promise.all(
      chunk.map(async (file) => ({
        name: path.basename(file),
        type: MIME[path.extname(file)] ?? "application/octet-stream",
        bytes: await readFile(file),
      })),
    );

    // A media group has to hold at least two items, and a video post is exactly one.
    const only = loaded.length === 1 ? loaded[0] : undefined;
    if (only) {
      await call("sendDocument", () => {
        const form = new FormData();
        form.append("chat_id", chatId);
        form.append("document", new Blob([only.bytes], { type: only.type }), only.name);
        return form;
      });
      continue;
    }

    const media = loaded.map((_, i) => ({ type: "document", media: `attach://file${i}` }));
    await call("sendMediaGroup", () => {
      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("media", JSON.stringify(media));
      for (const [i, { name, type, bytes }] of loaded.entries()) {
        form.append(`file${i}`, new Blob([bytes], { type }), name);
      }
      return form;
    });
  }
}

export async function publish(
  title: string,
  caption: string,
  files: string[],
  chatId: string,
): Promise<void> {
  await sendMessage(title, chatId);
  await sendFiles(files, chatId);
  await sendMessage(caption, chatId);
}
