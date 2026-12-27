"""The interview state machine, driven by hand with a fake clock."""

from __future__ import annotations

import pytest

from mockmate_agent.models import PlannedQuestion, QuestionPlan
from mockmate_agent.state import DEFAULT_CLOSING, MAX_FOLLOW_UPS, InterviewState, Stage


def question(index: int, category: str = "technical", text: str | None = None) -> PlannedQuestion:
    return PlannedQuestion(
        index=index,
        question=text or f"Question {index}?",
        category=category,  # type: ignore[arg-type]
        what_good_looks_like="rubric",
        follow_ups=["Why?", "How?"],
        hint="a hint",
        target_minutes=3,
    )


def plan(*categories: str) -> QuestionPlan:
    return QuestionPlan(questions=[question(i, c) for i, c in enumerate(categories)])


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


def test_walks_intro_questions_closing(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical", "closing"), clock=clock)
    assert state.stage is Stage.INTRO
    assert state.current_question is None
    assert len(state.main_questions) == 2
    assert state.closing_question.category == "closing"

    assert state.advance() is Stage.QUESTION
    assert state.current_question is not None and state.current_question.category == "intro"

    state.record_candidate_turn()
    clock.now += 120
    assert state.advance() is Stage.QUESTION
    assert state.progress[0].seconds(clock()) == 120
    assert state.current is not None and state.current.index == 1

    state.record_candidate_turn()
    assert state.advance() is Stage.CLOSING
    assert state.current is None
    # Closing is the end of the line for next_question
    assert state.advance() is Stage.CLOSING
    assert state.why_not_advance() is not None


def test_a_question_must_be_answered_before_moving_on(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    assert state.why_not_advance() is None  # the intro has no question to answer
    state.advance()
    assert state.why_not_advance() is not None
    state.record_candidate_turn()
    assert state.why_not_advance() is None


def test_counts_follow_ups_from_the_interviewer_lines(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    # The greeting's "ready?" is not a question of the plan
    assert state.record_interviewer_line("Hi! Are you ready?") is False

    state.advance()
    assert state.record_interviewer_line("Tell me about yourself?") is False  # the question itself
    assert state.stage is Stage.QUESTION
    assert state.record_interviewer_line("Go on.") is False  # not a question
    assert state.follow_ups_left == MAX_FOLLOW_UPS

    assert state.record_interviewer_line("Why did you pick Redis?") is True
    assert state.stage is Stage.FOLLOW_UP
    assert state.follow_ups_left == 1

    # Reaching the cap changes the instructions as well
    assert state.record_interviewer_line("And how did you test it?") is True
    assert state.follow_ups_left == 0
    assert state.record_interviewer_line("One more?") is False

    state.record_candidate_turn()
    state.advance()
    assert state.stage is Stage.QUESTION
    assert state.follow_ups_left == MAX_FOLLOW_UPS


def test_repeating_the_question_on_request_is_not_a_follow_up(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    state.advance()
    state.record_interviewer_line("Tell me about yourself?")

    state.record_candidate_turn("Sorry, could you repeat that last part?")
    assert state.record_interviewer_line("Sure. Tell me about yourself?") is False
    assert state.follow_ups_left == MAX_FOLLOW_UPS

    # Only the one line after the request is free
    state.record_candidate_turn("I build APIs in Node.")
    assert state.record_interviewer_line("Why Node?") is True
    assert state.follow_ups_left == MAX_FOLLOW_UPS - 1


def test_a_plan_without_a_closing_question_gets_the_default(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    assert state.closing_question == DEFAULT_CLOSING


def test_a_plan_with_only_a_closing_question_is_rejected() -> None:
    with pytest.raises(ValueError):
        InterviewState(plan("closing"))


def test_end_stops_the_clock_on_the_current_question(clock: Clock) -> None:
    state = InterviewState(plan("intro"), clock=clock)
    state.advance()
    clock.now += 30
    state.end()
    clock.now += 500
    assert state.stage is Stage.ENDED
    assert state.progress[0].seconds(clock()) == 30


def test_end_works_out_the_reason_from_where_it_ended(clock: Clock) -> None:
    early = InterviewState(plan("intro", "technical"), clock=clock)
    early.advance()
    early.end()
    assert early.end_reason == "user_ended"

    done = InterviewState(plan("intro"), clock=clock)
    done.advance()
    done.record_candidate_turn()
    done.advance()
    done.end()
    assert done.end_reason == "completed"

    late = InterviewState(plan("intro", "technical"), clock=clock)
    late.advance()
    late.mark_time_up()
    late.end()
    assert late.end_reason == "timeout"


def test_one_hint_per_question(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    assert state.take_hint() is None  # no question yet
    state.advance()
    assert state.take_hint() == "a hint"
    assert state.take_hint() is None
    assert state.current is not None and state.current.hint_given

    state.record_candidate_turn()
    state.advance()
    assert state.take_hint() == "a hint"  # a new question, a new hint


def test_time_short_makes_the_current_question_the_last(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical", "behavioral"), clock=clock)
    state.advance()
    assert state.mark_time_short() is True
    assert state.mark_time_short() is False  # only once
    state.record_candidate_turn()
    # Two questions left in the plan, but the next stop is the closing
    assert state.advance() is Stage.CLOSING


def test_time_up_goes_straight_to_the_closing(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    state.advance()
    clock.now += 60
    assert state.mark_time_up() is True
    assert state.stage is Stage.CLOSING and state.time_up and state.time_short
    assert state.progress[0].ended_at == clock.now
    assert state.mark_time_up() is False  # already closing


def test_time_status(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock, duration_min=15)
    clock.now += 60
    state.advance()
    clock.now += 240  # 4 minutes on a question with a 3-minute target
    assert state.time_status() == (
        "5.0 of 15 minutes used, 10.0 left. "
        "This question: 4.0 minutes so far, over its target of 3."
    )


def test_describe(clock: Clock) -> None:
    state = InterviewState(plan("intro", "technical"), clock=clock)
    assert state.describe() == "intro"
    state.advance()
    clock.now += 90
    assert state.describe() == f"question 1/2 (follow-ups 0/{MAX_FOLLOW_UPS}, 1.5 min)"
