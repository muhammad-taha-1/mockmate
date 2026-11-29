"""Bits shared by the Phase 2 playground scripts: config, prompt, latency tables.

The interesting code lives in v1_batch.py and v2_streaming.py; this file only
keeps them from repeating boilerplate.
"""

from __future__ import annotations

import os
import statistics
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv

PLAYGROUND = Path(__file__).resolve().parent
load_dotenv(PLAYGROUND.parent / ".env")

DEEPGRAM_API_KEY = os.environ.get("DEEPGRAM_API_KEY", "")
if not DEEPGRAM_API_KEY or not os.environ.get("ANTHROPIC_API_KEY"):
    raise SystemExit("Set DEEPGRAM_API_KEY and ANTHROPIC_API_KEY in agent/.env first.")

# The live interviewer runs on the fast Haiku tier: time-to-first-token matters
# more than raw intelligence on every spoken turn.
LLM_MODEL = "claude-haiku-5-5"
STT_MODEL = "nova-3"
TTS_VOICE = os.environ.get("TTS_VOICE", "aura-2-neptune-en")  # "professional, patient, polite"

MIC_SAMPLE_RATE = 16_000  # what we record and send to STT
TTS_SAMPLE_RATE = 24_000  # what Deepgram's linear16 TTS returns by default

DEEPGRAM_HEADERS = {"Authorization": f"Token {DEEPGRAM_API_KEY}"}
STT_REST_URL = "https://api.deepgram.com/v1/listen"
STT_WS_URL = "wss://api.deepgram.com/v1/listen"
TTS_URL = "https://api.deepgram.com/v1/speak"
# Raw 16-bit PCM with no WAV header, so the bytes can go straight to the speaker.
TTS_PARAMS = {
    "model": TTS_VOICE,
    "encoding": "linear16",
    "sample_rate": str(TTS_SAMPLE_RATE),
    "container": "none",
}

# Everything the LLM writes is spoken aloud, so the prompt bans anything that
# only makes sense on a screen. (Phase 7 goes much deeper on this.)
SYSTEM_PROMPT = """You are a friendly technical interviewer having a short warm-up chat.
Your words are converted to speech, so:
- Reply in one or two short spoken sentences.
- Never use markdown, lists, emojis, code or URLs.
- Ask at most one question at a time."""


@dataclass
class LatencyLog:
    """Collects per-turn stage timings (ms) and renders them as a markdown table."""

    title: str
    columns: list[str]
    rows: list[dict[str, float]] = field(default_factory=list)

    def add(self, row: dict[str, float]) -> None:
        self.rows.append(row)
        print("\n" + "  ".join(f"{c}: {row[c]:>6.0f}ms" for c in self.columns if c in row))

    def markdown(self) -> str:
        head = "| Turn | " + " | ".join(self.columns) + " |"
        sep = "|---|" + "---:|" * len(self.columns)
        lines = [head, sep]
        for i, row in enumerate(self.rows, 1):
            lines.append(f"| {i} | " + " | ".join(_ms(row.get(c)) for c in self.columns) + " |")
        if len(self.rows) > 1:
            means = [statistics.mean(r[c] for r in self.rows if c in r) for c in self.columns]
            lines.append("| **mean** | " + " | ".join(f"**{m:.0f}**" for m in means) + " |")
        return "\n".join(lines)

    def save(self, name: str) -> Path | None:
        if not self.rows:
            return None
        out = PLAYGROUND / "results" / f"{name}.md"
        out.parent.mkdir(exist_ok=True)
        stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
        out.write_text(f"## {self.title} ({stamp})\n\n{self.markdown()}\n", encoding="utf-8")
        return out


def _ms(value: float | None) -> str:
    return "-" if value is None else f"{value:.0f}"
