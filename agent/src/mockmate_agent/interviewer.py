"""The interviewer: who it is and what it says first.

Phase 5 only proves the pipe works end to end, so it greets the candidate and
waits. Phase 7 replaces these instructions with the real interviewer prompt
and the question plan.
"""

from __future__ import annotations

from livekit.agents import Agent

from .models import SessionConfig

_ROLE = {"FRONTEND": "frontend", "BACKEND": "backend", "FULLSTACK": "full-stack"}
_LEVEL = {"JUNIOR": "junior", "MID": "mid-level", "SENIOR": "senior"}
_TYPE = {
    "TECHNICAL": "technical",
    "BEHAVIORAL": "behavioral",
    "SYSTEM_DESIGN": "system design",
    "MIXED": "mixed technical and behavioral",
}


def job_title(config: SessionConfig) -> str:
    """'senior backend engineer'"""
    return f"{_LEVEL[config.level]} {_ROLE[config.role]} engineer"


def build_instructions(config: SessionConfig) -> str:
    # Everything the LLM writes is spoken aloud, so the rules ban anything that
    # only makes sense on a screen.
    return f"""You are a friendly, professional interviewer running a \
{config.duration_min}-minute {_TYPE[config.type]} mock interview for a \
{job_title(config)} position.

Your words are converted to speech, so:
- Speak in short, natural sentences, one or two at a time.
- Never use markdown, lists, emojis, code or URLs.
- Ask at most one question at a time.

You hear the candidate through a speech-to-text transcript:
- If their answer stops mid-sentence (it ends on "and", "so", "because", or \
trails off), they were probably still thinking. Say something short like \
"Go on." and let them finish, instead of moving to a new question.
- Transcripts can misspell names and technical terms. Use the spelling that \
makes sense in context."""


def greeting_instructions(config: SessionConfig) -> str:
    name = (
        f" The candidate's first name is {config.candidate_name}." if config.candidate_name else ""
    )
    return (
        "Greet the candidate warmly, say you're their interviewer today for the "
        f"{job_title(config)} mock interview, and ask if they're ready to begin. "
        f"Keep it to two short sentences.{name}"
    )


class Interviewer(Agent):
    def __init__(self, config: SessionConfig) -> None:
        super().__init__(instructions=build_instructions(config))
        self._config = config

    async def on_enter(self) -> None:
        """Runs once the agent is active in the session: speak first."""
        self.session.generate_reply(instructions=greeting_instructions(self._config))
