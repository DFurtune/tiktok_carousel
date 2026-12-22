# tiktok_carousel

Generates documentary posts for a Ukrainian and an English TikTok channel, alternating format
by day: a carousel one day, a narrated video the next. Every day it takes the next topic from
`topics.yaml`, writes the script, generates the backgrounds, builds both editions and delivers
each to its own private Telegram channel. Posting to TikTok is manual — the Content Posting
API locks unaudited clients to private visibility.

## How it works

```
topics.yaml → script (Gemini) ─┬─ carousel day → slides (canvas)      ─┐
              ↓                │                                       ├→ Telegram,
     backgrounds (FLUX)        └─ video day → narration (Gemini)       │  one channel
     shared by both editions                  → voice (Gemini TTS)     │  per edition
     and both formats                         → timings (Whisper)     ─┘
                                              → cut (ffmpeg)
```

Each run writes `build/<date>__<topic-id>/`:

```
bg-01.png … bg-08.png     backgrounds, shared by both editions and both formats
script.uk.json            Ukrainian
script.en.json            English
uk/ and en/               one directory per edition, holding either
  caption.txt               the Telegram body, always
  01.png … 09.png           a carousel
  narration.json            or a video: beats, voice-over, word timings,
  vo-01.wav … vo-08.wav     one subtitle still per spoken word, and the cut
  words.json
  sub-000.png … subs.txt
  video.mp4
```

## Requirements

Node 22 (`nvm use`) and `ffmpeg` on `PATH`. Homebrew's `ffmpeg` is enough — the pipeline
deliberately uses no filter that needs libass or freetype, neither of which that build has.

## Secrets

| Variable | Required | Where to get it |
|---|---|---|
| `GEMINI_API_KEY` | yes | aistudio.google.com |
| `TG_BOT_TOKEN` | yes | @BotFather |
| `TG_CHAT_ID_UK` | yes | `getUpdates` after posting in the channel, looks like `-100…` |
| `TG_CHAT_ID_EN` | yes | the same, for the English channel; add the same bot as admin |
| `CF_ACCOUNT_ID` | yes | Cloudflare dashboard → Compute (Workers) → Account details |
| `CF_API_TOKEN` | yes | Cloudflare → API tokens → `Workers AI` template |

Locally they live in `.env`; in CI they are repository secrets.

Everything tied to one edition carries its language: `TG_CHAT_ID_UK` beside `TG_CHAT_ID_EN`,
`CTA_TEXTS_UK` beside `CTA_TEXTS_EN`, `script.uk.json` beside `script.en.json`,
`prompts/script-uk.txt` beside `prompts/script-en.txt`. Nothing is the unmarked default,
because an unmarked default is what makes a second edition look bolted on.

## Running locally

```bash
nvm use            # Node 22
npm install

npm run preview                       # layout on synthetic backgrounds, no API calls
npm run slide1 -- --title="Озеро Ніос" --bg=build/2026-12-02__franklin/bg-01.png
npm run tts-sample -- --text="…"      # hear a voice before committing to it
npm run video-test -- --lang=en       # rebuild a video from an existing build directory
npm run generate -- --dry-run         # full cycle without sending to Telegram
npm run generate -- --topic=franklin  # a specific topic
npm run generate -- --lang=en         # one edition only
npm run generate -- --format=video    # override what the date chose
npm run generate                      # live run
```

Everything a run produces is cached in its build directory: the scripts, the backgrounds, the
narration, the voice clips and the word timings. A rerun reuses all of it, so a failure
halfway through costs nothing to recover from, `--lang=en` re-sends an edition without
spending a neuron or a speech request, and the ffmpeg stages can be iterated on for free.
`--force` regenerates the lot.

## Topics

`topics.yaml` is the queue. The pipeline takes the first entry with `status: pending` and
flips it to `done` after a successful delivery.

`title_uk` and `title_en` are the headlines: each is printed on slide 1 of its edition and sent
as that channel's Telegram header, so both have to read as a label — short, naming the event,
place or person. `angle`, `era` and `style` are English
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

## Formats

A date maps to a format, not a counter: `formatFor` reads the day number since the epoch and
takes carousel on even days, video on odd ones. Nothing is stored. A day the pipeline missed
therefore leaves the rhythm untouched instead of inverting it for every day that follows, and
re-running a given date always produces the same kind of post. `--format` overrides it for a
manual run, and the workflow exposes the same override as a dispatch input.

Both formats consume one topic and share everything above the split: the same script, the
same eight backgrounds, the same caption. The English carousel text is adapted even on video
days, because the caption posted beside the video comes out of that pass and describes the
story rather than the slides.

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
quota. The copy rotates by date across `CTA_TEXTS_UK`, and each line stays literally true, since
an algorithmic feed genuinely does not guarantee a second impression.

## Videos

A video is the same eight backgrounds as the carousel, held for as long as their beat takes
to say, with a slow Ken Burns move over each and the narration burnt in as subtitles.

The spoken text is a separate pass over the finished script. A slide line is a headline to be
scanned; a beat is a sentence to be heard, and reading the former aloud sounds like reading.
Beats stay one per slide, which is what makes a beat's spoken length its image's screen time —
no alignment step, no drift between picture and voice.

**One speech request per video, not one per beat.** The free tier allows ten a day per model,
so a request per beat would spend eight of them on a single video and leave the English
edition impossible. Reading the beats continuously is also the better take: the narrator
carries momentum across the boundaries instead of restarting cold eight times.

That leaves the problem of cutting one take back into beats. Pause length cannot do it —
measured on a real narration, the gaps between beats ran 380-560 ms while gaps *inside* them
reached 880 ms, so the longest silence in the file was not a boundary at all. The take is
transcribed instead, by Whisper on the same Cloudflare account that draws the backgrounds,
and the boundaries are read off the word timings. About 40 neurons a minute of audio.

Those timings then pay for themselves twice: they also drive the subtitles, which highlight
each word as it is spoken rather than guessing at it.

**Subtitles are drawn by the same renderer as the slides**, not handed to ffmpeg as a subtitle
file. The `ass`, `subtitles` and `drawtext` filters all need libass or freetype, and a stock
ffmpeg build may have neither — Homebrew's has had neither since 9.1. Drawing them here also
puts the video in the same typeface and accent colour as the carousel for free.

**The subtitle track is a playlist, not a filter chain.** One state per spoken word is over a
hundred stills, and a hundred `overlay` filters would copy every frame of the video a hundred
times. Fed to ffmpeg through the concat demuxer they cost one input and one overlay however
many words the narration has.

**Red means the word being spoken.** The `*emphasis*` the script carries is rendered white in
subtitles: two meanings sharing one colour reads as the highlight stuttering backwards. The
carousel, which has no highlight to conflict with, keeps using red for emphasis.

**Cards break where the sentence breaks.** A greedy fill to a character cap cuts noun phrases
in half and leaves prepositions dangling at the end of a card. Breaks prefer punctuation, and
a card that would end on a word leaning into the next one — a preposition, a conjunction, an
auxiliary — pushes it forward instead.

## Editions

One topic produces two posts, one per TikTok account. The backgrounds are the expensive
part and they carry no language — the text is drawn on top of a finished frame — so they are
generated once and both editions are built over the same files. The English edition costs one
extra Gemini call and nothing from the image quota.

It is written as a second pass over the finished Ukrainian text rather than as an independent
one — the carousel from the Ukrainian script, the voice-over from the Ukrainian voice-over. That is what keeps the image prompts identical, and therefore the
backgrounds shareable; writing English from scratch would produce different prompts and
double the only metered resource in the pipeline. For videos it also guarantees both cuts
share a beat structure, and therefore the same images in the same order. The pass runs cooler
than the first one (0.7 against 0.9) because it re-expresses settled facts instead of
choosing an angle.

Failure in one edition does not fail the run: the Ukrainian images are already paid for, so
that edition ships and the English one is skipped for the day. The same holds for the build
itself, where the likely failure is the English voice-over running into the daily speech
quota. Running with `--lang=en`
alone removes that safety net, because then there is no other edition to fall back to.

`published` is written as soon as the **first** edition lands, not after the last. Telegram
publishing is not idempotent, and a topic left pending after a partial delivery would be
posted again by the next retry slot. The cost of that choice is the reverse case: if the
English send fails after the Ukrainian one succeeded, the day is marked done and the English
edition has to be re-sent by hand with `--topic=<id> --lang=en`, which is free because every
stage is cached.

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
| Cloudflare Workers AI | 10,000 neurons/day | 1,200–2,000 for images, plus ~90 for two transcripts | 00:00 UTC |
| Gemini text | per-minute and per-day request limits | 2–3 requests, 4–5 on a video day | rolling |
| Gemini TTS | **10 requests/day per model** | 2 on a video day, 0 otherwise | rolling 24h |

Adding the English edition did not move the image row. Both editions draw over the same eight
backgrounds, so the only extra cost is one Gemini call and, on a video day, one speech request
and one transcript.

The speech row is the tight one, and it is the reason a video is synthesised in a single
request. Ten a day sounds generous until a request per beat makes one video cost eight of
them. A quota 429 there is not retried: it asks for a retry in about eighteen hours, so there
is no backoff that recovers inside a run.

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
renderer draws them in red. Without it the text reads as a flat grey wall. Video subtitles
spend red on the word being spoken instead, so there the markers render white.

**Backgrounds already on disk are never regenerated.** Neurons are the only metered resource
in the pipeline, so the cache is what makes a rerun after a mid-pipeline failure, and a manual
re-send of one edition, cost nothing.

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

**Stills are pre-scaled before `zoompan`.** The filter steps its crop in whole output pixels,
and at 1:1 that quantisation shows up as a judder every few frames. Scaling to twice the
output first puts the step below a pixel.

**Hard cuts between beats, not crossfades.** The cut lands on a finished sentence, which reads
as deliberate in a documentary, and a chain of `xfade` is the most fragile part of a graph
this size.

**The narration audio is built as a file, not inside the filter graph.** The clips already
exist with known durations, and keeping the two passes apart means a filter-graph failure
cannot cost the speech requests that produced them.

**Word timings come from edit-distance alignment, not a greedy walk.** The transcript differs
from the script in small ways — «Терор» for «Террор» — and a greedy matcher answers a
one-character difference by swallowing the next word, after which it is permanently out of
step. Measured on one narration, that reached twenty seconds of drift by the end.

**The voice-over is sent with no style directive.** A speech model speaks everything in
`contents` and rejects `systemInstruction`, so a directive has nowhere to live that is not
read aloud — and it slows delivery besides: measured against the same paragraph, a short
"narrate calmly" clause cost ten seconds on eight words. Register comes from the prompt that
writes the beats.

**The last fraction of a second of every take is cut.** The model ends a clip with a short
burst of garbage that is *louder* than the speech, so trimming by a silence threshold keeps
the burst and cuts the words instead. It is found by level against the body of the clip, and
clips without one are left alone.

**`.npmrc` pins the public registry.** The global npm config on the author's machine points at
an internal corporate proxy, which baked unreachable URLs into `package-lock.json` and made CI
fail with `ETIMEDOUT` while everything worked locally.
