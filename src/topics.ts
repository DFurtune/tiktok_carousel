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

/**
 * Appends raw YAML text instead of re-serialising the parsed document, so the header
 * comments explaining each field survive every top-up.
 */
export function appendTopics(topics: Topic[]): void {
  if (topics.length === 0) return;
  const block = topics
    .map((t) =>
      [
        `- id: ${t.id}`,
        `  title: ${quote(t.title)}`,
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

/**
 * Rewrites only the status line of one topic instead of re-serialising the file,
 * so comments and formatting in topics.yaml survive.
 */
export function markDone(id: string, day: string): void {
  const lines = readFileSync(TOPICS_FILE, "utf8").split("\n");
  let inTopic = false;
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*-\s+id:\s*/.test(line)) {
      inTopic = line.replace(/^\s*-\s+id:\s*/, "").trim() === id;
    } else if (inTopic && /^\s*status:\s*/.test(line)) {
      lines.splice(i, 1, line.replace(/status:\s*\S+/, "status: done"), `  published: ${day}`);
      changed = true;
      break;
    }
  }
  if (!changed) throw new Error(`Could not find status field for topic: ${id}`);
  writeFileSync(TOPICS_FILE, lines.join("\n"), "utf8");
}

/**
 * Publishing to Telegram is not idempotent, so the retry slots later in the day must be able
 * to tell that the post already went out. The queue file doubles as that record.
 */
export function publishedToday(day: string): Topic | undefined {
  return loadTopics().find((t) => t.published === day);
}
