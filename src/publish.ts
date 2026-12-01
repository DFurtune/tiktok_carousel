import { readFile } from "node:fs/promises";
import path from "node:path";

import { requireEnv } from "./config.js";

function api(method: string): string {
  return `https://api.telegram.org/bot${requireEnv("TG_BOT_TOKEN")}/${method}`;
}

async function call(
  method: string,
  body: string | FormData,
  headers?: Record<string, string>,
): Promise<void> {
  const res = await fetch(api(method), { method: "POST", body, headers });
  if (!res.ok) {
    throw new Error(`Telegram ${method} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}

export async function sendMessage(text: string): Promise<void> {
  await call(
    "sendMessage",
    JSON.stringify({
      chat_id: requireEnv("TG_CHAT_ID"),
      text,
      disable_web_page_preview: true,
    }),
    { "Content-Type": "application/json" },
  );
}

/**
 * Slides go as documents, never as photos: sendPhoto re-encodes to lossy JPEG and
 * downscales past ~1280px, which visibly degrades the text baked into the slide.
 */
export async function sendSlides(files: string[]): Promise<void> {
  for (let start = 0; start < files.length; start += 10) {
    const chunk = files.slice(start, start + 10);
    const form = new FormData();
    form.append("chat_id", requireEnv("TG_CHAT_ID"));

    const media = chunk.map((_, i) => ({ type: "document", media: `attach://file${i}` }));
    form.append("media", JSON.stringify(media));

    for (const [i, file] of chunk.entries()) {
      const bytes = await readFile(file);
      form.append(`file${i}`, new Blob([bytes], { type: "image/png" }), path.basename(file));
    }

    await call("sendMediaGroup", form);
  }
}

export async function publish(
  day: string,
  title: string,
  caption: string,
  hashtags: string[],
  slides: string[],
): Promise<void> {
  await sendMessage(`📌 ${day} — ${title}\n${slides.length} слайдів`);
  await sendSlides(slides);
  // Caption last so it sits at the bottom of the channel, ready to copy on a phone.
  await sendMessage(`${caption}\n\n${hashtags.join(" ")}`);
}
