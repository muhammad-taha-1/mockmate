"""The interview clock, with a fake sleep that moves a fake clock: no waiting."""

from __future__ import annotations

import asyncio

from test_state import Clock, plan

from mockmate_agent.interviewer import run_clock
from mockmate_agent.state import InterviewState, Stage


def test_clock_warns_at_80_percent_then_closes_at_100() -> None:
    clock = Clock()
    state = InterviewState(plan("intro", "technical", "behavioral"), clock=clock, duration_min=10)
    state.advance()
    changes: list[tuple[str, float, Stage]] = []

    async def sleep(seconds: float) -> None:
        clock.now += seconds

    async def on_change(what: str) -> None:
        changes.append((what, state.minutes_elapsed(), state.stage))

    asyncio.run(run_clock(state, on_change, sleep))

    assert changes == [
        ("time short", 8.0, Stage.QUESTION),  # 80% of 10 minutes: still answering
        ("time up", 10.0, Stage.CLOSING),
    ]


def test_clock_leaves_an_interview_that_already_closed_alone() -> None:
    clock = Clock()
    state = InterviewState(plan("intro"), clock=clock, duration_min=10)
    state.advance()
    state.record_candidate_turn()
    state.advance()  # the closing, before any deadline
    changes: list[str] = []

    async def sleep(seconds: float) -> None:
        clock.now += seconds

    async def on_change(what: str) -> None:
        changes.append(what)

    asyncio.run(run_clock(state, on_change, sleep))
    assert changes == []
