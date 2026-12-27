"""A small client for the web app's internal API (/api/internal/*).

The agent never touches the database. It asks the web app, which owns the
data and its rules, and proves who it is with a shared secret header.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from urllib.parse import quote

import httpx

from .config import Settings
from .models import InterviewerNote, SessionConfig, SessionResponse

logger = logging.getLogger("mockmate.web_client")

INTERNAL_SECRET_HEADER = "x-internal-secret"


def _session_path(session_id: str) -> str:
    # quote(): the id becomes exactly one path segment, whatever it contains
    return f"/api/internal/sessions/{quote(session_id, safe='')}"


class WebApiError(Exception):
    """The web app couldn't be reached, or answered with an error."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class WebClient:
    """
    Use as an async context manager so the connection pool is closed:

        async with WebClient.from_settings(settings) as web:
            config = await web.get_session(session_id)
    """

    def __init__(
        self,
        base_url: str,
        secret: str,
        *,
        timeout: float = 5.0,
        retries: int = 2,
        backoff: float = 0.25,
        transport: httpx.AsyncBaseTransport | None = None,  # tests pass a MockTransport
    ) -> None:
        self._retries = retries
        self._backoff = backoff
        self._client = httpx.AsyncClient(
            base_url=base_url,
            headers={INTERNAL_SECRET_HEADER: secret},
            # 5 s for each of connect / read / write / pool. A hung web app
            # costs the candidate at most a few seconds of silence, not forever.
            timeout=timeout,
            transport=transport,
        )

    @classmethod
    def from_settings(cls, settings: Settings) -> WebClient:
        return cls(settings.web_api_url, settings.internal_api_secret)

    async def __aenter__(self) -> WebClient:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        await self._client.aclose()

    async def get_session(self, session_id: str) -> SessionConfig:
        """The interview's settings. Raises WebApiError, or ValidationError on bad data."""
        data = await self._request("GET", _session_path(session_id))
        return SessionResponse.model_validate(data).session

    async def save_note(self, session_id: str, note: InterviewerNote) -> None:
        """Store a private interviewer note. Safe to retry: the note carries its own id."""
        body = note.model_dump(mode="json", by_alias=True)
        await self._request("POST", f"{_session_path(session_id)}/notes", json=body)

    async def _request(self, method: str, path: str, json: Any = None) -> Any:
        """
        A request with retries on *network* errors only: connection refused,
        a timeout, a dropped connection. Those are often gone a moment later
        (the dev server was restarting, Turbopack was compiling the route).
        Every POST the agent sends is idempotent, so a retry is always safe.

        An HTTP error status is an answer, not a glitch: 401 means the secrets
        don't match and 404 means the id is wrong. Retrying won't change
        either, so those raise immediately.
        """
        for attempt in range(self._retries + 1):
            try:
                response = await self._client.request(method, path, json=json)
            except httpx.TransportError as error:  # includes every timeout
                if attempt == self._retries:
                    raise WebApiError(
                        f"{method} {path} failed after {attempt + 1} attempts: {error!r}"
                    ) from error
                delay = self._backoff * 2**attempt  # 0.25 s, 0.5 s, ...
                logger.warning("%s %s failed (%r), retrying in %.2fs", method, path, error, delay)
                await asyncio.sleep(delay)
                continue

            if response.is_error:
                raise WebApiError(
                    f"{method} {path} returned {response.status_code}: {response.text[:200]}",
                    status_code=response.status_code,
                )
            return response.json()

        raise AssertionError("unreachable")  # the loop always returns or raises
