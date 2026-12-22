import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import YAML from "yaml";

import { TOPICS_FILE } from "./config.js";
import type { Topic } from "./types.js";

export function loadTopics(): Topic[] {
  return YAML.parse(readFileSync(TOPICS_FILE, "utf8")) as Topic[];
}

export function countPending(): number {
  return loadTopics().filter((t) => t.status === "pending").length;
}

export function appendTopics(topics: Topic[]): void {
  if (topics.length === 0) return;
  const block = topics
    .map((t) =>
      [
        `- id: ${t.id}`,
        `  title_uk: ${quote(t.title_uk)}`,
        `  title_en: ${quote(t.title_en ?? t.title_uk)}`,
        `  angle: ${quote(t.angle)}`,
        `  era: ${quote(t.era)}`,
        `  style: ${quote(t.style)}`,
        `  status: pending`,
      ].join("\n"),
    )
    .join("\n\n");
  appendFileSync(TOPICS_FILE, `\n${block}\n`, "utf8");
}

function quote(value: string): string {
  return JSON.stringify(value);
}

export function pickTopic(explicitId?: string): Topic {
  const topics = loadTopics();
  if (explicitId) {
    const found = topics.find((t) => t.id === explicitId);
    if (!found) throw new Error(`Unknown topic id: ${explicitId}`);
    return found;
  }
  const next = topics.find((t) => t.status === "pending");
  if (!next) throw new Error("No pending topics left in topics.yaml");
  return next;
}

export function markDone(id: string, day: string): void {
  const lines = readFileSync(TOPICS_FILE, "utf8").split("\n");
  let inTopic = false;
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*-\s+id:\s*/.test(line)) {
      inTopic = line.replace(/^\s*-\s+id:\s*/, "").trim() === id;
    } else if (inTopic && /^\s*status:\s*/.test(line)) {
      const stale = /^\s*published:/.test(lines[i + 1] ?? "") ? 2 : 1;
      lines.splice(i, stale, line.replace(/status:\s*\S+/, "status: done"), `  published: ${day}`);
      changed = true;
      break;
    }
  }
  if (!changed) throw new Error(`Could not find status field for topic: ${id}`);
  writeFileSync(TOPICS_FILE, lines.join("\n"), "utf8");
}

export function publishedToday(day: string): Topic | undefined {
  return loadTopics().find((t) => t.published === day);
}
