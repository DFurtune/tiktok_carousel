import { readFileSync } from "node:fs";
import path from "node:path";

import { PROMPTS_DIR, TEXT_MODEL } from "./config.js";
import { generateGrounded, parseLooseJson } from "./gemini.js";
import type { FactcheckResult, Script, Topic } from "./types.js";

export async function factcheck(topic: Topic, script: Script): Promise<FactcheckResult> {
  const template = readFileSync(path.join(PROMPTS_DIR, "factcheck.txt"), "utf8");
  const claims = script.slides.map((s) => `${s.n}. ${s.text}`).join("\n");
  const prompt = template
    .replace("{title}", topic.title)
    .replace("{era}", topic.era)
    .replace("{claims}", claims);

  const raw = await generateGrounded(TEXT_MODEL, prompt);
  return parseLooseJson<FactcheckResult>(raw);
}

/** A single contradicted claim kills the post: one invented detail about a real
 *  tragedy costs more trust than a missed publication slot. */
export function hasFalseClaim(result: FactcheckResult): boolean {
  return result.verdicts.some((v) => v.status === "false");
}

export function formatSources(result: FactcheckResult): string {
  const lines = result.verdicts.map((v) => {
    const source = v.source ? ` — ${v.source}` : "";
    return `${v.n}. [${v.status}] ${v.note}${source}`;
  });
  return [`Підсумок: ${result.summary}`, "", ...lines].join("\n");
}
