"""Phase 2, step 2: the same loop, but every stage streams and they overlap.

    mic ══▶ STT (WebSocket) ──"you finished"──▶ LLM ══tokens══▶ split sentences
                                                      sentence 1 ──▶ TTS ══bytes══▶ speaker
                                                      sentence 2 ──▶ TTS ══bytes══▶ (queued)

    ══ streams continuously     ── one event / one request

Audio starts playing while Claude is still writing sentence two. That overlap,
not faster models, is the core trick of voice AI.

Run:   uv run python playground/v2_streaming.py           (Ctrl+C to quit)
Test:  uv run python playground/v2_streaming.py --file playground/results/sample.wav --no-play

No interruption support on purpose: if you talk while it's speaking, it keeps
going and answers you afterwards. Phase 9 fixes that with real tooling.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import threading
import time
import wave
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlencode

import aiohttp
import anthropic
import sounddevice as sd
from _shared import (
    DEEPGRAM_HEADERS,
    LLM_MODEL,
    MIC_SAMPLE_RATE,
    STT_MODEL,
    STT_WS_URL,
    SYSTEM_PROMPT,
    TTS_PARAMS,
    TTS_SAMPLE_RATE,
    TTS_URL,
    LatencyLog,
)

CHUNK_MS = 50  # send mic audio every 50 ms
STT_PARAMS = {
    "model": STT_MODEL,
    "encoding": "linear16",
    "sample_rate": str(MIC_SAMPLE_RATE),
    "channels": "1",
    "smart_format": "true",
    "filler_words": "true",
    "interim_results": "true",  # partial guesses while you're still talking
    # Endpointing: how long a silence (ms) before Deepgram marks speech_final.
    # This is plain VAD: a thinking pause looks exactly like being done.
    "endpointing": "300",
    "utterance_end_ms": "1000",  # backup end-of-turn signal based on word timings
    "vad_events": "true",
}
# A sentence ends at . ! or ? (plus closing quotes/brackets) followed by whitespace.
# Requiring the whitespace keeps "Next.js" and "3.5" in one piece.
SENTENCE_END = re.compile(r"[.!?][\"')\]]*\s+")

claude = anthropic.AsyncAnthropic()


@dataclass
class Turn:
    text: str
    speech_ended: float  # wall clock (perf_counter) when you stopped talking
    detected: float  # when the STT told us the turn was over


class Player:
    """Speaker output. TTS bytes are appended to a buffer the audio thread drains."""

    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.buf = bytearray()
        self.lock = threading.Lock()
        self.waiting_since: float | None = None
        self.first_played: float | None = None
        if enabled:
            self.stream = sd.RawOutputStream(
                samplerate=TTS_SAMPLE_RATE, channels=1, dtype="int16", callback=self._callback
            )
            self.stream.start()

    def expect_reply(self) -> None:
        """Start timing: the next audible sample is the end of this turn's latency."""
        self.first_played = None
        self.waiting_since = time.perf_counter()

    def feed(self, pcm: bytes) -> None:
        if not self.enabled:  # nothing to hear; count "audio ready" as played
            if self.waiting_since is not None and self.first_played is None:
                self.first_played = time.perf_counter()
            return
        with self.lock:
            self.buf.extend(pcm)

    def _callback(self, outdata, frames, _time, _status) -> None:  # audio thread
        need = frames * 2  # 2 bytes per 16-bit sample
        with self.lock:
            n = min(len(self.buf), need)
            n -= n % 2  # never split a sample
            chunk = bytes(self.buf[:n])
            del self.buf[:n]
        if n and self.waiting_since is not None and self.first_played is None:
            self.first_played = time.perf_counter()
        outdata[:n] = chunk
        outdata[n:] = b"\x00" * (need - n)  # silence when there's nothing to say


class VoiceLoop:
    def __init__(self, http: aiohttp.ClientSession, player: Player, log: LatencyLog) -> None:
        self.http = http
        self.player = player
        self.log = log
        self.turns: asyncio.Queue[Turn] = asyncio.Queue()
        self.history: list[anthropic.types.MessageParam] = []
        # Deepgram reports word times in seconds since the stream started.
        # Adding them to this wall-clock start tells us when you *actually* stopped.
        self.audio_started = 0.0
        self.replied = asyncio.Event()  # set after each reply (used by --file mode)

    # ── 1. mic → Deepgram ────────────────────────────────────────────────────
    async def send_mic(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        loop = asyncio.get_running_loop()
        q: asyncio.Queue[bytes] = asyncio.Queue()
        # The callback runs on the audio thread; hop the bytes onto the event loop.
        with sd.RawInputStream(
            samplerate=MIC_SAMPLE_RATE,
            channels=1,
            dtype="int16",
            blocksize=MIC_SAMPLE_RATE * CHUNK_MS // 1000,
            callback=lambda data, *_: loop.call_soon_threadsafe(q.put_nowait, bytes(data)),
        ):
            self.audio_started = time.perf_counter()
            print("Listening. Say something (Ctrl+C to quit).")
            while True:
                await ws.send_bytes(await q.get())

    async def send_file(self, ws: aiohttp.ClientWebSocketResponse, path: Path) -> None:
        """Stream a WAV in real time, then silence, as if someone said it into the mic."""
        with wave.open(str(path), "rb") as w:
            pcm = w.readframes(w.getnframes())
        step = MIC_SAMPLE_RATE * CHUNK_MS // 1000 * 2
        pcm += b"\x00" * (MIC_SAMPLE_RATE * 2 * 3)  # 3 s of silence so the turn ends
        self.audio_started = time.perf_counter()
        for i in range(0, len(pcm), step):
            await ws.send_bytes(pcm[i : i + step])
            # Pace to real time against an absolute schedule so sleeps don't drift.
            target = self.audio_started + (i + step) / (MIC_SAMPLE_RATE * 2)
            await asyncio.sleep(max(0.0, target - time.perf_counter()))

    # ── 2. Deepgram → "you finished a turn" ──────────────────────────────────
    async def receive_transcripts(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        finals: list[str] = []
        last_word_end = 0.0

        def end_turn() -> None:
            text = " ".join(finals)
            finals.clear()
            print(f"\r\033[Kyou:    {text}")
            self.turns.put_nowait(
                Turn(text, self.audio_started + last_word_end, time.perf_counter())
            )

        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.TEXT:
                continue
            data = json.loads(msg.data)
            if data.get("type") == "Results":
                alt = data["channel"]["alternatives"][0]
                if data["is_final"]:
                    # Final for this chunk of audio; the utterance may continue.
                    if alt["transcript"]:
                        finals.append(alt["transcript"])
                        last_word_end = alt["words"][-1]["end"]
                    if data.get("speech_final") and finals:
                        end_turn()
                elif alt["transcript"]:
                    # Interim guess: show it greyed out, it may still change.
                    partial = " ".join([*finals, alt["transcript"]])
                    print(f"\r\033[K\033[90m...     {partial}\033[0m", end="", flush=True)
            elif data.get("type") == "UtteranceEnd" and finals:
                end_turn()  # backup signal if speech_final never came (background noise)

    # ── 3. turn → Claude (streamed) → sentences → TTS (streamed) → speaker ──
    async def respond(self) -> None:
        while True:
            turn = await self.turns.get()
            self.history.append({"role": "user", "content": turn.text})
            self.player.expect_reply()
            sentences: asyncio.Queue[str | None] = asyncio.Queue()
            timings: dict[str, float] = {}
            speaker = asyncio.create_task(self.speak(sentences, timings))

            t_llm = time.perf_counter()
            reply, pending = "", ""
            async with claude.messages.stream(
                model=LLM_MODEL,
                max_tokens=300,
                system=SYSTEM_PROMPT,
                messages=self.history,
                thinking={"type": "disabled"},
                output_config={"effort": "low"},
            ) as stream:
                async for token in stream.text_stream:
                    timings.setdefault("llm_first_token", time.perf_counter())
                    reply += token
                    pending += token
                    # Hand each finished sentence to TTS right away, mid-stream.
                    while m := SENTENCE_END.search(pending):
                        await sentences.put(pending[: m.end()].strip())
                        timings.setdefault("first_sentence", time.perf_counter())
                        pending = pending[m.end() :]
            if pending.strip():
                await sentences.put(pending.strip())
                timings.setdefault("first_sentence", time.perf_counter())
            await sentences.put(None)
            await speaker

            print(f"claude: {reply.strip()}")
            self.history.append({"role": "assistant", "content": reply.strip()})
            played = self.player.first_played or time.perf_counter()
            self.log.add(
                {
                    "EOU": (turn.detected - turn.speech_ended) * 1000,
                    "LLM TTFT": (timings["llm_first_token"] - t_llm) * 1000,
                    "1st sentence": (timings["first_sentence"] - t_llm) * 1000,
                    "TTS TTFB": timings["tts_first_byte"] * 1000,
                    "TOTAL": (played - turn.speech_ended) * 1000,
                }
            )
            self.replied.set()

    async def speak(self, sentences: asyncio.Queue[str | None], timings: dict[str, float]) -> None:
        """One TTS request per sentence, in order, streaming bytes to the speaker."""
        while (sentence := await sentences.get()) is not None:
            t_req = time.perf_counter()
            async with self.http.post(
                TTS_URL, params=TTS_PARAMS, headers=DEEPGRAM_HEADERS, json={"text": sentence}
            ) as resp:
                resp.raise_for_status()
                async for chunk in resp.content.iter_any():
                    timings.setdefault("tts_first_byte", time.perf_counter() - t_req)
                    self.player.feed(chunk)


async def run(args: argparse.Namespace, log: LatencyLog) -> None:
    player = Player(enabled=not args.no_play)
    async with aiohttp.ClientSession() as http:
        url = f"{STT_WS_URL}?{urlencode(STT_PARAMS)}"
        async with http.ws_connect(url, headers=DEEPGRAM_HEADERS) as ws:
            loop = VoiceLoop(http, player, log)
            listener = asyncio.create_task(loop.receive_transcripts(ws))
            responder = asyncio.create_task(loop.respond())
            try:
                if args.file:
                    await loop.send_file(ws, args.file)
                    await asyncio.wait_for(loop.replied.wait(), timeout=60)
                else:
                    await loop.send_mic(ws)
            finally:
                responder.cancel()
                listener.cancel()
                if not ws.closed:
                    await ws.send_str(json.dumps({"type": "CloseStream"}))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--file", type=Path, help="stream this 16 kHz WAV instead of the mic")
    parser.add_argument("--no-play", action="store_true", help="skip audio playback")
    args = parser.parse_args()

    print(f"v2 streaming  ·  STT {STT_MODEL}  ·  LLM {LLM_MODEL}  ·  TTS {TTS_PARAMS['model']}")
    log = LatencyLog("v2 streaming", ["EOU", "LLM TTFT", "1st sentence", "TTS TTFB", "TOTAL"])
    try:
        asyncio.run(run(args, log))
    except KeyboardInterrupt:
        pass
    print("\n" + log.markdown())
    if saved := log.save("v2_streaming"):
        print(f"\nsaved to {saved}")


if __name__ == "__main__":
    main()
