"""WebClient against a fake web app (httpx.MockTransport): no server needed."""

from __future__ import annotations

import json

import httpx
import pytest
from pydantic import ValidationError

from mockmate_agent.models import InterviewerNote
from mockmate_agent.web_client import INTERNAL_SECRET_HEADER, WebApiError, WebClient

SESSION = {
    "id": "abc",
    "role": "BACKEND",
    "level": "SENIOR",
    "type": "SYSTEM_DESIGN",
    "durationMin": 20,
    "jobDescription": None,
    "resumeText": "Built payment systems.",
    "questionPlan": None,
    "status": "CREATED",
    "roomName": "interview_abc",
    "candidateName": "Ada",
}


def client(handler) -> WebClient:
    # backoff=0 keeps the retry tests instant
    return WebClient("http://web.test", "s3cret", backoff=0, transport=httpx.MockTransport(handler))


async def test_get_session_sends_the_secret_and_parses_camel_case() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"session": SESSION})

    async with client(handler) as web:
        config = await web.get_session("abc")

    assert seen[0].url.path == "/api/internal/sessions/abc"
    assert seen[0].headers[INTERNAL_SECRET_HEADER] == "s3cret"
    assert config.duration_min == 20
    assert config.type == "SYSTEM_DESIGN"
    assert config.candidate_name == "Ada"


async def test_session_id_is_escaped_into_one_path_segment() -> None:
    paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.raw_path.decode())
        return httpx.Response(404, json={"error": "Session not found"})

    async with client(handler) as web:
        with pytest.raises(WebApiError):
            await web.get_session("../ping")

    assert paths == ["/api/internal/sessions/..%2Fping"]


async def test_retries_network_errors_then_succeeds() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls < 3:
            raise httpx.ConnectError("connection refused", request=request)
        return httpx.Response(200, json={"session": SESSION})

    async with client(handler) as web:
        await web.get_session("abc")
    assert calls == 3  # the first try + two retries


async def test_gives_up_after_two_retries() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        raise httpx.ReadTimeout("too slow", request=request)

    async with client(handler) as web:
        with pytest.raises(WebApiError, match="after 3 attempts"):
            await web.get_session("abc")
    assert calls == 3


@pytest.mark.parametrize("status", [401, 404, 500])
async def test_http_errors_are_not_retried(status: int) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(status, json={"error": "nope"})

    async with client(handler) as web:
        with pytest.raises(WebApiError) as raised:
            await web.get_session("abc")
    assert raised.value.status_code == status
    assert calls == 1


async def test_save_note_posts_camel_case_json_and_retries_network_errors() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if len(seen) == 1:
            raise httpx.ConnectError("connection refused", request=request)
        return httpx.Response(201, json={"saved": True})

    note = InterviewerNote(
        id="note_0123abcd", question_index=2, note="Vague on retries", signal="WEAK"
    )
    async with client(handler) as web:
        await web.save_note("abc", note)

    assert len(seen) == 2  # the retry sends the same note id, so it can't be saved twice
    assert seen[1].method == "POST"
    assert seen[1].url.path == "/api/internal/sessions/abc/notes"
    assert json.loads(seen[1].content) == {
        "id": "note_0123abcd",
        "questionIndex": 2,
        "note": "Vague on retries",
        "signal": "WEAK",
        "hintGiven": False,
    }


async def test_unexpected_data_fails_loudly() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"session": {**SESSION, "role": "DATA_SCIENCE"}})

    async with client(handler) as web:
        with pytest.raises(ValidationError, match="role"):
            await web.get_session("abc")
