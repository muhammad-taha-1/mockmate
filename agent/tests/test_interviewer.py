"""The parts of the interviewer that don't need a live room."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from mockmate_agent.interviewer import build_instructions, greeting_instructions, job_title
from mockmate_agent.llm import INTERVIEWER_MODEL, InterviewerLLM
from mockmate_agent.models import JobMetadata, SessionConfig


def config(**overrides: Any) -> SessionConfig:
    base = {
        "id": "abc",
        "role": "FULLSTACK",
        "level": "MID",
        "type": "BEHAVIORAL",
        "duration_min": 15,
        "status": "CREATED",
        "room_name": "interview_abc",
    }
    return SessionConfig(**{**base, **overrides})


def test_job_metadata_parses_the_dispatch_payload() -> None:
    assert JobMetadata.model_validate({"sessionId": "abc"}).session_id == "abc"
    with pytest.raises(ValidationError):
        JobMetadata.model_validate({})
    with pytest.raises(ValidationError):
        JobMetadata.model_validate({"sessionId": ""})


def test_instructions_describe_the_interview_and_speech_rules() -> None:
    text = build_instructions(config())
    assert "15-minute behavioral mock interview" in text
    assert "mid-level full-stack engineer" in text
    assert "Never use markdown" in text
    # The safety net for an answer that still got cut off mid-thought
    assert '"Go on."' in text


def test_greeting_uses_the_first_name_only_when_known() -> None:
    assert "Ada" in greeting_instructions(config(candidate_name="Ada"))
    assert "first name" not in greeting_instructions(config())


def test_job_title() -> None:
    assert job_title(config(level="SENIOR", role="BACKEND")) == "senior backend engineer"


def test_llm_disables_thinking_on_every_request(monkeypatch: pytest.MonkeyPatch) -> None:
    from livekit.plugins import anthropic

    captured: dict[str, Any] = {}

    def fake_chat(self: Any, **kwargs: Any) -> None:
        captured.update(kwargs)

    monkeypatch.setattr(anthropic.LLM, "chat", fake_chat)
    llm = InterviewerLLM(api_key="test-key")

    llm.chat(chat_ctx=None)
    assert llm.model == INTERVIEWER_MODEL
    assert captured["extra_kwargs"] == {
        "thinking": {"type": "disabled"},
        "output_config": {"effort": "low"},
    }

    # A caller's own extras are kept alongside
    llm.chat(chat_ctx=None, extra_kwargs={"metadata": {"user_id": "u"}})
    assert captured["extra_kwargs"]["metadata"] == {"user_id": "u"}
    assert captured["extra_kwargs"]["thinking"] == {"type": "disabled"}
