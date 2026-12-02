import { GEMINI_BASE, requireEnv } from "./config.js";

export class GeminiError extends Error {}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

interface GeminiResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: GeminiPart[] };
  }>;
  promptFeedback?: { blockReason?: string };
}

async function post(model: string, payload: unknown, attempts = 4): Promise<GeminiResponse> {
  const url = `${GEMINI_BASE}/${model}:generateContent`;
  // Read outside the loop: a missing key is a config error, not a transient one,
  // and retrying it four times only buries the real cause under backoff delays.
  const apiKey = requireEnv("GEMINI_API_KEY");
  let last = "";
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) return (await res.json()) as GeminiResponse;
      last = `${res.status} ${(await res.text()).slice(0, 400)}`;
      if (!RETRYABLE.has(res.status)) break;
    } catch (err) {
      // A timeout or socket error rejects fetch outright rather than returning a
      // status, so it has to be caught here or it escapes the retry loop entirely.
      last = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
    console.warn(`  [gemini] attempt ${attempt + 1} failed (${last.slice(0, 120)}), retrying`);
    await sleep(5000 * (attempt + 1));
  }
  throw new GeminiError(`${model}: ${last}`);
}

function firstText(data: GeminiResponse): string {
  const candidate = data.candidates?.[0];
  if (!candidate) {
    const reason = data.promptFeedback?.blockReason ?? "unknown";
    throw new GeminiError(`empty response (blockReason: ${reason})`);
  }
  if (["SAFETY", "PROHIBITED_CONTENT", "RECITATION"].includes(candidate.finishReason ?? "")) {
    throw new GeminiError(`response blocked: ${candidate.finishReason}`);
  }
  const text = candidate.content?.parts?.find((p) => typeof p.text === "string")?.text;
  if (!text) throw new GeminiError("response contained no text");
  return text;
}

/** Structured generation. responseSchema guarantees the shape of the reply. */
export async function generateJson<T>(
  model: string,
  prompt: string,
  schema: unknown,
  temperature = 0.9,
): Promise<T> {
  const data = await post(model, {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      responseMimeType: "application/json",
      responseSchema: schema,
    },
  });
  return JSON.parse(firstText(data)) as T;
}

export async function generateImage(model: string, prompt: string): Promise<Buffer> {
  const base = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  };
  // Newer image models accept an aspect ratio hint; older ones reject the field outright.
  const variants: unknown[] = [
    { ...base, generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "9:16" } } },
    { ...base, generationConfig: { responseModalities: ["IMAGE"] } },
    { ...base, generationConfig: { responseModalities: ["TEXT", "IMAGE"] } },
  ];

  let last: unknown;
  for (const payload of variants) {
    try {
      const data = await post(model, payload, 3);
      const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (part?.inlineData) return Buffer.from(part.inlineData.data, "base64");
      throw new GeminiError("response contained no image");
    } catch (err) {
      last = err;
    }
  }
  throw new GeminiError(`image generation failed: ${String(last)}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
