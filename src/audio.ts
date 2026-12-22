// 16-bit mono PCM helpers, shared by the voice sampler and the video pipeline.

const WINDOW_SECONDS = 0.02;
/** Share of the clip's own speech peak below which a window counts as silence. */
const QUIET = 0.15;
/**
 * The burst has loud and quiet moments of its own, so a single quiet window proves nothing —
 * only a sustained run is the real gap between the last word and the artifact.
 */
const MIN_GAP_WINDOWS = 3;
/** The artifact is a burst, not a tail of speech: anything longer than this is a real word. */
const MAX_ARTIFACT_SECONDS = 0.6;
/** How much louder than the body of the clip the burst has to be before it is cut. */
const BURST_RATIO = 1.5;

function envelope(pcm: Int16Array, window: number): number[] {
  const rms: number[] = [];
  for (let start = 0; start + window <= pcm.length; start += window) {
    let sum = 0;
    for (let i = start; i < start + window; i++) sum += pcm[i]! * pcm[i]!;
    rms.push(Math.sqrt(sum / window));
  }
  return rms;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

/**
 * Gemini TTS ends a clip with a short burst of garbage that is *louder* than the speech,
 * so trimming by a silence threshold keeps the burst and cuts the words instead. This finds
 * it by level: a final fragment shorter than a word and far louder than the body of the clip
 * is dropped back to the last near-silent window. Clips without one are returned untouched.
 */
export function trimTail(pcm: Int16Array, rate: number): Int16Array {
  const window = Math.floor(rate * WINDOW_SECONDS);
  const rms = envelope(pcm, window);
  if (rms.length === 0) return pcm;

  // Levels are measured against the body of the clip, never the whole of it: the burst is
  // the loudest thing in the file, so using the global peak as the reference hides it.
  const bodyEnd = rms.length - Math.ceil(MAX_ARTIFACT_SECONDS / WINDOW_SECONDS);
  if (bodyEnd <= 0) return pcm;
  const body = rms.slice(0, bodyEnd);
  const quietLevel = Math.max(...body) * QUIET;
  const speechLevel = percentile(body, 0.95);

  let run = 0;
  let gapStart = -1;
  for (let i = rms.length - 1; i >= 0; i--) {
    run = rms[i]! < quietLevel ? run + 1 : 0;
    if (run >= MIN_GAP_WINDOWS) {
      gapStart = i;
      break;
    }
  }
  if (gapStart < 0) return pcm;

  const tail = rms.slice(gapStart);
  const tooLong = tail.length * WINDOW_SECONDS > MAX_ARTIFACT_SECONDS;
  const loudEnough = Math.max(...tail) > speechLevel * BURST_RATIO;
  if (tooLong || !loudEnough) return pcm;

  return pcm.subarray(0, gapStart * window);
}

/** The TTS API returns headerless PCM, which no player will open on its own. */
export function toWav(pcm: Int16Array, rate: number): Buffer {
  const header = Buffer.alloc(44);
  const bytes = pcm.length * 2;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + bytes, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, bytes)]);
}
