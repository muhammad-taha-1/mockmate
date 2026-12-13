"""Where the interview is: which question, how many follow-ups, how long.

The LLM decides *what to say*; this module owns *where we are*. A language
model is bad at bookkeeping over a 15-minute conversation: it loses count of
follow-ups, skips a question, or asks one twice. So the position lives here,
in plain code, and the interviewer's instructions are rebuilt from it each
time it changes.

    INTRO -> QUESTION(0) -> FOLLOW_UP(0) (0-2 times) -> QUESTION(1) -> ... -> CLOSING -> ENDED

Moves:
  - advance():                the LLM's next_question tool. INTRO -> the first
                              question, a question -> the next, the last -> CLOSING.
  - record_interviewer_line(): each finished interviewer turn. A second question
                              asked within the same planned question is a follow-up.
  - record_candidate_turn():  each finished candidate turn.
  - end():                    Phase 8's end_interview and Phase 10's session end.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum

from .models import PlannedQuestion, QuestionPlan

# The spec allows 0-2 follow-ups per question. The plan offers up to three
# so the interviewer can pick the ones that fit the answer it heard.
MAX_FOLLOW_UPS = 2

# "Could you repeat that?", "Say that again?", "Sorry, come again?"
_REPEAT_REQUEST = re.compile(
    r"\brepeat\b|say (that|it) again|come again|didn't (catch|hear)|\bpardon\b",
    re.IGNORECASE,
)


class Stage(StrEnum):
    INTRO = "intro"
    QUESTION = "question"
    FOLLOW_UP = "follow_up"
    CLOSING = "closing"
    ENDED = "ended"


@dataclass
class QuestionProgress:
    """What happened on one planned question. Phase 10 saves this with the transcript."""

    index: int
    started_at: float
    ended_at: float | None = None
    # Interviewer turns that asked something. The first is the question itself.
    questions_asked: int = 0
    candidate_turns: int = 0
    hint_given: bool = False  # set by Phase 8's give_hint tool
    # The candidate asked to hear the question again, so the interviewer's
    # next question is that question repeated, not a follow-up
    repeat_requested: bool = False

    @property
    def follow_ups_asked(self) -> int:
        return max(self.questions_asked - 1, 0)

    def seconds(self, now: float) -> float:
        return (self.ended_at or now) - self.started_at


@dataclass
class InterviewState:
    plan: QuestionPlan
    clock: Callable[[], float] = time.monotonic  # tests pass a fake clock
    stage: Stage = Stage.INTRO
    started_at: float = field(init=False)
    # One entry per question reached so far; the last is the current one
    progress: list[QuestionProgress] = field(default_factory=list)
    closing_question: PlannedQuestion = field(init=False)
    main_questions: list[PlannedQuestion] = field(init=False)

    def __post_init__(self) -> None:
        self.started_at = self.clock()
        # The web app's normalizePlan puts exactly one closing question last.
        # Don't trust that blindly: a plan written by an older prompt might not.
        closing = [q for q in self.plan.questions if q.category == "closing"]
        self.main_questions = [q for q in self.plan.questions if q.category != "closing"]
        self.closing_question = closing[-1] if closing else DEFAULT_CLOSING
        if not self.main_questions:
            raise ValueError("the question plan has no questions besides the closing")

    # ── Where we are ─────────────────────────────────────────────────────────

    @property
    def current(self) -> QuestionProgress | None:
        """Progress on the question being asked, or None in the intro"""
        in_question = self.stage in (Stage.QUESTION, Stage.FOLLOW_UP)
        return self.progress[-1] if in_question and self.progress else None

    @property
    def current_question(self) -> PlannedQuestion | None:
        current = self.current
        return self.main_questions[current.index] if current else None

    @property
    def follow_ups_left(self) -> int:
        current = self.current
        return max(MAX_FOLLOW_UPS - current.follow_ups_asked, 0) if current else 0

    def minutes_elapsed(self) -> float:
        return (self.clock() - self.started_at) / 60

    def why_not_advance(self) -> str | None:
        """Why next_question shouldn't move on yet, or None if it may.

        The one guard: the candidate must have said *something* since the
        question was asked (an answer, or "can we skip this?"). Without it, a
        model that calls the tool twice in a row skips a question unheard.
        """
        if self.stage in (Stage.CLOSING, Stage.ENDED):
            return (
                "The questions are finished. Continue the closing; don't call next_question again."
            )
        current = self.current
        if current is not None and current.candidate_turns == 0:
            return (
                "The candidate hasn't answered the current question yet. "
                "Wait for their answer before moving on."
            )
        return None

    # ── Moves ────────────────────────────────────────────────────────────────

    def advance(self) -> Stage:
        """The next planned question, or CLOSING after the last one."""
        if self.stage in (Stage.CLOSING, Stage.ENDED):
            return self.stage

        now = self.clock()
        if self.progress:
            self.progress[-1].ended_at = now

        next_index = len(self.progress)
        if next_index < len(self.main_questions):
            self.progress.append(QuestionProgress(index=next_index, started_at=now))
            self.stage = Stage.QUESTION
        else:
            self.stage = Stage.CLOSING
        return self.stage

    def record_interviewer_line(self, text: str) -> bool:
        """
        Counts the interviewer's questions within the current planned question.
        Returns True if the stage changed (so the instructions need rebuilding).

        A finished turn that contains "?" asked something. The first one is
        the planned question itself, every later one a follow-up. "Go on." or
        "Got it." don't count. It's a heuristic: a question phrased as a
        statement ("Walk me through it.") is missed, which only means one
        extra follow-up is allowed, never one fewer.
        """
        current = self.current
        if current is None or "?" not in text:
            return False
        if current.repeat_requested:
            current.repeat_requested = False
            return False
        current.questions_asked += 1
        if current.follow_ups_asked > 0 and self.stage is Stage.QUESTION:
            self.stage = Stage.FOLLOW_UP
            return True
        # Reaching the cap changes the instructions too: "move on after this answer"
        return current.follow_ups_asked == MAX_FOLLOW_UPS

    def record_candidate_turn(self, text: str = "") -> None:
        current = self.current
        if current is not None:
            current.candidate_turns += 1
            current.repeat_requested = bool(_REPEAT_REQUEST.search(text))

    def end(self) -> None:
        now = self.clock()
        if self.progress and self.progress[-1].ended_at is None:
            self.progress[-1].ended_at = now
        self.stage = Stage.ENDED

    def describe(self) -> str:
        """For the logs: "question 2/4 (follow-ups 1/2, 3.2 min)" """
        current = self.current
        if current is None:
            return self.stage.value
        minutes = current.seconds(self.clock()) / 60
        return (
            f"question {current.index + 1}/{len(self.main_questions)} "
            f"(follow-ups {current.follow_ups_asked}/{MAX_FOLLOW_UPS}, {minutes:.1f} min)"
        )


DEFAULT_CLOSING = PlannedQuestion(
    index=0,
    question=(
        "That's all the questions I had. "
        "Do you have any questions for me about the role or the interview?"
    ),
    category="closing",
    what_good_looks_like="Not graded.",
    follow_ups=[],
    hint="",
    target_minutes=1,
)
