"""The interviewer agent: wires the interview state to the live conversation.

The state (state.py) changes at four kinds of moment:

  - the candidate finishes a turn   } both arrive as the session's
  - the interviewer finishes a turn } conversation_item_added event
  - the LLM calls a tool            -> next_question, give_hint, end_interview
  - the clock                       -> 80% and 100% of the interview's length

Whenever the state changes, the instructions are rebuilt (prompts.py) and
swapped in with update_instructions(), so the next reply is written for the
new position in the interview.

Timing matters. LiveKit copies the instructions for a reply as soon as the
candidate's turn ends, so a change has to land before that. The follow-up
count changes when the interviewer finishes asking, which is always before
the candidate's next answer, so updating the instructions then is in time.
The clock changes them whenever it fires; the candidate is never cut off,
the next reply is simply written for the new situation. The candidate's
message is added before any tool in the reply runs, so the next_question
guard already counts it. Inside a tool, LiveKit re-reads the instructions
before writing the tool's spoken reply.

Tools in a voice call must be fast: a slow one is silence, and silence feels
like a dropped call. Every tool here only touches memory. Notes go to the
web app in background tasks the conversation never waits for.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Coroutine, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Literal

from livekit.agents import (
    Agent,
    ConversationItemAddedEvent,
    ModelSettings,
    ToolResult,
    function_tool,
    llm,
)
from livekit.agents.types import FlushSentinel

from .follow_up_limit import move_on_instead_of_asking
from .models import InterviewerNote, NoteSignal, QuestionPlan, SessionConfig
from .narration import drop_narration
from .prompts import (
    END_INTERVIEW_RESULT,
    acknowledgement,
    build_instructions,
    give_hint_result,
    greeting_instructions,
    next_question_result,
)
from .state import TIME_SHORT_AT, InterviewState, Stage, asks_to_repeat

logger = logging.getLogger("mockmate.interviewer")

# Sends a note to the web app (WebClient.save_note with the session id bound)
NoteSender = Callable[[InterviewerNote], Awaitable[None]]
# How long a finished interview waits for its last notes to upload. The web
# client's own timeouts and retries add up to about this.
DRAIN_TIMEOUT_S = 5.0


@dataclass
class ToolCall:
    """One tool call, for the logs now and the Phase 13 debug view later"""

    name: str
    arguments: dict[str, Any]
    at: float = field(default_factory=time.time)  # wall clock, for lining up with the transcript
    duration_ms: float = 0.0
    result: str = ""


class Interviewer(Agent):
    def __init__(
        self,
        config: SessionConfig,
        plan: QuestionPlan,
        *,
        send_note: NoteSender | None = None,
    ) -> None:
        self._config = config
        self.state = InterviewState(plan, duration_min=config.duration_min)
        super().__init__(instructions=build_instructions(config, self.state))
        self._send_note = send_note
        self.tool_calls: list[ToolCall] = []
        # Did the reply being written say anything out loud yet (see save_note),
        # and did it ask the candidate something (see next_question)?
        self._spoke = self._asked = False
        self._said = ""
        # Keeps background work (instruction updates, note uploads) alive until it finishes
        self._tasks: set[asyncio.Task[None]] = set()
        self._clock: asyncio.Task[None] | None = None

    async def on_enter(self) -> None:
        """Runs once the agent is active in the session: listen, start the clock, speak first."""
        self.session.on("conversation_item_added", self._on_item_added)
        self._clock = asyncio.create_task(run_clock(self.state, self._on_clock))
        self.session.generate_reply(instructions=greeting_instructions(self._config))

    async def on_exit(self) -> None:
        self.session.off("conversation_item_added", self._on_item_added)
        if self._clock is not None:
            self._clock.cancel()

    async def drain(self) -> None:
        """Wait (a few seconds at most) for notes still on their way to the web app.
        Call before the job exits."""
        pending = [task for task in self._tasks if not task.done()]
        if pending:
            await asyncio.wait(pending, timeout=DRAIN_TIMEOUT_S)

    # ── The LLM step ─────────────────────────────────────────────────────────

    async def llm_node(
        self,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        model_settings: ModelSettings,
    ) -> AsyncIterator[llm.ChatChunk | str | FlushSentinel]:
        """The default LLM step, minus sentences that narrate progress (narration.py).
        Only while questions are asked: in the closing, wrapping up is the point."""
        self._spoke = self._asked = False
        self._said = ""
        stream = Agent.default.llm_node(self, chat_ctx, tools, model_settings)
        if self.state.stage not in (Stage.CLOSING, Stage.ENDED):
            stream = drop_narration(stream)
        current = self.state.current
        if current is not None and self.state.at_hard_limit and not _may_ask_again(chat_ctx):
            stream = move_on_instead_of_asking(stream, acknowledgement(current.index))
        async for chunk in stream:
            text = ""
            if isinstance(chunk, str):
                text = chunk
            elif isinstance(chunk, llm.ChatChunk) and chunk.delta and chunk.delta.content:
                text = chunk.delta.content
            self._said += text
            self._spoke = self._spoke or bool(text.strip())
            self._asked = self._asked or "?" in text
            yield chunk

    # ── Tools ────────────────────────────────────────────────────────────────

    @function_tool
    async def next_question(self) -> str | ToolResult:
        """Leave the current question and get the next one to ask.

        Call it only when you're done with the current question: they've
        answered it (and the follow-ups you asked), they asked to skip it, or
        in the intro when they say they're ready. Never call it in a reply that
        asks them something: a follow-up waits for their answer first. Say only
        the acknowledgement your instructions give before calling it. Returns
        exactly what to ask next.
        """
        with self._logged("next_question") as call:
            if self._asked:
                # This same reply already asked them something ("How did you
                # handle invalidation?"). Moving on now would stack the next
                # question right behind it, so stay put, with no spoken reply:
                # the candidate's answer comes next. The output still tells
                # the LLM it didn't move on. With an empty one it assumed it
                # had, and made up questions that aren't in the plan.
                logger.info("next_question ignored: the reply already asked a question")
                call.result = (
                    "Not moved on: this reply asked them a question, so you're still on "
                    "the same question. Wait for their answer. Call next_question only "
                    "in a reply that asks nothing."
                )
                return ToolResult(call.result, reply_required=False)
            refusal = self.state.why_not_advance()
            if refusal is not None:
                logger.info("next_question refused at %s", self.state.describe())
                call.result = refusal
                return refusal

            self.state.advance()
            await self._refresh_instructions()
            logger.info("interview moved to %s", self.state.describe())
            call.result = next_question_result(self.state)
            return call.result

    @function_tool
    async def save_note(self, note: str, signal: Literal["strong", "mixed", "weak"]) -> ToolResult:
        """Save a short private note about the candidate's last answer, for the grader.

        Never spoken and never mentioned. Call it after each answer, in the same
        reply as what you say to the candidate.

        Args:
            note: One sentence on what the answer showed, e.g. "Clear on
                idempotency keys, vague on retry limits".
            signal: Your overall read of the answer.
        """
        with self._logged("save_note", note=note, signal=signal) as call:
            self._upload(
                InterviewerNote(
                    id=_note_id(),
                    question_index=self._question_index(),
                    note=note.strip() or "(empty note)",
                    signal=_SIGNALS.get(signal),
                )
            )
            if self._spoke:
                # No reply after the tool: the interviewer already said its
                # piece in this same reply
                call.result = "Saved."
                return ToolResult(call.result, reply_required=False)
            # The LLM called only the tool and said nothing. Without a reply
            # the candidate would sit in silence, so ask for one.
            call.result = "Saved. Now reply to the candidate."
            return ToolResult(call.result)

    @function_tool
    async def give_hint(self) -> str:
        """Get the planned hint for the current question, to pass on in your own words.

        Use it when the candidate asks for a hint, or is still stuck after you've
        rephrased the question. Only one hint per question.
        """
        with self._logged("give_hint") as call:
            hint = self.state.take_hint()
            if hint is not None:
                # The report mentions hints, so the grader needs to know
                self._upload(
                    InterviewerNote(
                        id=_note_id(),
                        question_index=self._question_index(),
                        note=f"Gave the planned hint: {hint}",
                        hint_given=True,
                    )
                )
            call.result = give_hint_result(hint, self.state)
            return call.result

    @function_tool
    async def get_time_status(self) -> str:
        """How much of the interview's time is used and left, and how long the
        current question has taken against its target. Use it to pace follow-ups."""
        with self._logged("get_time_status") as call:
            call.result = self.state.time_status()
            return call.result

    @function_tool
    async def end_interview(self, reason: str, candidate_asked_to_stop: bool) -> str | ToolResult:
        """End the interview: after the closing, when the candidate has no more
        questions, or earlier only if the candidate asks to stop. Returns how to
        say goodbye.

        Args:
            reason: A few words on why, e.g. "closing finished" or "candidate had to leave".
            candidate_asked_to_stop: True only if the candidate said they want to stop now.
        """
        with self._logged(
            "end_interview", reason=reason, candidate_asked_to_stop=candidate_asked_to_stop
        ) as call:
            if self.state.stage is Stage.ENDED:
                call.result = "The interview has already ended. Say goodbye briefly."
                return call.result
            if self.state.stage is not Stage.CLOSING and not candidate_asked_to_stop:
                # In a simulated run Haiku lost track mid-question and "ended"
                # with "closing finished", skipping a question and the closing
                call.result = (
                    f"Not ended: you're still on {self.state.describe().split(' (')[0]}, "
                    "and the closing hasn't happened. Carry on with the current question."
                )
                logger.info("end_interview refused at %s", self.state.describe())
                return call.result
            self.state.end()
            await self._refresh_instructions()
            logger.info("interview ended: %s (%s)", self.state.end_reason, reason)
            if said_goodbye(self._said):
                # The same reply already said goodbye. Another reply would say it twice.
                call.result = "The interview is over, and you've said goodbye."
                return ToolResult(call.result, reply_required=False)
            call.result = END_INTERVIEW_RESULT
            return call.result

    # ── Events ───────────────────────────────────────────────────────────────

    def _on_item_added(self, event: ConversationItemAddedEvent) -> None:
        item = event.item
        if not isinstance(item, llm.ChatMessage):
            return
        if item.role == "user":
            self.state.record_candidate_turn(item.text_content or "")
            return
        if item.role != "assistant":
            return
        text = item.text_content or ""
        if self.state.record_interviewer_line(text):
            logger.info("interview now at %s", self.state.describe())
            # Event handlers are synchronous, so the async update runs as a task
            self._background(self._refresh_instructions())

    async def _on_clock(self, what: str) -> None:
        logger.info("clock: %s at %s", what, self.state.describe())
        await self._refresh_instructions()

    # ── Helpers ──────────────────────────────────────────────────────────────

    async def _refresh_instructions(self) -> None:
        await self.update_instructions(build_instructions(self._config, self.state))

    def _background(self, work: Coroutine[Any, Any, None]) -> None:
        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _upload(self, note: InterviewerNote) -> None:
        """Send a note in the background. A failure is logged, never spoken."""
        send = self._send_note
        if send is None:
            return

        async def upload() -> None:
            try:
                await send(note)
            except Exception:
                logger.warning("couldn't save note %s", note.id, exc_info=True)

        self._background(upload())

    def _question_index(self) -> int:
        """The planned question a note belongs to: the current one, else the last one reached."""
        current = self.state.current
        if current is not None:
            return current.index
        return self.state.progress[-1].index if self.state.progress else 0

    @contextmanager
    def _logged(self, name: str, **arguments: Any) -> Iterator[ToolCall]:
        call = ToolCall(name=name, arguments=arguments)
        started = time.perf_counter()
        try:
            yield call
        finally:
            call.duration_ms = (time.perf_counter() - started) * 1000
            self.tool_calls.append(call)
            logger.info(
                "tool %s(%s) took %.1f ms",
                name,
                ", ".join(f"{key}={value!r}" for key, value in arguments.items()),
                call.duration_ms,
            )


_SIGNALS: dict[str, NoteSignal] = {"strong": "STRONG", "mixed": "MIXED", "weak": "WEAK"}


def _note_id() -> str:
    return f"note_{uuid.uuid4().hex}"


def _may_ask_again(chat_ctx: llm.ChatContext) -> bool:
    """
    Two replies may contain a question even at the hard follow-up limit: the
    question repeated on request, and a hint. Read from the chat, because a
    reply can be generated before the candidate's turn reaches the state.
    """
    for item in reversed(chat_ctx.items):
        if isinstance(item, llm.FunctionCallOutput) and item.name == "give_hint":
            return True
        if isinstance(item, llm.ChatMessage) and item.role == "user":
            return asks_to_repeat(item.text_content or "")
    return False


_GOODBYE = re.compile(
    r"\b(good ?bye|bye|good luck|thank(s| you) for your time|feedback report)\b", re.I
)


def said_goodbye(text: str) -> bool:
    """Whether a reply already wrapped up the call. A bare "Okay." doesn't count,
    or the interview would end without a goodbye."""
    return _GOODBYE.search(text) is not None


async def run_clock(
    state: InterviewState,
    on_change: Callable[[str], Awaitable[None]],
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """
    The interview clock: at TIME_SHORT_AT (80%) the current question becomes
    the last, at 100% the interview goes to the closing. Both only change
    what the *next* reply says, so nobody is cut off mid-sentence. Tests pass
    a fake sleep that moves a fake clock.
    """
    total_s = state.duration_min * 60
    elapsed_s = state.minutes_elapsed() * 60
    await sleep(max(total_s * TIME_SHORT_AT - elapsed_s, 0))
    if state.mark_time_short():
        await on_change("time short")

    elapsed_s = state.minutes_elapsed() * 60
    await sleep(max(total_s - elapsed_s, 0))
    if state.mark_time_up():
        await on_change("time up")
