import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createCanvas } from "@napi-rs/canvas";

import { BUILD_DIR, SLIDE_HEIGHT, SLIDE_WIDTH } from "./config.js";
import { composeSlides } from "./compose.js";
import type { Script } from "./types.js";

// Renders the slide design from a fixture with synthetic backgrounds, so layout and
// font coverage can be checked without spending any API quota.
const FIXTURE: Script = {
  hook: "Він пережив Хіросіму, а через *три дні* приїхав у Наґасакі",
  slides: [
    { n: 1, text: "", image_prompt: "" },
    { n: 2, text: "*6 серпня 1945* року він був у відрядженні за три кілометри від епіцентру.", image_prompt: "" },
    { n: 3, text: "Опіки, розірвані барабанні перетинки, *ніч у бомбосховищі*.", image_prompt: "" },
    { n: 4, text: "Наступного дня він сів на потяг і поїхав *додому* — у Наґасакі.", image_prompt: "" },
    { n: 5, text: "9 серпня він доповідав начальнику про вибух, якому той *не вірив*.", image_prompt: "" },
    { n: 6, text: "О *11:02* за вікном знову спалахнуло біле світло.", image_prompt: "" },
    { n: 7, text: "Офіційно подвійним хібакуся його визнали лише у *2009* році.", image_prompt: "" },
  ],
  caption: [
    "Перший абзац фікстури: місце, час і люди до того, як щось пішло не так.",
    "Другий абзац: що саме сталося, з конкретикою, якій не було місця на слайдах.",
    "Третій абзац: наслідки і те, що лишилося нез'ясованим.",
  ].join("\n\n"),
};

function syntheticBackground(index: number, outDir: string): string {
  const canvas = createCanvas(SLIDE_WIDTH, SLIDE_HEIGHT);
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
  const hue = (index * 37) % 360;
  gradient.addColorStop(0, `hsl(${hue}, 24%, 58%)`);
  gradient.addColorStop(1, `hsl(${(hue + 40) % 360}, 28%, 22%)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);

  const file = path.join(outDir, `bg-${String(index).padStart(2, "0")}.png`);
  writeFileSync(file, canvas.encodeSync("png"));
  return file;
}

const outDir = path.join(BUILD_DIR, "preview");
mkdirSync(outDir, { recursive: true });

const backgrounds = FIXTURE.slides.map((slide) => syntheticBackground(slide.n, outDir));
await composeSlides(FIXTURE, backgrounds, outDir);
console.log(`\nPreview slides written to ${outDir}`);
