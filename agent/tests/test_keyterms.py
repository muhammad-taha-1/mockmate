"""Keyterm lists and the Claude extraction call, without a network."""

from __future__ import annotations

import json
from typing import Any

import anthropic
import httpx2
import pytest

from mockmate_agent.keyterms import (
    COMMON_KEYTERMS,
    EXTRACTION_MODEL,
    MAX_KEYTERMS,
    ROLE_KEYTERMS,
    base_keyterms,
    extract_keyterms,
    interview_keyterms,
    merge_keyterms,
)
from mockmate_agent.models import SessionConfig


def config(**overrides: Any) -> SessionConfig:
    base = {
        "id": "abc",
        "role": "BACKEND",
        "level": "MID",
        "type": "TECHNICAL",
        "duration_min": 15,
        "status": "CREATED",
        "room_name": "interview_abc",
    }
    return SessionConfig(**{**base, **overrides})


def test_merge_dedupes_case_insensitively_keeping_the_first_spelling() -> None:
    assert merge_keyterms(["Next.js", "  Redis "], ["next.js", "REDIS", "Kafka"]) == [
        "Next.js",
        "Redis",
        "Kafka",
    ]


def test_merge_drops_empty_and_sentence_length_terms() -> None:
    assert merge_keyterms(["", "   ", "this is not a key term at all", "Go"]) == ["Go"]


def test_merge_stops_at_the_limit() -> None:
    terms = [f"term{i}" for i in range(100)]
    assert merge_keyterms(terms) == terms[:MAX_KEYTERMS]
    assert merge_keyterms(terms, limit=3) == ["term0", "term1", "term2"]


def test_base_keyterms_put_the_name_first() -> None:
    terms = base_keyterms(config(candidate_name="Taha"))
    assert terms[0] == "Taha"
    assert terms[1 : 1 + len(ROLE_KEYTERMS["BACKEND"])] == ROLE_KEYTERMS["BACKEND"]
    assert "Kubernetes" in terms  # from the common list
    assert "Taha" not in base_keyterms(config())


def test_interview_keyterms_rank_the_candidates_own_terms_above_the_common_ones() -> None:
    terms = interview_keyterms(config(candidate_name="Taha"), ["TitanVoice", "Redis"])
    assert terms[:2] == ["Taha", "TitanVoice"]
    # "Redis" came from the resume, so it isn't repeated from COMMON_KEYTERMS
    assert terms.count("Redis") == 1
    assert len(terms) <= MAX_KEYTERMS


def test_a_full_extraction_is_never_cut_by_the_common_terms() -> None:
    # The cap trims from the end, so the name and all 30 extracted terms
    # always survive. Only common terms fall off.
    extracted = [f"Project{i}" for i in range(30)]
    for role in ROLE_KEYTERMS:
        terms = interview_keyterms(config(role=role, candidate_name="Taha"), extracted)
        assert terms[:31] == ["Taha", *extracted], role
        assert len(terms) == min(
            MAX_KEYTERMS, 31 + len(merge_keyterms(ROLE_KEYTERMS[role], COMMON_KEYTERMS))
        )


def fake_client(handler: Any) -> anthropic.AsyncAnthropic:
    """An AsyncAnthropic whose HTTP requests go to `handler` instead of the network."""
    return anthropic.AsyncAnthropic(
        api_key="test-key",
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
        max_retries=0,
    )


def message_response(text: str) -> dict[str, Any]:
    return {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": EXTRACTION_MODEL,
        "content": [{"type": "text", "text": text}],
        "stop_reason": "end_turn",
        "stop_sequence": None,
        "usage": {"input_tokens": 10, "output_tokens": 10},
    }


async def test_extract_sends_the_documents_and_parses_the_terms() -> None:
    sent: dict[str, Any] = {}

    def handler(request: httpx2.Request) -> httpx2.Response:
        sent.update(json.loads(request.content))
        return httpx2.Response(200, json=message_response('{"terms": ["TitanVoice", "LiveKit"]}'))

    resume = "Built TitanVoice, a voice agent on LiveKit."
    async with fake_client(handler) as client:
        terms = await extract_keyterms(
            config(resume_text=resume, job_description="Go, gRPC"), client
        )

    assert terms == ["TitanVoice", "LiveKit"]
    assert sent["model"] == EXTRACTION_MODEL
    assert sent["thinking"] == {"type": "disabled"}
    assert sent["output_config"]["effort"] == "low"
    assert sent["output_config"]["format"]["type"] == "json_schema"
    content = sent["messages"][0]["content"]
    assert "<resume>" in content and "TitanVoice" in content
    assert "<job_post>" in content and "gRPC" in content


async def test_extract_skips_the_call_when_there_is_nothing_to_read() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise AssertionError("no request expected")

    async with fake_client(handler) as client:
        assert await extract_keyterms(config(resume_text="  ", job_description=None), client) == []


async def test_extract_raises_api_errors_for_the_caller() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(
            500, json={"type": "error", "error": {"type": "api_error", "message": "boom"}}
        )

    async with fake_client(handler) as client:
        with pytest.raises(anthropic.InternalServerError):
            await extract_keyterms(config(resume_text="Built TitanVoice."), client)
