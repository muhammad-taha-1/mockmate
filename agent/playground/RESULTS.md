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

## Real mic session (headphones, short conversational turns)

**v1 batch**, push-to-talk (the clock starts when you press Enter to stop):

| Turn | STT | LLM | TTS | TOTAL |
|---|---:|---:|---:|---:|
| 1 | 1706 | 989 | 4679 | 7373 |
| 2 | 1746 | 847 | 3202 | 5795 |
| **mean** | **1726** | **918** | **3941** | **6584** |

**v2 streaming** (the clock starts at your last spoken word, using Deepgram's word timings):

| Turn | EOU | LLM TTFT | 1st sentence | TTS TTFB | TOTAL |
|---|---:|---:|---:|---:|---:|
| 1 | 793 | 708 | 860 | 729 | 2406 |
| 2 | 833 | 586 | 687 | 746 | 2276 |
| **mean** | **813** | **647** | **774** | **737** | **2341** |

**About 2.8× faster with real speech (6.6 s → 2.3 s).** The gap is smaller than in the baseline because the live replies were shorter, so v1 had less audio to download.

The v2 stages add up: EOU 813 + 1st sentence 774 + TTS TTFB 737 = **2324 ms**, against **2341 ms** measured. The extra ~17 ms is the sound card's output buffer, so the timing model holds and nothing is hiding. The latency budget is roughly one third each: *deciding you're done*, *writing the first sentence*, *voicing it*. Humans expect about 0.5–0.8 s, so there's still about 1.5 s to find in Phases 6 and 13.

Note: v1 doesn't count the time spent pressing Enter. If it did, v1's real gap would be even larger.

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

### Observations (mic session, headphones)

- **Talking over it: it talked over me.** The reply kept playing to the end. Nothing in v2 links "the user started speaking" to "stop the audio": the mic keeps streaming to STT, but the player has no idea anyone is talking. **Barge-in** needs three things: notice speech starting (VAD), flush the playback buffer and cancel the LLM/TTS still in flight, and trim the chat history to what was actually heard. LiveKit Agents does all three (Phase 9).
- **Pausing mid-thought: it cut me off.** About 300 ms of silence was enough for Deepgram's `speech_final`, so it answered half a sentence. That's the limit of pure VAD endpointing: it measures *silence*, not *meaning*. Raising `endpointing` would only trade this for a slower reply on every turn. The fix is a **turn detector** that reads the transcript ("…was" means not done) and waits longer when the thought is unfinished (Phase 6).
- Not tested: backchannels ("mm-hm"), long silence, laptop speakers. The table above records the expected behaviour; Phase 9 covers all three.

## Phase 6: the same tests on the LiveKit pipeline

Run on 2026-12-07 through the real app (headless browser, fake mic playing a Deepgram-voiced answer with a 2 s pause in the middle: "So the main reason I picked Postgres for TitanVoice was … [2 s] … that we needed real transactions across the billing tables, and Redis alone couldn't give us that."). Settings live in `src/mockmate_agent/turns.py` and `keyterms.py`.

| | Phase 2 (v2) | Phase 6 |
|---|---|---|
| Pause mid-sentence | Cut off after ~300 ms, answered half a thought | **One turn.** The detector rated the pause 0.02–0.05 ("unlikely done", threshold 0.25), so it waited up to 3.5 s; the answer resumed after 2 s |
| End of a finished answer | ~0.85 s EOU | Rated 0.70–0.87 ("done"); replied after a 0.92–0.95 s wait (0.8 s floor at the time, raised a little by dynamic endpointing after the 2 s pause; the floor is now 1.0 s) |
| Names and jargon | "Postgrescal", "Next dot js" | "TitanVoice" (a made-up project name from the resume) and "Postgres" transcribed right in 3 of 3 runs, thanks to 34 keyterms (19 from the resume and job post) |
| What you see | Terminal text | Live captions, your words greyed until final, toggle for realistic mode |

Correction to the Phase 2 note above: LiveKit 1.9's turn detector reads the *audio* (pitch and rhythm), not the transcript. The idea is the same: "…was" with a rising, unfinished tone means not done.

Once in 4 scripted runs, Deepgram dropped the first three words of the answer ("So the main"). The test audio's silence is perfect digital zeros, which a real mic never produces; it hasn't happened with a real mic.

### First real-mic interview on Phase 6 (2026-12-07, 3 min)

- **Thinking pause held:** "About the queue." [pause] "It was Q." The detector rated the pause 0.06, waited, and kept it as one turn.
- **Late transcripts:** twice the detector correctly judged an answer finished (0.65 and 0.26), but Deepgram's final words ("basically, it was a research agent." / "queue.") arrived 0.04-0.24 s after the turn closed. LiveKit added them before the reply was spoken, so the interviewer heard everything (its replies mention both). Raising `min_delay` to about 1.1 s would remove the split at a cost of 0.3 s on every reply; not worth it while it's invisible in the conversation. Phase 10 should merge consecutive user messages when it saves the transcript.
- **Choppy voice:** the interviewer's audio stalled about every half second. Cause: Deepgram's raw PCM voice (384 kbit/s) arrived at only 0.3-0.8x real time over this machine's route to Deepgram, while general internet speed was 15-25 Mbit/s and upload to Deepgram was fine. Fix: `src/mockmate_agent/speech.py` asks for Ogg/Opus (32 kbit/s), which arrives at 2-3x real time. Stalls now only happen at a reply's first sentence and between sentences, never mid-sentence; reply start time is unchanged (~2.1 s from "thinking" to the first word).
- **Jargon:** "BullMQ" came out as "BoolMQ" (it wasn't in the resume, so no keyterm; now in the common backend/full-stack list). "Next.js" came out as "Next. Js" even with the keyterm: Deepgram's formatting splits it. The interviewer's prompt tells it to read such misspellings in context.
- Still for Phase 9: "resumed false interrupted speech" 3 times (the voice paused for about 2 s on background noise).

### Second real-mic interview (2026-12-07, 8 min, Opus voice)

- **Thinking pauses held 6 times**, including a 51-second answer with three pauses (detector scores 0.01, 0.04, 0.14, all "not done").
- **Jargon:** "BullMQ" transcribed right once it was a keyterm.
- **Voice:** stall warnings now come once at the start of a reply and then about one per sentence boundary (4 in a 7-sentence reply), instead of 1-3 every second mid-word.
- **Late final transcripts split 4 of ~10 turns**: the last few words arrived 0.2-0.7 s after the turn closed. As before, the interviewer's reply still covered them. A `min_delay` of 1.0 s would have caught half of these and 1.2 s nearly all, at that cost on every reply.
- **Replies are too long**: one ran 43 s (7 sentences). The placeholder prompt allows it; Phase 7's spoken-style prompt has to keep turns short.
- One "event loop blocked for 137 ms" warning (inside Python's garbage collector); watch for repeats.
- Still for Phase 9: 3 more false-interruption pauses.

### Voice quality and the final settings

At 32 kbit/s the Opus voice was audibly less clear than the raw audio. It is compressed twice: once by Deepgram, then again by WebRTC for the browser. At 64 kbit/s it sounded clear again with no lag (user check, 2026-12-07). The reply wait floor (`min_delay`) is now 1.0 s.

## Phase 7: question plan and spoken-style interviewer

### The question plan (Sonnet 5.5, structured output, effort medium)

- Written in **10-13.5 s** (6 runs). The room page asks for it the moment it opens, so it runs during the mic check; in the end-to-end run the Start button unlocked about 10 s after the page loaded.
- Tailoring works: with a resume and job post, a 15-minute mid-level backend plan had one question about a resume project by name (the cron-to-BullMQ move), two on the job post's skills (p99 latency, Kafka duplicates), one behavioral, plus intro and closing. A 10-minute junior frontend plan had two beginner questions (React state, CSS centering).
- About one main question in three still asks two things in one sentence ("What happened, and what did you do?"), even with a bad example in the prompt. Left as is: real interviewers talk like that, and the follow-ups cover the second part.

### The interviewer (`playground/simulate_interview.py`)

A simulated candidate (a second Haiku with a persona) against the real agent in LiveKit's text mode. The fixes it drove, in order:

1. **A third follow-up after the cap.** The rules "probe shallow answers" and "you've used your follow-ups" pulled against each other, and Haiku chose the first. The shallow-answer rule now applies only while follow-ups are left.
2. **Leaking the rule:** "You mentioned the follow-ups for this question are used up". The cap instruction now gives the action ("say 'Okay, thanks.' and call next_question") without the reason.
3. **Two questions in one turn**: a follow-up, then next_question in the same reply, so the next question came straight after. Rule added: only a brief acknowledgement before the tool.
4. **Wrapping up on its own at "question 4 of 4"**, without the tool. The state never reached CLOSING, so it answered "how will I get feedback?" with an invented hiring team and recruiter. The last question now says the tool takes it to the closing, and the persona says the only outcome is the feedback report.
5. "We're nearly out of time" with no clock: it may not mention time until Phase 8 gives it one.

After the fixes: **6 of 6 runs passed every check** (3 solid candidates, 3 that give vague answers on purpose). Interviewer turns average 14-16 words, the longest 34; the second real interview had a 43-second reply.

Known gap: a "can you repeat that?" counts as a follow-up, because the repeat ends in a question mark. At worst that question gets one follow-up fewer.

### End to end (headless Edge, fake mic, real LiveKit + Deepgram)

The plan was written once even though React's dev mode sent two `/plan` requests (both waited on the same promise), the token route found it already there, and the agent loaded 6 questions. "Yeah, I'm ready" led to next_question, then the intro question as planned; the answer got a follow-up the state counted. No errors in either log.
