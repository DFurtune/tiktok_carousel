import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR, EDITIONS, REFILL_THRESHOLD, TARGET_SECONDS, requireEnv } from "./config.js";
import type { Edition } from "./config.js";
import { composeSlides } from "./compose.js";
import { generateBackgrounds } from "./images.js";
import { adaptNarration, writeNarration } from "./narration.js";
import { publish, sendMessage } from "./publish.js";
import { proposeTopics } from "./refill.js";
import { adaptScript, writeScript } from "./script.js";
import {
  appendTopics,
  countPending,
  loadTopics,
  markDone,
  pickTopic,
  publishedToday,
} from "./topics.js";
import { buildVideo } from "./video.js";
import { speakNarration } from "./voice.js";
import type { Narration, Script } from "./types.js";

const { values } = parseArgs({
  options: {
    topic: { type: "string" },
    lang: { type: "string" },
    format: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});

const dryRun = values["dry-run"] ?? false;

const editions = EDITIONS.filter((e) => !values.lang || e.code === values.lang);

const FORMATS = ["carousel", "video"] as const;
type Format = (typeof FORMATS)[number];

/**
 * Formats alternate by date rather than by what went out last. A date always maps to the same
 * format, so a day the pipeline missed leaves the rhythm where it was instead of inverting it
 * for every day that follows — and a re-run of a given day always produces the same thing.
 */
function formatFor(day: string): Format {
  return FORMATS[Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000) % FORMATS.length]!;
}

function assertSecrets(): void {
  const required = ["GEMINI_API_KEY", "CF_ACCOUNT_ID", "CF_API_TOKEN"];
  if (!dryRun) required.push("TG_BOT_TOKEN", ...editions.map((e) => e.chatIdEnv));

  const missing = required.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Missing secrets: ${missing.join(", ")}\n` +
        "Locally they go in .env; in CI add them under " +
        "Settings → Secrets and variables → Actions.",
    );
  }
}

async function refillIfLow(): Promise<void> {
  if (values.topic || countPending() >= REFILL_THRESHOLD) return;

  console.log("\n[0/4] topic queue");
  const fresh = await proposeTopics(loadTopics());
  if (fresh.length === 0) {
    console.warn("  model proposed nothing new, queue unchanged");
    return;
  }

  appendTopics(fresh);
  const list = fresh.map((t) => `• ${t.title_uk} — ${t.era}`).join("\n");
  console.log(`  appended ${fresh.length} topics to topics.yaml:\n${list}`);
  if (!dryRun) {
    await sendMessage(
      `🗂 Долито ${fresh.length} нових тем у чергу:\n\n${list}\n\n` +
        `Якщо якась не підходить — видали її рядок у topics.yaml до того, як вона вийде в ефір.`,
      requireEnv("TG_CHAT_ID_UK"),
    );
  }
}

async function cached<T>(file: string, produce: () => Promise<T>): Promise<T> {
  if (!values.force && existsSync(file)) {
    console.log(`  reused ${path.relative(BUILD_DIR, file)} (--force to regenerate)`);
    return JSON.parse(readFileSync(file, "utf8")) as T;
  }
  const value = await produce();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
  return value;
}

function logSlides(script: Script): void {
  const roles = ["context", "hook", "turn"];
  for (const slide of script.slides) {
    const role = roles[slide.n - 1];
    console.log(`  ${slide.n}.${role ? ` [${role}]` : ""} ${slide.text}`);
  }
}

function pickCta(edition: Edition, day: string): string {
  return edition.cta[Number(day.replaceAll("-", "")) % edition.cta.length]!;
}

async function run(): Promise<void> {
  if (editions.length === 0) {
    throw new Error(`Unknown --lang: ${values.lang}. Use ${EDITIONS.map((e) => e.code).join(" or ")}.`);
  }
  if (values.format && !FORMATS.includes(values.format as Format)) {
    throw new Error(`Unknown --format: ${values.format}. Use ${FORMATS.join(" or ")}.`);
  }
  assertSecrets();

  const day = new Date().toISOString().slice(0, 10);
  const already = values.topic ? undefined : publishedToday(day);
  if (already) {
    console.log(`\n✓ ${already.title_uk} already published on ${day}, nothing to do`);
    return;
  }

  await refillIfLow();

  const topic = pickTopic(values.topic);
  const outDir = path.join(BUILD_DIR, `${day}__${topic.id}`);
  mkdirSync(outDir, { recursive: true });

  const format = (values.format as Format | undefined) ?? formatFor(day);

  console.log(`\n▶ ${topic.title_uk} (${topic.id}) → ${outDir}`);
  console.log(`  format: ${format}`);
  console.log(`  editions: ${editions.map((e) => e.code).join(", ")}`);
  if (dryRun) console.log("  dry-run: Telegram publishing is disabled");

  console.log("\n[1/5] script");
  const script = await cached(path.join(outDir, "script.uk.json"), () => writeScript(topic));
  logSlides(script);

  // Run on video days too: the caption posted beside the video comes out of this pass, and it
  // describes the story rather than the slides, so it is the right text either way.
  const texts = new Map<string, Script>([["uk", script]]);
  if (editions.some((e) => e.code === "en")) {
    console.log("\n[2/5] english adaptation");
    try {
      const english = await cached(path.join(outDir, "script.en.json"), () =>
        adaptScript(topic, script),
      );
      texts.set("en", english);
      logSlides(english);
    } catch (err) {
      if (editions.length === 1) throw err;
      console.warn(`  ✖ ${err instanceof Error ? err.message : String(err)}`);
      console.warn("  publishing the Ukrainian edition only");
    }
  }

  console.log("\n[3/5] images");
  const backgrounds = await generateBackgrounds(topic, script, outDir, values.force);

  // The English voice-over is adapted from the Ukrainian one, so that one is written whichever
  // editions are being built.
  let ukrainian: Narration | undefined;
  const narrationFor = async (edition: Edition, dir: string): Promise<Narration> => {
    ukrainian ??= await cached(path.join(outDir, "uk", "narration.json"), () =>
      writeNarration(topic, script, TARGET_SECONDS),
    );
    if (edition.code === "uk") return ukrainian;
    return cached(path.join(dir, "narration.json"), () =>
      adaptNarration(topic, ukrainian!, TARGET_SECONDS),
    );
  };

  console.log(`\n[4/5] ${format}`);
  const builds = [];
  for (const edition of editions) {
    const text = texts.get(edition.code);
    if (!text) continue;
    const dir = path.join(outDir, edition.code);
    mkdirSync(dir, { recursive: true });
    const title = edition.code === "en" ? (topic.title_en ?? topic.title_uk) : topic.title_uk;
    console.log(`  ${edition.code}: ${title}`);

    try {
      let files: string[];
      if (format === "carousel") {
        files = await composeSlides(text, backgrounds, dir, pickCta(edition, day), title);
      } else {
        const clips = await speakNarration(await narrationFor(edition, dir), dir, values.force);
        files = [await buildVideo(clips, backgrounds, dir)];
      }
      writeFileSync(path.join(dir, "caption.txt"), text.caption, "utf8");
      builds.push({ edition, title, caption: text.caption, files });
    } catch (err) {
      // One edition failing — a voice-over that ran into the daily quota, most likely —
      // should cost that edition and not the one that is already built.
      if (editions.length === 1) throw err;
      console.warn(`  ✖ ${edition.code}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (builds.length === 0) throw new Error("Every edition failed to build");

  console.log("\n[5/5] publish");
  if (dryRun) {
    console.log(`  skipped, the post is in ${outDir}`);
    return;
  }

  let marked = false;
  for (const build of builds) {
    await publish(build.title, build.caption, build.files, requireEnv(build.edition.chatIdEnv));
    console.log(`  sent ${build.edition.code} to Telegram`);
    if (!marked && !values.lang) {
      markDone(topic.id, day);
      marked = true;
    }
  }
}

run().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
