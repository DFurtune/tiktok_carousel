import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { toWav, trimTail } from "./audio.js";
import { alignWords, beatEndTimes, cacheWords } from "./align.js";
import { GEMINI_BASE, TTS_MODEL, TTS_VOICE, requireEnv } from "./config.js";
import { sleep } from "./gemini.js";
import { QuotaExhaustedError } from "./images.js";
import type { Clip, Narration } from "./types.js";

const ATTEMPTS = 4;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/**
 * Free-tier TTS allows ten requests a day per model — `GenerateRequestsPerDayPerProjectPerModel`
 * — and the 429 it answers with asks for a retry in about eighteen hours. There is no backoff
 * that recovers from that inside a run, so the budget is spent at the design level instead:
 * one request per video, not one per beat. A quota 429 is reported and not retried.
 */
const DAILY_QUOTA_HINT =
  "free-tier TTS allows 10 requests a day per model and the allowance has run out; " +
  "it resets on a rolling 24-hour window";

interface AudioResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ inlineData?: { mimeType: string; data: string } }> };
  }>;
}

/**
 * The spoken text is sent bare, with no style directive. A TTS model speaks everything in
 * `contents` and rejects `systemInstruction`, so a directive has nowhere to live that is not
 * read aloud — and it slows delivery besides. Register comes from the narration prompt.
 */
async function synthesise(text: string): Promise<{ pcm: Int16Array; rate: number }> {
  const apiKey = requireEnv("GEMINI_API_KEY");
  let last = "";

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`${GEMINI_BASE}/${TTS_MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } } },
          },
        }),
        signal: AbortSignal.timeout(120_000),
      });

      if (res.ok) {
        const data = (await res.json()) as AudioResponse;
        const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        if (!part?.inlineData) throw new Error("response contained no audio");

        // mimeType looks like `audio/L16;codec=pcm;rate=24000` — the rate has to be read from
        // there rather than assumed, or every clip plays at the wrong pitch.
        const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType)?.[1] ?? 24000);
        const bytes = Buffer.from(part.inlineData.data, "base64");
        // Copied through slice(): a Buffer from the shared pool can start on an odd byte,
        // and Int16Array refuses an unaligned offset.
        const pcm = new Int16Array(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
        );
        return { pcm, rate };
      }

      const body = (await res.text()).replace(/\s+/g, " ");
      // A quota 429 is not transient: retrying it only burns the clock and buries the cause.
      if (res.status === 429) throw new QuotaExhaustedError(DAILY_QUOTA_HINT);
      last = `${res.status} ${body.slice(0, 200)}`;
      if (!RETRYABLE.has(res.status)) break;
    } catch (err) {
      if (err instanceof QuotaExhaustedError) throw err;
      last = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
    console.warn(`  [tts] attempt ${attempt + 1}: ${last.slice(0, 120)}`);
    await sleep(8000 * (attempt + 1));
  }

  throw new Error(`TTS failed after ${ATTEMPTS} attempts: ${last}`);
}

/** Emphasis asterisks are a subtitle instruction; the narrator must not pronounce them. */
function spoken(text: string): string {
  return text.replace(/\*/g, "");
}

function clipFile(outDir: string, n: number): string {
  return path.join(outDir, `vo-${String(n).padStart(2, "0")}.wav`);
}

function durationOf(file: string): number {
  const header = readFileSync(file);
  return header.readUInt32LE(40) / (header.readUInt32LE(24) * 2);
}

/**
 * The whole voice-over in one request, then cut into beats on the pauses between them.
 *
 * Synthesising a beat at a time would be simpler and would give exact durations for free, but
 * at ten free requests a day it would spend eight of them on a single video and leave the
 * English edition impossible. Reading beats continuously is also the better take: the
 * narrator carries momentum across the boundaries instead of restarting cold eight times.
 *
 * Beats are joined by a blank line because the model gives a paragraph break a longer pause
 * than a sentence stop, which is what makes the boundaries stand out from the pauses inside.
 */
export async function speakNarration(
  narration: Narration,
  outDir: string,
  force = false,
): Promise<Clip[]> {
  const cached = narration.beats.every((b) => existsSync(clipFile(outDir, b.n)));
  if (!force && cached) {
    console.log("  reused voice clips (--force to resynthesise)");
    return narration.beats.map((beat) => ({
      n: beat.n,
      text: beat.text,
      file: clipFile(outDir, beat.n),
      seconds: durationOf(clipFile(outDir, beat.n)),
    }));
  }

  const { pcm, rate } = await synthesise(narration.beats.map((b) => spoken(b.text)).join("\n\n"));
  const trimmed = trimTail(pcm, rate);
  console.log(
    `  [vo] ${(trimmed.length / rate).toFixed(1)}s in one request` +
      `${pcm.length > trimmed.length ? ` (-${((pcm.length - trimmed.length) / rate).toFixed(2)}s tail)` : ""}`,
  );

  const full = toWav(trimmed, rate);
  const words = await alignWords(full);
  cacheWords(outDir, words);
  const ends = beatEndTimes(words, narration.beats.map((b) => spoken(b.text)));

  let from = 0;
  return narration.beats.map((beat, i) => {
    const to = Math.floor(ends[i]! * rate);
    const segment = trimmed.subarray(from, Math.max(to, from + rate / 10));
    from = to;
    const file = clipFile(outDir, beat.n);
    writeFileSync(file, toWav(segment, rate));
    const seconds = segment.length / rate;
    console.log(`  [vo] beat ${beat.n} ${seconds.toFixed(1)}s`);
    return { n: beat.n, text: beat.text, file, seconds };
  });
}
