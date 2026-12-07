"""The interviewer's voice: Deepgram Aura, delivered as compressed Opus audio.

Why not the Deepgram plugin's own streaming TTS? It receives raw PCM audio
over a websocket: 24,000 16-bit samples a second, about 384 kbit/s. Measured
from this machine (2026-12-07), that audio arrived at only 0.3-0.8x real time.
Playback kept catching up with the download, and every time it did, the
voice stalled ("flush audio emitter due to slow audio generation", 176 times
in a 3-minute interview). General internet speed was fine (15-25 Mbit/s); it's
the route to Deepgram's servers that's slow.

The same sentence as Opus (a speech codec) is several times smaller and arrived at
2-3x real time, so the audio stays ahead of playback. Deepgram's websocket
only speaks raw formats, so this uses its plain HTTP endpoint, one request
per sentence, and LiveKit's StreamAdapter (see `interviewer_tts`) splits
Claude's streamed reply into sentences. Sentence 2 is synthesised while
sentence 1 plays, so the reply still starts after the first sentence only.
"""

from __future__ import annotations

import os

import aiohttp
from livekit.agents import (
    DEFAULT_API_CONNECT_OPTIONS,
    APIConnectionError,
    APIConnectOptions,
    APIStatusError,
    APITimeoutError,
    tts,
    utils,
)

SPEAK_URL = "https://api.deepgram.com/v1/speak"
# Opus decodes at 48 kHz. Deepgram fixes the rate for Opus, so it isn't sent.
OPUS_SAMPLE_RATE = 48_000
# The audio is compressed twice: Deepgram encodes it, the agent decodes it,
# and WebRTC re-encodes it for the browser. At 32 kbit/s that second pass
# made the voice audibly less clear than the raw audio. At 64 kbit/s it's
# close to the original, and still a sixth of the raw size, so it stays
# ahead of playback even when the route ran at its slowest (~115 kbit/s).
# Above ~96 kbit/s that margin gets too thin.
OPUS_BIT_RATE = 64_000


class OpusTTS(tts.TTS):
    """Deepgram Aura over HTTP, as Ogg/Opus. One request synthesises one piece of text."""

    def __init__(
        self, *, model: str, api_key: str | None = None, bit_rate: int = OPUS_BIT_RATE
    ) -> None:
        super().__init__(
            # Not streaming: give it text, get audio. Wrap it in a StreamAdapter
            # to feed it a streamed LLM reply sentence by sentence.
            capabilities=tts.TTSCapabilities(streaming=False),
            sample_rate=OPUS_SAMPLE_RATE,
            num_channels=1,
        )
        api_key = api_key or os.environ.get("DEEPGRAM_API_KEY")
        if not api_key:
            raise ValueError("Set DEEPGRAM_API_KEY in agent/.env")
        self._model = model
        self._api_key = api_key
        self._bit_rate = bit_rate

    @property
    def model(self) -> str:
        return self._model

    @property
    def provider(self) -> str:
        return "Deepgram"

    def synthesize(
        self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> OpusChunkedStream:
        return OpusChunkedStream(tts=self, input_text=text, conn_options=conn_options)


class OpusChunkedStream(tts.ChunkedStream):
    def __init__(self, *, tts: OpusTTS, input_text: str, conn_options: APIConnectOptions) -> None:
        super().__init__(tts=tts, input_text=input_text, conn_options=conn_options)
        self._opus_tts = tts

    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        params = {
            "model": self._opus_tts.model,
            "encoding": "opus",
            "container": "ogg",
            "bit_rate": str(self._opus_tts._bit_rate),
        }
        try:
            # LiveKit's shared session keeps the connection to Deepgram open
            # between sentences, so only the first one pays for the TLS handshake.
            async with utils.http_context.http_session().post(
                SPEAK_URL,
                params=params,
                headers={"Authorization": f"Token {self._opus_tts._api_key}"},
                json={"text": self._input_text},
                timeout=aiohttp.ClientTimeout(total=30, sock_connect=self._conn_options.timeout),
            ) as resp:
                resp.raise_for_status()
                # The emitter decodes Ogg/Opus back to PCM frames for the room
                output_emitter.initialize(
                    request_id=resp.headers.get("dg-request-id") or utils.shortuuid(),
                    sample_rate=OPUS_SAMPLE_RATE,
                    num_channels=1,
                    mime_type="audio/ogg",
                )
                async for data, _ in resp.content.iter_chunks():
                    output_emitter.push(data)
                output_emitter.flush()
        except TimeoutError:  # aiohttp timeouts are TimeoutError subclasses
            raise APITimeoutError() from None
        except aiohttp.ClientResponseError as e:
            raise APIStatusError(
                message=e.message, status_code=e.status, request_id=None, body=None
            ) from None
        except Exception as e:
            raise APIConnectionError() from e


def interviewer_tts(model: str) -> tts.TTS:
    """The voice for AgentSession: OpusTTS fed one sentence at a time."""
    return tts.StreamAdapter(tts=OpusTTS(model=model))
