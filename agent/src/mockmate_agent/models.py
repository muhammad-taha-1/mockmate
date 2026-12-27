"""The shapes of data the agent receives, checked on arrival.

Pydantic validates every response from the web app. If the web app renames a
field or sends a role the agent doesn't know, the job fails right away with a
clear error, instead of the interviewer quietly asking about "None".

The web app speaks camelCase JSON; these models use snake_case in Python and
map between the two with an alias generator.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

# Mirror the Prisma enums in web/prisma/schema.prisma
JobRole = Literal["FRONTEND", "BACKEND", "FULLSTACK"]
SeniorityLevel = Literal["JUNIOR", "MID", "SENIOR"]
InterviewType = Literal["TECHNICAL", "BEHAVIORAL", "SYSTEM_DESIGN", "MIXED"]
SessionStatus = Literal[
    "CREATED", "READY", "IN_PROGRESS", "COMPLETED", "GRADING", "GRADED", "ERROR"
]


class CamelModel(BaseModel):
    # populate_by_name: tests can build models with snake_case names too.
    # frozen: config is read-only once fetched.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, frozen=True)


class JobMetadata(CamelModel):
    """What the web app's token route puts in the agent dispatch: {"sessionId": "..."}"""

    session_id: str = Field(min_length=1)


QuestionCategory = Literal["intro", "technical", "behavioral", "system_design", "resume", "closing"]


class PlannedQuestion(CamelModel):
    """One question of the plan. Mirrors plannedQuestionSchema in web/src/lib/ai/question-plan.ts"""

    index: int
    question: str = Field(min_length=1)  # spoken as written
    category: QuestionCategory
    what_good_looks_like: str  # for the grader; the interviewer never sees it
    follow_ups: list[str]
    hint: str
    target_minutes: float


class QuestionPlan(CamelModel):
    """Written by Claude before the interview, when the room page opens"""

    questions: list[PlannedQuestion] = Field(min_length=1)


class SessionConfig(CamelModel):
    """One interview's settings, from GET /api/internal/sessions/[id]"""

    id: str
    role: JobRole
    level: SeniorityLevel
    type: InterviewType
    duration_min: int = Field(gt=0)
    job_description: str | None = None
    resume_text: str | None = None
    # Null only for interviews that never reached the token route
    question_plan: QuestionPlan | None = None
    status: SessionStatus
    room_name: str
    candidate_name: str | None = None


class SessionResponse(CamelModel):
    session: SessionConfig


# Mirrors the NoteSignal enum in web/prisma/schema.prisma
NoteSignal = Literal["STRONG", "MIXED", "WEAK"]


class InterviewerNote(CamelModel):
    """A private note for the grader. The body of POST /api/internal/sessions/[id]/notes"""

    # Made up by the agent, so a retried POST can't save the note twice
    id: str = Field(pattern=r"^[\w-]{8,64}$")
    question_index: int = Field(ge=0)
    note: str = Field(min_length=1)
    signal: NoteSignal | None = None
    hint_given: bool = False
