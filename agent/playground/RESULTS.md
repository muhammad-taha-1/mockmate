# Phase 2 results: batch vs streaming voice loop

Both scripts use the same models: Deepgram **Nova-3** (STT), **claude-haiku-5-5** with thinking off at low effort (LLM), and Deepgram **aura-2-neptune-en** (TTS).

"TOTAL" is the delay you feel: from when you stop talking to the first sound of the reply.

## Baseline: same recorded answer through both loops

Input: `make_sample.py` (a ~10 s spoken answer about a Next.js + PostgreSQL project), run with `--file … --no-play`. With `--no-play`, "first sound" means the first audio bytes arrived, so real playback adds a few tens of ms of device buffering.

**v1 batch** (each stage waits for the previous one to finish):

| Turn | STT | LLM | TTS | TOTAL |
|---|---:|---:|---:|---:|
| 1 | 2435 | 1066 | 7633 | **11134** |

**v2 streaming** (stages overlap):

| Run | EOU | LLM TTFT | 1st sentence | TTS TTFB | TOTAL |
|---|---:|---:|---:|---:|---:|
| 1 | 837 | 730 | 845 | 737 | **2419** |
| 2 | 924 | 663 | 761 | 1126 | **2812** |

**Streaming is about 4.3× faster to first sound: about 2.6 s instead of 11.1 s.**

## Why the gap is so big

- **v1 TTS (7.6 s) is mostly download time.** A three-sentence reply is about 12 s of 24 kHz 16-bit audio, roughly 570 KB. Batch mode makes you wait for every byte on a slow connection before anything plays. v2 plays the first chunk of sentence one about 0.7–1.1 s after asking for it, and downloads the rest while you're already listening.
- **v1 STT (2.4 s) is upload + processing after you've finished.** v2 has been streaming audio to Deepgram while you speak, so when you stop, the transcript is already there. What remains is *deciding you're done* (EOU, about 0.85 s): a 300 ms silence window, plus the time for Deepgram's final result to arrive.
- **v1 LLM (1.1 s) waits for the whole reply.** v2 only needs the first sentence (about 0.8 s), and Claude writes the rest while sentence one is being spoken.
- In v2 the stages *overlap*: TOTAL ≈ EOU + 1st sentence + TTS TTFB ≈ 0.85 + 0.8 + 0.9 ≈ 2.6 s. Every number on that line is a target for Phase 13.

## Problems spotted already

- **Tech jargon gets mangled.** "Next.js and PostgreSQL" came out as *"Next. Js and Postgrescal"* (v1) and *"Next dot js and Postgrescal"* (v2). Interim results even flip between versions mid-sentence. Fix: Deepgram keyterms in Phase 6.
- **The LLM isn't the bottleneck.** Haiku's time to first token was about 0.7 s. EOU and TTS together are the larger share.

## Try to break it (with a real mic)

Run `uv run python playground/v2_streaming.py` with headphones and try each of these. Each one maps to a later phase:

| Test | What to expect | Fixed in |
|---|---|---|
| Talk while it's speaking | It keeps talking, then answers you afterwards (no barge-in) | Phase 9 |
| Pause mid-sentence ("The main reason I chose Postgres was… [pause] …transactions") | Cut off after ~300 ms of silence, answers half a thought | Phase 6 (turn detector) |
| Say "mm-hm" while it talks | Treated as a full turn and answered | Phase 9 |
| Stay silent | Nothing happens, forever | Phase 9 |
| Laptop speakers, no headphones | It may hear itself and reply to its own voice | Phase 9 (echo cancellation via WebRTC) |

### Observations

_To fill in after the mic session._
