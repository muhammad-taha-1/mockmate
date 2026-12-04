"""Claude, set up for a voice conversation."""

from __future__ import annotations

from typing import Any

from livekit.agents import NOT_GIVEN, NotGivenOr
from livekit.plugins import anthropic

# The live interviewer runs on the fast Haiku tier: in a voice call, time to
# first token is silence the candidate sits through, so it matters more
# than raw intelligence on each turn. (The grader in Phase 11 uses Sonnet.)
INTERVIEWER_MODEL = "claude-haiku-5-5"


class InterviewerLLM(anthropic.LLM):
    """
    The LiveKit Anthropic plugin, with two request options it has no
    constructor argument for, added to every call:

    - thinking disabled: no reasoning pass before the first spoken word
    - effort "low": short, direct answers, which is what speech wants

    Same settings the Phase 2 playground measured (agent/playground/RESULTS.md).
    """

    def __init__(self, **kwargs: Any) -> None:
        kwargs.setdefault("model", INTERVIEWER_MODEL)
        # A spoken reply is a sentence or two; this only caps runaways
        kwargs.setdefault("max_tokens", 400)
        super().__init__(**kwargs)

    def chat(
        self, *, extra_kwargs: NotGivenOr[dict[str, Any]] = NOT_GIVEN, **kwargs: Any
    ) -> anthropic.LLMStream:
        extra: dict[str, Any] = {
            "thinking": {"type": "disabled"},
            "output_config": {"effort": "low"},
        }
        if extra_kwargs:  # NOT_GIVEN is falsy
            extra.update(extra_kwargs)
        return super().chat(extra_kwargs=extra, **kwargs)
