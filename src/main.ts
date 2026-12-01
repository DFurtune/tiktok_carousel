import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR } from "./config.js";
import { composeSlides } from "./compose.js";
import { generateBackgrounds } from "./images.js";
import { publish } from "./publish.js";
import { writeScript } from "./script.js";
import { pickTopic, setStatus } from "./topics.js";

const { values } = parseArgs({
  options: {
    topic: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    force: { type: "boolean", default: false },
  },
});

const dryRun = values["dry-run"] ?? false;

async function run(): Promise<void> {
  const topic = pickTopic(values.topic);
  const day = new Date().toISOString().slice(0, 10);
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
  console.log(`  hook: ${script.hook}`);
  for (const slide of script.slides) console.log(`  ${slide.n}. ${slide.text}`);

  console.log("\n[2/3] images");
  const backgrounds = await generateBackgrounds(topic, script, outDir);
  const slides = await composeSlides(script, backgrounds, outDir);

  const caption = `${script.caption}\n\n${script.hashtags.join(" ")}`;
  writeFileSync(path.join(outDir, "caption.txt"), caption, "utf8");

  console.log("\n[3/3] publish");
  if (dryRun) {
    console.log(`  skipped, slides are in ${outDir}`);
  } else {
    await publish(day, topic.title, script.caption, script.hashtags, slides);
    setStatus(topic.id, "done");
    console.log("  sent to Telegram");
  }
}

run().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
