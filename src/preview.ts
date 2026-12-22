import { mkdirSync } from "node:fs";
import path from "node:path";

import { BUILD_DIR, CTA_TEXTS_UK } from "./config.js";
import { composeSlides } from "./compose.js";
import { FIXTURE, FIXTURE_TITLE, syntheticBackground } from "./fixtures.js";

const outDir = path.join(BUILD_DIR, "preview");
mkdirSync(outDir, { recursive: true });

const backgrounds = FIXTURE.slides.map((slide) => syntheticBackground(slide.n, outDir));
await composeSlides(FIXTURE, backgrounds, outDir, CTA_TEXTS_UK[0]!, FIXTURE_TITLE);
console.log(`\nPreview slides written to ${outDir}`);
