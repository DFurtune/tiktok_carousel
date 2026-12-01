import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR } from "./config.js";
import { composeSlides } from "./compose.js";
import { factcheck, formatSources, hasFalseClaim } from "./factcheck.js";
import { generateBackgrounds } from "./images.js";
import { publish, sendMessage } from "./publish.js";
import { writeScript } from "./script.js";
import { pickTopic, setStatus } from "./topics.js";

const { values } = parseArgs({
  options: {
    topic: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    "skip-factcheck": { type: "boolean", default: false },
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

  console.log("\n[1/4] script");
  const script = await writeScript(topic);
  writeFileSync(path.join(outDir, "script.json"), JSON.stringify(script, null, 2), "utf8");
  console.log(`  hook: ${script.hook}`);
  for (const slide of script.slides) console.log(`  ${slide.n}. ${slide.text}`);

  console.log("\n[2/4] factcheck");
  if (values["skip-factcheck"]) {
    console.log("  skipped");
  } else {
    const result = await factcheck(topic, script);
    const sources = formatSources(result);
    writeFileSync(path.join(outDir, "sources.txt"), sources, "utf8");
    console.log(`  ${result.summary}`);
    for (const v of result.verdicts) console.log(`  ${v.n}. ${v.status} — ${v.note}`);

    if (hasFalseClaim(result)) {
      // Topic stays pending so a rerun picks it up again with a fresh script.
      const failed = result.verdicts.filter((v) => v.status === "false");
      const detail = failed.map((v) => `${v.n}. ${v.note}`).join("\n");
      if (!dryRun) {
        await sendMessage(`⚠️ ${topic.title}: факт-чек не пройдено, пост скасовано.\n\n${detail}`);
      }
      throw new Error(`Factcheck rejected ${failed.length} claim(s):\n${detail}`);
    }
  }

  console.log("\n[3/4] images");
  const backgrounds = await generateBackgrounds(topic, script, outDir);
  const slides = await composeSlides(script, backgrounds, outDir);

  const caption = `${script.caption}\n\n${script.hashtags.join(" ")}`;
  writeFileSync(path.join(outDir, "caption.txt"), caption, "utf8");

  console.log("\n[4/4] publish");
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
