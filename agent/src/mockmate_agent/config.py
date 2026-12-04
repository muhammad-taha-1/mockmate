"""Settings from agent/.env (or the real environment, which wins)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

# agent/.env, two folders up from src/mockmate_agent/
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


def load_env() -> None:
    """Load agent/.env into os.environ. LiveKit's CLI reads LIVEKIT_* from there too.

    override=False: a variable already set in the shell (or by a deploy
    platform) beats the file.
    """
    load_dotenv(ENV_FILE, override=False)


@dataclass(frozen=True)
class Settings:
    web_api_url: str
    internal_api_secret: str


def load_settings() -> Settings:
    """The agent's own settings, failing at startup rather than mid-interview."""
    missing = [name for name in ("WEB_API_URL", "INTERNAL_API_SECRET") if not os.environ.get(name)]
    if missing:
        raise RuntimeError(f"Set {', '.join(missing)} in agent/.env (see .env.example)")
    return Settings(
        web_api_url=os.environ["WEB_API_URL"].rstrip("/"),
        internal_api_secret=os.environ["INTERNAL_API_SECRET"],
    )
