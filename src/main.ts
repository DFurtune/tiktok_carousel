import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR, CTA_TEXTS, REFILL_THRESHOLD } from "./config.js";
import { composeSlides } from "./compose.js";
import { generateBackgrounds } from "./images.js";
import { publish, sendMessage } from "./publish.js";
import { proposeTopics } from "./refill.js";
import { writeScript } from "./script.js";
import {
  appendTopics,
  countPending,
  loadTopics,
  markDone,
  pickTopic,
  publishedToday,
} from "./topics.js";

const { values } = parseArgs({
  options: {
    topic: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});

const dryRun = values["dry-run"] ?? false;

/** Reports every missing secret at once — otherwise CI surfaces them one run at a time. */
function assertSecrets(): void {
  const required = ["GEMINI_API_KEY", "CF_ACCOUNT_ID", "CF_API_TOKEN"];
  if (!dryRun) required.push("TG_BOT_TOKEN", "TG_CHAT_ID");

  const missing = required.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Missing secrets: ${missing.join(", ")}\n` +
        "Locally they go in .env; in CI add them under " +
        "Settings → Secrets and variables → Actions.",
    );
  }
}

/**
 * Tops the queue up before picking, so an empty queue heals inside the same run
 * instead of failing the job and firing a false alarm every morning.
 */
async function refillIfLow(): Promise<void> {
  if (values.topic || countPending() >= REFILL_THRESHOLD) return;

  console.log("\n[0/3] topic queue");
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
    );
  }
}

async function run(): Promise<void> {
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
  if (dryRun) console.log("  dry-run: Telegram publishing is disabled");

  console.log("\n[1/3] script");
  // A rerun after a mid-pipeline failure reuses the script instead of burning quota on it.
  const scriptFile = path.join(outDir, "script.json");
  const cached = !values.force && existsSync(scriptFile);
  const script = cached
    ? (JSON.parse(readFileSync(scriptFile, "utf8")) as Awaited<ReturnType<typeof writeScript>>)
    : await writeScript(topic);
  if (cached) console.log("  reused script.json (--force to regenerate)");
  writeFileSync(scriptFile, JSON.stringify(script, null, 2), "utf8");
  const roles = ["context", "hook", "turn"];
  for (const slide of script.slides) {
    const role = roles[slide.n - 1];
    console.log(`  ${slide.n}.${role ? ` [${role}]` : ""} ${slide.text}`);
  }

  console.log("\n[2/3] images");
  const backgrounds = await generateBackgrounds(topic, script, outDir);
  // Rotates by date so consecutive posts do not close with the same line.
  const cta = CTA_TEXTS[Number(day.replaceAll("-", "")) % CTA_TEXTS.length] ?? CTA_TEXTS[0]!;
  const slides = await composeSlides(script, backgrounds, outDir, cta, topic.title);

  writeFileSync(path.join(outDir, "caption.txt"), script.caption, "utf8");

  console.log("\n[3/3] publish");
  if (dryRun) {
    console.log(`  skipped, slides are in ${outDir}`);
  } else {
    await publish(topic.title, script.caption, slides);
    markDone(topic.id, day);
    console.log("  sent to Telegram");
  }
}

run().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
