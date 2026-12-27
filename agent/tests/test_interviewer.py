"""The parts of the interviewer that don't need a live room."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from mockmate_agent.interviewer import said_goodbye
from mockmate_agent.llm import INTERVIEWER_MODEL, InterviewerLLM
from mockmate_agent.models import JobMetadata, PlannedQuestion, QuestionPlan, SessionConfig
from mockmate_agent.prompts import (
    build_instructions,
    fallback_plan,
    give_hint_result,
    greeting_instructions,
    job_title,
    next_question_result,
)
from mockmate_agent.state import InterviewState


def config(**overrides: Any) -> SessionConfig:
    base = {
        "id": "abc",
        "role": "FULLSTACK",
        "level": "MID",
        "type": "BEHAVIORAL",
        "duration_min": 15,
        "status": "READY",
        "room_name": "interview_abc",
    }
    return SessionConfig(**{**base, **overrides})


def planned(index: int, category: str, text: str) -> PlannedQuestion:
    return PlannedQuestion(
        index=index,
        question=text,
        category=category,  # type: ignore[arg-type]
        what_good_looks_like="SECRET RUBRIC: mentions idempotency keys",
        follow_ups=["How did you test it?", "What would you change?"],
        hint="SECRET HINT",
        target_minutes=3,
    )


PLAN = QuestionPlan(
    questions=[
        planned(0, "intro", "Tell me about yourself."),
        planned(1, "resume", "How did you build the BullMQ migration?"),
        planned(2, "technical", "How would you find a slow p99?"),
        planned(3, "closing", "Any questions for me?"),
    ]
)


def test_job_metadata_parses_the_dispatch_payload() -> None:
    assert JobMetadata.model_validate({"sessionId": "abc"}).session_id == "abc"
    with pytest.raises(ValidationError):
        JobMetadata.model_validate({})
    with pytest.raises(ValidationError):
        JobMetadata.model_validate({"sessionId": ""})


def test_the_plan_parses_from_the_web_apps_camel_case() -> None:
    raw = {
        "questions": [
            {
                "index": 0,
                "question": "Tell me about yourself.",
                "category": "intro",
                "whatGoodLooksLike": "Concise.",
                "followUps": [],
                "hint": "",
                "targetMinutes": 2,
            }
        ]
    }
    parsed = config(question_plan=raw).question_plan
    assert parsed is not None and parsed.questions[0].what_good_looks_like == "Concise."
    with pytest.raises(ValidationError):
        config(question_plan={"questions": []})


def test_instructions_describe_the_interview_and_speech_rules() -> None:
    text = build_instructions(config(candidate_name="Ada"), InterviewState(PLAN))
    assert "15-minute behavioral mock interview" in text
    assert "mid-level full-stack engineer" in text
    assert "3 main questions" in text
    assert "written feedback report" in text
    assert "first name is Ada" in text
    assert "Never use markdown" in text
    assert "one to three sentences" in text
    # The safety net for an answer that still got cut off mid-thought
    assert '"Go on."' in text
    # In the intro, only the way forward
    assert "call next_question to get the first question" in text


def test_instructions_show_only_the_current_question_and_never_the_rubric() -> None:
    state = InterviewState(PLAN)
    state.advance()
    state.record_candidate_turn()
    state.advance()
    text = build_instructions(config(), state)

    assert "Question 2 of 3" in text
    assert "How did you build the BullMQ migration?" in text
    assert "- How did you test it?" in text
    assert "Tell me about yourself." not in text  # the previous question
    assert "slow p99" not in text  # the next one
    assert "SECRET" not in text  # rubric and hint
    assert "up to 2 more follow-ups" in text
    assert "This is the last question" not in text

    state.record_candidate_turn()
    state.advance()
    assert "This is the last question" in build_instructions(config(), state)


def test_instructions_say_to_move_on_once_the_follow_ups_are_used() -> None:
    state = InterviewState(PLAN)
    state.advance()
    for line in ("Tell me about yourself?", "Why?", "And then?"):
        state.record_interviewer_line(line)
    text = build_instructions(config(), state)
    assert "Don't ask anything more about this question" in text
    assert "Follow-ups you can use" not in text


def test_closing_instructions_and_tool_results() -> None:
    state = InterviewState(PLAN)
    state.advance()
    assert next_question_result(state).endswith(
        'ask this now, as written: "Tell me about yourself."'
    )

    # The acknowledgement before moving on is picked in code, and changes
    # from one question to the next
    assert 'say "Okay, thanks." and call next_question' in build_instructions(config(), state)
    state.record_candidate_turn()
    state.advance()
    assert 'say "Got it." and call next_question' in build_instructions(config(), state)

    state.record_candidate_turn()
    state.advance()
    state.record_candidate_turn()
    state.advance()  # past the last of the three, to the closing
    assert "Any questions for me?" in next_question_result(state)
    text = build_instructions(config(), state)
    assert "The questions are finished" in text
    assert "Don't call next_question" in text
    assert "call end_interview" in text
    assert "Time is up" not in text


def test_time_short_and_time_up_change_the_instructions() -> None:
    state = InterviewState(PLAN)
    state.advance()
    state.mark_time_short()
    text = build_instructions(config(), state)
    assert "Time is nearly up" in text
    assert "Follow-ups you can use" not in text  # no more follow-ups
    assert "Aim to spend" not in text

    state.mark_time_up()
    text = build_instructions(config(), state)
    assert "Time is up, so keep the closing short" in text
    assert "Any questions for me?" in text


def test_give_hint_result() -> None:
    state = InterviewState(PLAN)
    assert "no question" in give_hint_result(state.take_hint(), state)
    state.advance()
    first = give_hint_result(state.take_hint(), state)
    assert '"SECRET HINT"' in first  # only the tool's result ever carries the hint
    assert "SECRET" not in build_instructions(config(), state)
    assert "already given the hint" in give_hint_result(state.take_hint(), state)


def test_level_changes_the_depth() -> None:
    state = InterviewState(PLAN)
    assert "trade-offs, failure modes" in build_instructions(config(level="SENIOR"), state)
    assert "encouraging and patient" in build_instructions(config(level="JUNIOR"), state)


def test_fallback_plan_is_a_usable_interview() -> None:
    for kind in ("TECHNICAL", "BEHAVIORAL", "SYSTEM_DESIGN", "MIXED"):
        state = InterviewState(fallback_plan(config(type=kind)))
        assert state.main_questions[0].category == "intro"
        assert len(state.main_questions) >= 2


def test_greeting_uses_the_first_name_only_when_known() -> None:
    assert "Ada" in greeting_instructions(config(candidate_name="Ada"))
    assert "first name" not in greeting_instructions(config())
    assert "15-minute" in greeting_instructions(config())


def test_said_goodbye_spots_a_wrap_up_but_not_an_acknowledgement() -> None:
    # The line from a real interview that was followed by a second goodbye
    assert said_goodbye("Thanks for your time today, Ada. The feedback report will follow shortly.")
    assert said_goodbye("Goodbye, Ada.")
    assert said_goodbye("Thanks, Ada. Good luck with the rest of your preparation.")
    assert not said_goodbye("")
    assert not said_goodbye("Okay, thanks.")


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
