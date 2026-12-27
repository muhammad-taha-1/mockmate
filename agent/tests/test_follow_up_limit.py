"""The hard follow-up limit: the filter alone, and in a real session with a scripted LLM."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

import pytest
from livekit.agents import Agent, AgentSession, llm

from mockmate_agent.follow_up_limit import move_on_instead_of_asking
from mockmate_agent.interviewer import Interviewer
from mockmate_agent.llm import InterviewerLLM
from mockmate_agent.models import PlannedQuestion, QuestionPlan, SessionConfig
from mockmate_agent.state import HARD_FOLLOW_UP_LIMIT


def tool_chunk(name: str) -> llm.ChatChunk:
    call = llm.FunctionToolCall(name=name, arguments="{}", call_id="c1")
    return llm.ChatChunk(id="x", delta=llm.ChoiceDelta(role="assistant", tool_calls=[call]))


async def run(*chunks: Any) -> tuple[str, list[str]]:
    """What was spoken, and which tools were called."""

    async def stream() -> AsyncIterator[Any]:
        for chunk in chunks:
            yield chunk

    spoken, tools = "", []
    async for chunk in move_on_instead_of_asking(stream(), "Okay, thanks."):
        if isinstance(chunk, str):
            spoken += chunk
        else:
            tools += [call.name for call in chunk.delta.tool_calls]
    return spoken, tools


def test_a_question_becomes_a_move_to_the_next_question() -> None:
    assert asyncio.run(run("Got it. ", "Why Redis?")) == ("Got it. ", ["next_question"])
    assert asyncio.run(run("Why Redis?")) == ("Okay, thanks.", ["next_question"])
    assert asyncio.run(run("Why?", tool_chunk("save_note"))) == (
        "Okay, thanks.",
        ["save_note", "next_question"],
    )


def test_other_replies_are_left_alone() -> None:
    assert asyncio.run(run("Go on.")) == ("Go on.", [])
    # Already moving on: not twice
    assert asyncio.run(run("Why? ", tool_chunk("next_question"))) == ("", ["next_question"])


def planned(index: int, category: str, text: str) -> PlannedQuestion:
    return PlannedQuestion(
        index=index,
        question=text,
        category=category,  # type: ignore[arg-type]
        what_good_looks_like="",
        follow_ups=[],
        hint="",
        target_minutes=2,
    )


def test_an_interviewer_that_never_stops_asking_is_moved_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def always_asks(*args: Any, **kwargs: Any) -> AsyncIterator[str]:
        yield "Why is that?"

    monkeypatch.setattr(Agent.default, "llm_node", always_asks)
    config = SessionConfig(
        id="abc",
        role="FULLSTACK",
        level="MID",
        type="TECHNICAL",
        duration_min=15,
        status="READY",
        room_name="r",
    )
    plan = QuestionPlan(questions=[planned(0, "intro", "One?"), planned(1, "technical", "Two?")])

    async def interview() -> None:
        async with AgentSession(llm=InterviewerLLM(api_key="test-key")) as session:
            agent = Interviewer(config, plan)
            await session.start(agent)
            await asyncio.sleep(0.2)  # the greeting
            agent.state.advance()

            # The question itself, then every follow-up the limit allows
            for _ in range(1 + HARD_FOLLOW_UP_LIMIT):
                await session.run(user_input="Not sure.")
            assert agent.state.progress[0].follow_ups_asked == HARD_FOLLOW_UP_LIMIT
            assert len(agent.state.progress) == 1

            # Repeating the question on request is still allowed
            await session.run(user_input="Sorry, can you repeat that?")
            assert len(agent.state.progress) == 1

            await session.run(user_input="Still not sure.")
            assert len(agent.state.progress) == 2
            assert agent.state.progress[0].follow_ups_asked == HARD_FOLLOW_UP_LIMIT

    asyncio.run(interview())
