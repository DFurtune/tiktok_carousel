import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { requireEnv } from "./config.js";

const MODEL = "@cf/openai/whisper-large-v3-turbo";

export interface Word {
  word: string;
  start: number;
  end: number;
}

interface WhisperResponse {
  success?: boolean;
  errors?: unknown;
  result?: { segments?: Array<{ words?: Word[] }> };
}

/**
 * Word-level timings for a finished voice-over.
 *
 * The beats are read in one continuous take, so their boundaries have to be recovered from
 * the audio. Pause length cannot do it — measured on a real narration, the gaps between beats
 * ran 380-560 ms while gaps *inside* them reached 880 ms, so the longest silence in the file
 * was not a boundary at all. Timings from the transcript settle it instead, and they are
 * exact enough to drive the subtitles too. Costs about 40 neurons a minute of audio.
 */
export async function alignWords(wav: Buffer): Promise<Word[]> {
  const account = requireEnv("CF_ACCOUNT_ID");
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${MODEL}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${requireEnv("CF_API_TOKEN")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ audio: wav.toString("base64") }),
    signal: AbortSignal.timeout(180_000),
  });

  if (!res.ok) throw new Error(`Whisper ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const data = (await res.json()) as WhisperResponse;
  if (!data.success) throw new Error(`Whisper rejected the audio: ${JSON.stringify(data.errors).slice(0, 300)}`);

  const words = (data.result?.segments ?? []).flatMap((s) => s.words ?? []);
  if (words.length === 0) throw new Error("Whisper returned no word timings");
  return words;
}

/** Where a word sits in time, on the timeline of the whole narration. */
export interface Span {
  start: number;
  end: number;
}

/** The letters and digits of each item, with the index of the item each one came from. */
function stream(items: string[]): { chars: string; owners: number[] } {
  const chars: string[] = [];
  const owners: number[] = [];
  items.forEach((item, index) => {
    for (const char of item.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")) {
      chars.push(char);
      owners.push(index);
    }
  });
  return { chars: chars.join(""), owners };
}

const DIAGONAL = 0;
const SKIP_SCRIPT = 1;
const SKIP_HEARD = 2;

/**
 * Edit-distance alignment of two character streams, returning for each character of the first
 * the character of the second it lines up with, or -1 where it lines up with nothing.
 *
 * Matching greedily instead — walking both streams and taking words until their lengths agree
 * — looks adequate and is not: the transcript differs from the script in small ways («Терор»
 * for «Террор»), and a greedy walk answers a one-character difference by swallowing the next
 * word, after which it is permanently out of step. Measured on one narration, that reached
 * twenty seconds of drift by the end. This recovers at the next character that does agree.
 */
function matchChars(a: string, b: string): Int32Array {
  const width = b.length + 1;
  const move = new Uint8Array((a.length + 1) * width);
  let previous = new Int32Array(width);
  let current = new Int32Array(width);

  for (let j = 1; j <= b.length; j++) {
    previous[j] = j;
    move[j] = SKIP_HEARD;
  }

  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    move[i * width] = SKIP_SCRIPT;
    for (let j = 1; j <= b.length; j++) {
      const diagonal = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      const skipScript = previous[j]! + 1;
      const skipHeard = current[j - 1]! + 1;
      const best = Math.min(diagonal, skipScript, skipHeard);
      current[j] = best;
      move[i * width + j] =
        best === diagonal ? DIAGONAL : best === skipScript ? SKIP_SCRIPT : SKIP_HEARD;
    }
    [previous, current] = [current, previous];
  }

  const match = new Int32Array(a.length).fill(-1);
  let i = a.length;
  let j = b.length;
  while (i > 0 && j > 0) {
    const step = move[i * width + j];
    if (step === DIAGONAL) {
      match[i - 1] = j - 1;
      i--;
      j--;
    } else if (step === SKIP_SCRIPT) {
      i--;
    } else {
      j--;
    }
  }
  return match;
}

/**
 * The time span of each piece of the script, found by aligning it with the transcript. Pieces
 * can be single words, for the subtitles, or whole beats, for cutting the take apart.
 */
export function alignTokens(words: Word[], tokens: string[]): Span[] {
  const script = stream(tokens);
  const heard = stream(words.map((word) => word.word));
  const match = matchChars(script.chars, heard.chars);

  const first = new Array<number>(tokens.length).fill(-1);
  const last = new Array<number>(tokens.length).fill(-1);
  for (let i = 0; i < script.owners.length; i++) {
    const j = match[i]!;
    if (j < 0) continue;
    const token = script.owners[i]!;
    if (first[token] === -1) first[token] = heard.owners[j]!;
    last[token] = heard.owners[j]!;
  }

  // A token that aligned with nothing — punctuation, or a word the transcript dropped — takes
  // no time of its own and sits where the one before it ended.
  let clock = words[0]?.start ?? 0;
  return tokens.map((_, token) => {
    const from = first[token]!;
    if (from === -1) return { start: clock, end: clock };
    const span = { start: words[from]!.start, end: words[last[token]!]!.end };
    clock = span.end;
    return span;
  });
}

export function beatEndTimes(words: Word[], beats: string[]): number[] {
  return alignTokens(words, beats).map((span) => span.end);
}

/**
 * Alignment is cached beside the clips so the subtitles can be rebuilt without paying for the
 * transcript again — the voice-over it describes is itself cached, so it cannot have changed.
 */
function wordsFile(outDir: string): string {
  return path.join(outDir, "words.json");
}

export function cacheWords(outDir: string, words: Word[]): void {
  writeFileSync(wordsFile(outDir), JSON.stringify(words), "utf8");
}

export function cachedWords(outDir: string): Word[] | undefined {
  const file = wordsFile(outDir);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Word[]) : undefined;
}
