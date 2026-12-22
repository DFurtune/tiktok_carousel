import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR, EDITIONS, TARGET_SECONDS } from "./config.js";
import { adaptNarration, writeNarration } from "./narration.js";
import { pickTopic } from "./topics.js";
import { buildVideo } from "./video.js";
import { speakNarration } from "./voice.js";
import type { Narration, Script } from "./types.js";

// Builds one video from a build directory that already has a script and backgrounds, so the
// video stages can be iterated on without regenerating anything that costs image quota.
const { values } = parseArgs({
  options: {
    dir: { type: "string" },
    topic: { type: "string" },
    lang: { type: "string", default: "uk" },
    seconds: { type: "string" },
    force: { type: "boolean", default: false },
  },
});

const lang = values.lang ?? "uk";
if (!EDITIONS.some((edition) => edition.code === lang)) {
  throw new Error(`Unknown --lang: ${lang}. Use ${EDITIONS.map((e) => e.code).join(" or ")}.`);
}

const outDir = values.dir ?? path.join(BUILD_DIR, "2026-12-02__franklin");
const topic = pickTopic(values.topic ?? path.basename(outDir).split("__")[1]);
const seconds = Number(values.seconds ?? TARGET_SECONDS);

const scriptFile = path.join(outDir, "script.uk.json");
if (!existsSync(scriptFile)) throw new Error(`No script.uk.json in ${outDir}`);
const script = JSON.parse(readFileSync(scriptFile, "utf8")) as Script;

// Backgrounds stay at the root of the build: both editions are cut over the same images.
const backgrounds = script.slides.map((slide) => {
  const file = path.join(outDir, `bg-${String(slide.n).padStart(2, "0")}.png`);
  if (!existsSync(file)) throw new Error(`Missing ${file}`);
  return file;
});

async function narrationFor(dir: string, produce: () => Promise<Narration>): Promise<Narration> {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "narration.json");
  if (!values.force && existsSync(file)) {
    console.log(`  reused ${path.relative(outDir, file)} (--force to regenerate)`);
    return JSON.parse(readFileSync(file, "utf8")) as Narration;
  }
  const narration = await produce();
  writeFileSync(file, JSON.stringify(narration, null, 2), "utf8");
  return narration;
}

const workDir = path.join(outDir, lang);
console.log(`\n▶ ${topic.title_uk} [${lang}] → ${workDir}\n`);

console.log("[1/3] narration");
// The English voice-over is adapted from the Ukrainian one, so that one is built either way.
const ukrainian = await narrationFor(path.join(outDir, "uk"), () =>
  writeNarration(topic, script, seconds),
);
const narration =
  lang === "en"
    ? await narrationFor(workDir, () => adaptNarration(topic, ukrainian, seconds))
    : ukrainian;

const words = narration.beats.reduce((n, b) => n + b.text.split(/\s+/).length, 0);
for (const beat of narration.beats) console.log(`  ${beat.n}. ${beat.text}`);
console.log(`  ${words} words`);

console.log("\n[2/3] voice");
const clips = await speakNarration(narration, workDir, values.force);

console.log("\n[3/3] video");
const file = await buildVideo(clips, backgrounds, workDir);
console.log(`\nopen ${file}`);
