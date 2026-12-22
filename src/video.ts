import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { alignWords, cacheWords, cachedWords } from "./align.js";
import { VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH, ZOOM_DEPTH } from "./config.js";
import { renderSubtitles } from "./subtitles.js";
import type { Clip } from "./types.js";

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      stdio: ["ignore", "inherit", "inherit"],
    });
    proc.on("error", (err) =>
      reject(new Error(`ffmpeg could not be started (${err.message}). Install it: brew install ffmpeg`)),
    );
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`)),
    );
  });
}

/**
 * Ken Burns over one still. The image is pre-scaled well above the output before zoompan
 * runs, because zoompan steps the crop in whole output pixels — at 1:1 that quantisation is
 * visible as a judder every few frames. Direction alternates so consecutive cuts do not all
 * push the same way.
 */
function kenBurns(index: number, frames: number): string {
  const over = 2;
  const grow = `${ZOOM_DEPTH}*on/${frames}`;
  const zoom = index % 2 === 0 ? `1+${grow}` : `${1 + ZOOM_DEPTH}-${grow}`;
  return [
    `[${index}:v]scale=${VIDEO_WIDTH * over}:${VIDEO_HEIGHT * over}:force_original_aspect_ratio=increase`,
    `crop=${VIDEO_WIDTH * over}:${VIDEO_HEIGHT * over}`,
    `zoompan=z='${zoom}':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'` +
      `:s=${VIDEO_WIDTH}x${VIDEO_HEIGHT}:fps=${VIDEO_FPS}`,
    `setsar=1[v${index}]`,
  ].join(",");
}

/**
 * Word timings, from the cache the voice-over left behind or, for a build made before that
 * cache existed, from one fresh transcript of the finished narration.
 */
async function spokenWords(outDir: string, audio: string) {
  const cached = cachedWords(outDir);
  if (cached) return cached;
  const words = await alignWords(readFileSync(audio));
  cacheWords(outDir, words);
  return words;
}

/**
 * Builds the narration track first, as a file, instead of concatenating audio inside the
 * video filter graph: the clips are already separate files with known durations, and keeping
 * the two passes apart means a filter-graph failure cannot cost the TTS calls.
 */
async function buildNarration(clips: Clip[], outDir: string): Promise<string> {
  const listFile = path.join(outDir, "vo.txt");
  const audio = path.join(outDir, "narration.wav");
  writeFileSync(listFile, clips.map((c) => `file '${path.resolve(c.file)}'`).join("\n"), "utf8");
  await run(["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", audio]);
  return audio;
}

export async function buildVideo(clips: Clip[], backgrounds: string[], outDir: string): Promise<string> {
  const audio = await buildNarration(clips, outDir);
  const subs = renderSubtitles(clips, await spokenWords(outDir, audio), outDir);

  const inputs: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];

  clips.forEach((clip, i) => {
    const background = backgrounds[clip.n - 1];
    if (!background) throw new Error(`No background for beat ${clip.n}`);
    // A single still in, N frames out: zoompan's `d` does the duration, so the input needs
    // no -loop and no -t, and the segment can never drift from the beat it belongs to.
    inputs.push("-i", background);
    filters.push(kenBurns(i, Math.max(1, Math.round(clip.seconds * VIDEO_FPS))));
    labels.push(`[v${i}]`);
  });

  // Hard cuts, not crossfades: the cut lands on a finished sentence, which reads as deliberate
  // in a documentary, and a chain of xfades is the most fragile part of a graph this size.
  filters.push(`${labels.join("")}concat=n=${clips.length}:v=1:a=0[joined]`);

  // The subtitle playlist carries its own timing, so it only has to be resampled to the output
  // frame rate before it goes on — the overlay itself needs no switching.
  const track = clips.length;
  filters.push(`[${track}:v]fps=${VIDEO_FPS},format=rgba[subs]`);
  filters.push(`[joined][subs]overlay=x=0:y=${subs.y}:eof_action=pass[out]`);

  const file = path.join(outDir, "video.mp4");
  await run([
    ...inputs,
    "-f", "concat", "-safe", "0", "-i", subs.list,
    "-i", audio,
    "-filter_complex", filters.join(";"),
    "-map", "[out]",
    "-map", `${track + 1}:a`,
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "128k",
    // The voice arrives at 24 kHz, which is a legal but unusual rate for mp4; resampling to
    // 48 kHz keeps the file to what phone players and the platform's own re-encode expect.
    "-ar", "48000",
    "-movflags", "+faststart",
    "-shortest",
    file,
  ]);

  const seconds = clips.reduce((sum, c) => sum + c.seconds, 0);
  console.log(`  [video] ${path.basename(file)} ${seconds.toFixed(1)}s`);
  return file;
}
