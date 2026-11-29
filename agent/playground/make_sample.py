"""Make a test utterance WAV with Deepgram TTS, so the loops can run without a mic.

uv run python playground/make_sample.py
uv run python playground/v1_batch.py --file playground/results/sample.wav --no-play
uv run python playground/v2_streaming.py --file playground/results/sample.wav --no-play
"""

import httpx
from _shared import DEEPGRAM_HEADERS, MIC_SAMPLE_RATE, PLAYGROUND, TTS_URL

TEXT = (
    "Hi, I'm a full stack developer. Most recently I built a document chat app "
    "with Next.js and PostgreSQL, and I really enjoyed working on the retrieval part."
)

out = PLAYGROUND / "results" / "sample.wav"
out.parent.mkdir(exist_ok=True)
resp = httpx.post(
    TTS_URL,
    # A different voice from the interviewer, at the mic's 16 kHz, wrapped in a WAV header.
    params={
        "model": "aura-2-apollo-en",
        "encoding": "linear16",
        "sample_rate": str(MIC_SAMPLE_RATE),
        "container": "wav",
    },
    headers=DEEPGRAM_HEADERS,
    json={"text": TEXT},
    timeout=30,
)
resp.raise_for_status()
out.write_bytes(resp.content)
print(f"wrote {out} ({len(resp.content) / 1024:.0f} KB)")
