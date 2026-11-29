"""Phase 2, step 1: a push-to-talk voice loop where every stage waits for the last.

    mic ──(you press Enter)──▶ STT ──▶ LLM ──▶ TTS ──▶ speaker
                                 each arrow waits for the whole previous result

Run:   uv run python playground/v1_batch.py
Test:  uv run python playground/v1_batch.py --file some.wav --no-play

Press Enter to start talking, Enter again to stop. Type q + Enter to quit.
The latency you feel is the sum of every stage, which is why this feels slow.
"""

from __future__ import annotations

import argparse
import io
import time
import wave
from pathlib import Path

import anthropic
import httpx
import numpy as np
import sounddevice as sd
from _shared import (
    DEEPGRAM_HEADERS,
    LLM_MODEL,
    MIC_SAMPLE_RATE,
    STT_MODEL,
    STT_REST_URL,
    SYSTEM_PROMPT,
    TTS_PARAMS,
    TTS_SAMPLE_RATE,
    TTS_URL,
    LatencyLog,
)

http = httpx.Client(timeout=30)
claude = anthropic.Anthropic()


def record_until_enter() -> bytes | None:
    """Record 16 kHz mono 16-bit audio between two Enter presses. Returns WAV bytes."""
    if input("\n[Enter] to talk, q to quit: ").strip().lower() == "q":
        return None
    chunks: list[np.ndarray] = []
    # The callback runs on sounddevice's audio thread for every block of samples.
    with sd.InputStream(
        samplerate=MIC_SAMPLE_RATE,
        channels=1,
        dtype="int16",
        callback=lambda data, *_: chunks.append(data.copy()),
    ):
        input("Recording... [Enter] to stop ")
    return to_wav(np.concatenate(chunks).tobytes()) if chunks else b""


def to_wav(pcm: bytes) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)  # 16-bit
        w.setframerate(MIC_SAMPLE_RATE)
        w.writeframes(pcm)
    return buf.getvalue()


def transcribe(wav: bytes) -> str:
    """Pre-recorded STT: upload the whole file, wait for the whole transcript."""
    resp = http.post(
        STT_REST_URL,
        params={"model": STT_MODEL, "smart_format": "true", "filler_words": "true"},
        headers={**DEEPGRAM_HEADERS, "Content-Type": "audio/wav"},
        content=wav,
    )
    resp.raise_for_status()
    return resp.json()["results"]["channels"][0]["alternatives"][0]["transcript"]


def think(history: list[anthropic.types.MessageParam]) -> str:
    """Non-streaming LLM call: nothing comes back until the full reply is written."""
    msg = claude.messages.create(
        model=LLM_MODEL,
        max_tokens=300,
        system=SYSTEM_PROMPT,
        messages=history,
        # Thinking adds delay before the first word; a short spoken reply doesn't need it.
        thinking={"type": "disabled"},
        output_config={"effort": "low"},
    )
    return "".join(b.text for b in msg.content if b.type == "text").strip()


def synthesize(text: str) -> bytes:
    """Non-streaming TTS: download all of the audio before playing any of it."""
    resp = http.post(TTS_URL, params=TTS_PARAMS, headers=DEEPGRAM_HEADERS, json={"text": text})
    resp.raise_for_status()
    return resp.content


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--file", type=Path, help="use this 16 kHz WAV instead of the mic (1 turn)")
    parser.add_argument("--no-play", action="store_true", help="skip audio playback")
    args = parser.parse_args()

    log = LatencyLog("v1 batch", ["STT", "LLM", "TTS", "TOTAL"])
    history: list[anthropic.types.MessageParam] = []
    print(f"v1 batch  ·  STT {STT_MODEL}  ·  LLM {LLM_MODEL}  ·  TTS {TTS_PARAMS['model']}")

    try:
        while True:
            wav = args.file.read_bytes() if args.file else record_until_enter()
            if wav is None:
                break
            # The clock starts the moment you stop talking (pressed Enter).
            t0 = time.perf_counter()

            text = transcribe(wav)
            t_stt = time.perf_counter()
            if not text:
                print("(heard nothing)")
                continue
            print(f"you:    {text}")
            history.append({"role": "user", "content": text})

            reply = think(history)
            t_llm = time.perf_counter()
            print(f"claude: {reply}")
            history.append({"role": "assistant", "content": reply})

            audio = synthesize(reply)
            t_tts = time.perf_counter()

            log.add(
                {
                    "STT": (t_stt - t0) * 1000,
                    "LLM": (t_llm - t_stt) * 1000,
                    "TTS": (t_tts - t_llm) * 1000,
                    "TOTAL": (t_tts - t0) * 1000,  # stop talking -> first sound
                }
            )
            if not args.no_play:
                sd.play(np.frombuffer(audio, dtype=np.int16), TTS_SAMPLE_RATE)
                sd.wait()
            if args.file:
                break
    except KeyboardInterrupt:
        pass

    print("\n" + log.markdown())
    if saved := log.save("v1_batch"):
        print(f"\nsaved to {saved}")


if __name__ == "__main__":
    main()
