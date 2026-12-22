import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { toWav, trimTail } from "./audio.js";
import { BUILD_DIR, GEMINI_BASE, requireEnv } from "./config.js";

// Synthesises one real narration paragraph with several prebuilt voices, so the narrator can
// be picked by ear before the video pipeline is built around it.
const { values } = parseArgs({
  options: {
    text: { type: "string" },
    voices: { type: "string" },
    model: { type: "string" },
    style: { type: "string" },
  },
});

// A paragraph from a carousel that already shipped: the real register, with the numbers and
// proper names that are the first thing a weak voice mangles.
const TEXT =
  values.text ??
  "У 1845 році британська експедиція вирушила на пошуки Північно-Західного проходу крізь " +
    "льоди Арктики. Два сучасні кораблі та 129 досвідчених моряків зникли безвісти в " +
    "північних широтах. Десятиліття пошуків відкрили лише моторошні деталі їхньої " +
    "останньої боротьби за виживання.";

/**
 * Empty on purpose. The TTS model rejects systemInstruction, so a style note has nowhere to
 * live but inside the spoken text — where it gets read aloud and drags the tempo as well:
 * measured against the same paragraph, a short "narrate calmly" clause cost 10.5 extra
 * seconds on 8 words. Bare text lands at ~135 words per minute, which is the documentary
 * pace the clause was asking for. Register is shaped by how the narration is written instead.
 */
const STYLE = values.style ?? "";

const VOICES = (values.voices ?? "Charon").split(",").map((v) => v.trim());
const MODELS = values.model ? [values.model] : ["gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts"];

interface AudioResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ inlineData?: { mimeType: string; data: string } }> };
  }>;
}

async function synthesise(model: string, voice: string): Promise<{ pcm: Int16Array; rate: number }> {
  // systemInstruction is not an option here — the TTS model rejects the field outright, which
  // is why a style note has nowhere to go but into the spoken text. Hence the default of none.
  const res = await fetch(`${GEMINI_BASE}/${model}:generateContent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": requireEnv("GEMINI_API_KEY"),
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: STYLE ? `${STYLE}: ${TEXT}` : TEXT }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);

  const data = (await res.json()) as AudioResponse;

  const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData) throw new Error("response contained no audio");

  // mimeType looks like `audio/L16;codec=pcm;rate=24000` — the rate has to come from there
  // rather than be assumed, or every sample plays at the wrong pitch.
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType)?.[1] ?? 24000);
  const bytes = Buffer.from(part.inlineData.data, "base64");
  // Copied through slice() rather than viewed in place: a Buffer from the shared pool can
  // start on an odd byte, and Int16Array refuses an unaligned offset.
  const pcm = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  return { pcm, rate };
}

const outDir = path.join(BUILD_DIR, "tts-sample");
mkdirSync(outDir, { recursive: true });

function save(voice: string, pcm: Int16Array, rate: number): void {
  const trimmed = trimTail(pcm, rate);
  const file = path.join(outDir, `${voice}.wav`);
  writeFileSync(file, toWav(trimmed, rate));
  const cut = (pcm.length - trimmed.length) / rate;
  console.log(
    `  ${voice.padEnd(10)} ${(trimmed.length / rate).toFixed(1)}s` +
      `${cut > 0 ? ` (trimmed ${cut.toFixed(2)}s of tail burst)` : ""}  ${path.basename(file)}`,
  );
}

// Model names turn over often, so the first voice doubles as the probe — and its audio is
// kept rather than thrown away, because TTS requests are the scarce thing on the free tier.
let model = "";
for (const candidate of MODELS) {
  try {
    const first = await synthesise(candidate, VOICES[0]!);
    model = candidate;
    console.log(`model: ${model}\n`);
    save(VOICES[0]!, first.pcm, first.rate);
    break;
  } catch (err) {
    console.warn(`  ${candidate}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
if (!model) throw new Error("no TTS model accepted the request");

for (const voice of VOICES.slice(1)) {
  const { pcm, rate } = await synthesise(model, voice);
  save(voice, pcm, rate);
}

console.log(`\nopen ${outDir}`);
