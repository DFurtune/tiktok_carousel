# tiktok_carousel

Generates documentary carousels for a Ukrainian-language TikTok channel. Every day it takes
the next topic from `topics.yaml`, writes the script, generates the backgrounds, composes the
slides and delivers the finished set to a private Telegram channel. Posting to TikTok is
manual — the Content Posting API locks unaudited clients to private visibility.

## How it works

```
topics.yaml → script (Gemini) → backgrounds (Cloudflare FLUX) → slides (canvas) → Telegram
```

Each run writes `build/<date>__<topic-id>/` containing `01.png…09.png`, `caption.txt`
and `script.json`.

## Secrets

| Variable | Required | Where to get it |
|---|---|---|
| `GEMINI_API_KEY` | yes | aistudio.google.com |
| `TG_BOT_TOKEN` | yes | @BotFather |
| `TG_CHAT_ID` | yes | `getUpdates` after posting in the channel, looks like `-100…` |
| `CF_ACCOUNT_ID` | yes | Cloudflare dashboard → Compute (Workers) → Account details |
| `CF_API_TOKEN` | yes | Cloudflare → API tokens → `Workers AI` template |

Locally they live in `.env`; in CI they are repository secrets.

## Running locally

```bash
nvm use            # Node 22
npm install

npm run preview                      # layout on synthetic backgrounds, no API calls
npm run slide1 -- --title="Озеро Ніос" --bg=build/2026-12-02__franklin/bg-01.png
npm run generate -- --dry-run        # full cycle without sending to Telegram
npm run generate -- --topic=franklin # a specific topic
npm run generate                     # live run
```

If `script.json` already exists for today's topic it is reused, so a rerun after a failure
does not spend Gemini quota twice. `--force` regenerates it.

## Topics

`topics.yaml` is the queue. The pipeline takes the first entry with `status: pending` and
flips it to `done` after a successful delivery.

`title` is Ukrainian. It is printed on slide 1 and sent as the Telegram header, so it has to
read as a label — short, naming the event, place or person. `angle`, `era` and `style` are English
because they end up inside image prompts and FLUX mostly understands English. `style` keeps
all slides of one story in a shared visual language; `era` is repeated into every image prompt
to hold the period.

### Queue auto-refill

When fewer than three topics are pending, the pipeline asks Gemini for five more before doing
anything else, appends them to `topics.yaml` and sends the list to Telegram. The queue never
empties, so the job does not fail with a false alarm every morning.

Deduplication is mechanical: the prompt receives every existing topic, and slug collisions are
filtered in code. That does not prevent thematic drift, so `prompts/topics.txt` lists eight
directions with a cap of two topics per direction — otherwise the queue turns into nothing but
disasters within a month.

Editorial veto stays with the operator: a topic does not air until the next day at the
earliest, so an unwanted line can be deleted from `topics.yaml` after the Telegram notice.

## Carousel structure

The first three slides each do a different job, and the prompt keeps them separate because
collapsing them is the usual way a carousel loses its audience:

1. **Context** — carries the topic title as a red kicker above the text, then names the
   situation: where, when and what it looked like. After this slide alone the reader knows
   what the story is about. Not a teaser.
2. **Hook** — one hard piece of evidence: a number, a duration, a cost, a physical detail, or
   an outcome that contradicts what the reader just assumed. An adjective is not a hook.
3. **The turn** — states what does not add up, opening a question the rest of the carousel
   answers. It must not answer it.

Slides 4 to N-1 advance that question; slide N resolves it or states what stays unexplained.

A closing call-to-action slide is appended in code, not written by the model: it is branding,
it must not drift per topic, and the model has no business inventing claims about the feed.
Its background is slide 1's image, blurred — it bookends the story and spends no extra image
quota. The copy rotates by date across `CTA_TEXTS`, and each line stays literally true, since
an algorithmic feed genuinely does not guarantee a second impression.

## Schedule and retries

The workflow runs at three times a day, roughly forty minutes apart. The extra slots exist
because the dominant failure is a transient 503 across every Gemini model at once, which
clears on its own within tens of minutes.

Waiting between jobs rather than sleeping inside one is deliberate: a sleeping job bills the
whole wait as runner minutes, while an idle schedule costs nothing.

Publishing to Telegram is not idempotent, so a second slot must not post again. When a
carousel reaches the channel, its topic gets `published: <date>` alongside `status: done`,
and any later run that same day exits immediately. `--topic` bypasses the guard for
deliberate manual runs.

Only the last slot reports a failure to Telegram. Alerting on the earlier ones would notify
about something that is about to be retried automatically, which trains the channel to be
ignored.

## Quotas

| Service | Free allowance | One run costs | Resets |
|---|---|---|---|
| Cloudflare Workers AI | 10,000 neurons/day | roughly 1,200–2,000 (8 images at 8 steps) | 00:00 UTC |
| Gemini text | per-minute and per-day request limits | 1–2 requests | rolling |

The per-image cost is wider than the published step price suggests, because processed tiles
are billed on top of diffusion steps. Measured against the dashboard, eight slides land
somewhere between 1,200 and 2,000 neurons, so the daily allowance is good for roughly five to
eight full runs. One scheduled post a day uses well under a quarter of it.

The limit is only reached during heavy testing, when several generations run back to back.
When that happens the run aborts immediately with an explicit message instead of retrying —
the daily cap does not come back mid-run. The topic stays `pending`, so the next scheduled
run picks it up unchanged.

Trust the API response over the dashboard. Cloudflare's "Neurons used today" widget lags
behind enforcement and will happily show 6.6k/10k while the API is already returning 429;
the "Text-to-Image Neurons" figure under Cost Metrics tracks reality more closely.

Gemini image models are **not** usable here: they report `limit: 0` on the free tier, meaning
billing-only. They stay reachable behind `IMAGE_PROVIDER=gemini` for a paid project, and are
deliberately not an automatic fallback — without billing they only add doomed retries.

## Why it is built this way

**Slides are sent as documents, not photos.** `sendPhoto` re-encodes to lossy JPEG and
downscales, which visibly degrades the text baked into the slide.

**Image prompts never name a real person.** Generators either block or distort recognizable
individuals, so subjects are described generically: age, clothing, surroundings, era.

**`period-accurate` and `no modern objects` in the prompt suffix.** Without them FLUX drops a
glass office tower and a computer monitor into a 1945 scene.

**3:4, not 9:16.** TikTok letterboxes a 3:4 photo, so its own chrome falls outside the image
rather than on top of the text.

**FLUX runs at 8 diffusion steps, not the default 4.** Four steps produce visibly soft images
with no focal subject. Eight cost roughly 100 neurons each, which still leaves about 100 free
images a day — plenty for eight slides.

**The image prompt is written as a brief to a photographer.** `Authentic documentary
photograph… in <era>. Scene: … Visual style: …` pulls FLUX out of abstract mood and into a
concrete scene far more reliably than a comma-separated list of adjectives. The word
"cinematic" is deliberately absent — it drags the output towards graded, staged movie stills.
The era sits in the opening clause because diffusion models weight the start of a prompt most
heavily; further back, clothing drifts towards the present day.

**The suffix names what the output must not be.** `not a painting, not an illustration, not
CGI, not a 3D render, not AI-looking` does more for realism than any amount of positive
description, and `natural available light, candid and unposed, imperfect handheld framing`
beats "dramatic lighting", which is a request for stylisation.

**Topic `style` fields must describe what a camera would capture.** "Painterly documentary
realism" and similar "aesthetics" are an order for illustration. Even for events predating
photography the slides are photorealistic reconstructions, never period artwork.

**Emphasis via `*asterisks*`.** The model marks one to three key words per slide and the
renderer draws them in red. Without it the text reads as a flat grey wall.

**The slide-1 title is the topic title, not a second generated one.** It is already written,
already Ukrainian and already the Telegram header, so reusing it means the slide and the
message can never disagree — and the headline stays under direct editorial control: editing
`topics.yaml` edits what appears on the slide.

**The blurred background is overdrawn past the frame.** A blur samples beyond its source, so
drawing the image at exact frame size fades the border to transparent. `drawCover` scales up
by three times the blur radius to give it something to sample.

**Topics must not ask for fog or grain.** `heavy mist` and `film grain` in `style` are an
order for softness that nothing downstream can undo.

**Fonts are committed to the repo.** Otherwise local and CI renders pick up different system
faces and the layout drifts unnoticed.

**Text generation walks a list of models, it does not retry one.** `TEXT_MODELS` is ordered
by output quality for Ukrainian, lite models last. A "high demand" 503 hits an individual
model and lasts minutes, so moving to the next one recovers far faster than any backoff on
the saturated one. Pinned versions lead the list because the `-latest` aliases carry the
whole platform's traffic and were the first to start timing out.

**Retries catch exceptions, not just status codes.** A `fetch` timeout throws `TimeoutError`
past the `res.status` check — without a `try` around the request it killed the whole run on
the first attempt. A dropped connection surfaces the same way, as a bare `fetch failed` with
no status to inspect.

**Telegram calls retry too, and rebuild their body each attempt.** Publishing is the only
step that runs after the image quota has already been spent, and the slide upload is a single
multipart request of several megabytes — the most fragile call in the pipeline. Retrying it
means reconstructing the `FormData`: one carrying Blobs is consumed by the first `fetch`, so
a reused instance would retry with an empty body. 5xx and 429 retry, other 4xx stop.

**`.npmrc` pins the public registry.** The global npm config on the author's machine points at
an internal corporate proxy, which baked unreachable URLs into `package-lock.json` and made CI
fail with `ETIMEDOUT` while everything worked locally.
