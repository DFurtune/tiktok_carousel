import { mkdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { BUILD_DIR } from "./config.js";
import { renderSlide } from "./compose.js";
import { FIXTURE, FIXTURE_TITLE, syntheticBackground } from "./fixtures.js";

// Renders the opening slide on its own, so the title treatment can be iterated on without
// writing a script or spending image quota. Point --bg at a real bg-01.png from a past run
// to see it over a photograph rather than a gradient.
const { values } = parseArgs({
  options: {
    title: { type: "string" },
    text: { type: "string" },
    bg: { type: "string" },
  },
});

const outDir = path.join(BUILD_DIR, "slide1");
mkdirSync(outDir, { recursive: true });

const background = values.bg ?? syntheticBackground(1, outDir);
const title = values.title ?? FIXTURE_TITLE;
const text = values.text ?? FIXTURE.slides[0]!.text;

// A typical carousel is eight slides; the counter is here only to show the real crowding.
await renderSlide(outDir, 1, 8, background, text, { centred: true, title });
console.log(`\n${title}\n${text}\n\nWritten to ${path.join(outDir, "01.png")}`);
