"""The interviewer agent: wires the interview state to the live conversation.

The state (state.py) changes at three moments:

  - the candidate finishes a turn   } both arrive as the session's
  - the interviewer finishes a turn } conversation_item_added event
  - the LLM decides to move on      -> the next_question tool

Whenever the state changes, the instructions are rebuilt (prompts.py) and
swapped in with update_instructions(), so the next reply is written for the
new position in the interview.

Timing matters. LiveKit copies the instructions for a reply as soon as the
candidate's turn ends, so a change has to land before that. The follow-up
count changes when the interviewer finishes asking, which is always before
the candidate's next answer, so updating the instructions then is in time.
The candidate's message is added before any tool in the reply runs, so the
next_question guard already counts it. Inside a tool, LiveKit re-reads the
instructions before writing the tool's spoken reply.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator

from livekit.agents import Agent, ConversationItemAddedEvent, ModelSettings, function_tool, llm
from livekit.agents.types import FlushSentinel

from .models import QuestionPlan, SessionConfig
from .narration import drop_narration
from .prompts import build_instructions, greeting_instructions, next_question_result
from .state import InterviewState, Stage

logger = logging.getLogger("mockmate.interviewer")


class Interviewer(Agent):
    def __init__(self, config: SessionConfig, plan: QuestionPlan) -> None:
        self._config = config
        self.state = InterviewState(plan)
        super().__init__(instructions=build_instructions(config, self.state))
        # Keeps background instruction updates alive until they finish
        self._tasks: set[asyncio.Task[None]] = set()

    async def on_enter(self) -> None:
        """Runs once the agent is active in the session: listen, then speak first."""
        self.session.on("conversation_item_added", self._on_item_added)
        self.session.generate_reply(instructions=greeting_instructions(self._config))

    async def on_exit(self) -> None:
        self.session.off("conversation_item_added", self._on_item_added)

    async def llm_node(
        self,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        model_settings: ModelSettings,
    ) -> AsyncIterator[llm.ChatChunk | str | FlushSentinel]:
        """The default LLM step, minus sentences that narrate progress (narration.py).
        Only while questions are asked: in the closing, wrapping up is the point."""
        stream = Agent.default.llm_node(self, chat_ctx, tools, model_settings)
        if self.state.stage not in (Stage.CLOSING, Stage.ENDED):
            stream = drop_narration(stream)
        async for chunk in stream:
            yield chunk

    @function_tool
    async def next_question(self) -> str:
        """Move on to the next question of the interview.

        Call this once the candidate has answered the current question (and any
        follow-ups you chose to ask), when they ask to skip it, or in the intro
        when they say they're ready. Say only the acknowledgement your
        instructions give before calling it. Returns exactly what to ask next.
        """
        refusal = self.state.why_not_advance()
        if refusal is not None:
            logger.info("next_question refused at %s", self.state.describe())
            return refusal

        self.state.advance()
        await self._refresh_instructions()
        logger.info("interview moved to %s", self.state.describe())
        return next_question_result(self.state)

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
            task = asyncio.create_task(self._refresh_instructions())
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)

    async def _refresh_instructions(self) -> None:
        await self.update_instructions(build_instructions(self._config, self.state))
