import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR, EDITIONS, REFILL_THRESHOLD, requireEnv } from "./config.js";
import type { Edition } from "./config.js";
import { composeSlides } from "./compose.js";
import { generateBackgrounds } from "./images.js";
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
import type { Script } from "./types.js";

const { values } = parseArgs({
  options: {
    topic: { type: "string" },
    lang: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});

const dryRun = values["dry-run"] ?? false;

const editions = EDITIONS.filter((e) => !values.lang || e.code === values.lang);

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
  const list = fresh.map((t) => `• ${t.title} — ${t.era}`).join("\n");
  console.log(`  appended ${fresh.length} topics to topics.yaml:\n${list}`);
  if (!dryRun) {
    await sendMessage(
      `🗂 Долито ${fresh.length} нових тем у чергу:\n\n${list}\n\n` +
        `Якщо якась не підходить — видали її рядок у topics.yaml до того, як вона вийде в ефір.`,
      requireEnv("TG_CHAT_ID"),
    );
  }
}

async function cached(file: string, produce: () => Promise<Script>): Promise<Script> {
  if (!values.force && existsSync(file)) {
    console.log(`  reused ${path.basename(file)} (--force to regenerate)`);
    return JSON.parse(readFileSync(file, "utf8")) as Script;
  }
  const script = await produce();
  writeFileSync(file, JSON.stringify(script, null, 2), "utf8");
  return script;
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
  assertSecrets();

  const day = new Date().toISOString().slice(0, 10);
  const already = values.topic ? undefined : publishedToday(day);
  if (already) {
    console.log(`\n✓ ${already.title} already published on ${day}, nothing to do`);
    return;
  }

  await refillIfLow();

  const topic = pickTopic(values.topic);
  const outDir = path.join(BUILD_DIR, `${day}__${topic.id}`);
  mkdirSync(outDir, { recursive: true });

  console.log(`\n▶ ${topic.title} (${topic.id}) → ${outDir}`);
  console.log(`  editions: ${editions.map((e) => e.code).join(", ")}`);
  if (dryRun) console.log("  dry-run: Telegram publishing is disabled");

  console.log("\n[1/4] script");
  const script = await cached(path.join(outDir, "script.json"), () => writeScript(topic));
  logSlides(script);

  const texts = new Map<string, Script>([["uk", script]]);
  if (editions.some((e) => e.code === "en")) {
    console.log("\n[2/4] english adaptation");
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

  console.log("\n[3/4] images and slides");
  const backgrounds = await generateBackgrounds(topic, script, outDir, values.force);

  const builds = [];
  for (const edition of editions) {
    const text = texts.get(edition.code);
    if (!text) continue;
    const dir = path.join(outDir, edition.code);
    mkdirSync(dir, { recursive: true });
    const title = edition.code === "en" ? (topic.title_en ?? topic.title) : topic.title;
    console.log(`  ${edition.code}: ${title}`);
    const slides = await composeSlides(text, backgrounds, dir, pickCta(edition, day), title);
    writeFileSync(path.join(dir, "caption.txt"), text.caption, "utf8");
    builds.push({ edition, title, caption: text.caption, slides });
  }

  console.log("\n[4/4] publish");
  if (dryRun) {
    console.log(`  skipped, slides are in ${outDir}`);
    return;
  }

  let marked = false;
  for (const build of builds) {
    await publish(build.title, build.caption, build.slides, requireEnv(build.edition.chatIdEnv));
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
