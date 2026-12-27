"""The hard limit on follow-ups: past it, code moves the interview on.

The instructions stop offering follow-ups after MAX_FOLLOW_UPS (2), but Haiku
sometimes keeps digging, above all when an answer is thin. In a real 10-minute
interview it asked four on one question, and the last question got a minute.

So at HARD_FOLLOW_UP_LIMIT (3) this filter takes over, on the sentences that
drop_narration (narration.py) lets through: a sentence that asks something is
dropped before it's spoken, and if the LLM didn't call next_question itself,
the call is added for it. Statements still pass ("Go on.", "Yes, exactly.").
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterable, AsyncIterator

from livekit.agents import llm
from livekit.agents.types import FlushSentinel

# Tools that decide what happens next, so there's no move to add after them
_DECIDES_NEXT = {"next_question", "give_hint", "end_interview"}


async def move_on_instead_of_asking(
    chunks: AsyncIterable[llm.ChatChunk | str | FlushSentinel], acknowledgement: str
) -> AsyncIterator[llm.ChatChunk | str | FlushSentinel]:
    """Drop questions from a reply; if one was dropped, call next_question.

    Expects whole sentences as strings, the way drop_narration yields them.
    `acknowledgement` is said if dropping the question left nothing to say.
    """
    spoke = dropped = decided = False
    async for chunk in chunks:
        if isinstance(chunk, str):
            if "?" in chunk:
                dropped = True
                continue
            spoke = spoke or bool(chunk.strip())
        elif isinstance(chunk, llm.ChatChunk) and chunk.delta:
            decided = decided or any(c.name in _DECIDES_NEXT for c in chunk.delta.tool_calls)
        yield chunk

    if dropped and not decided:
        if not spoke:
            yield acknowledgement
        call_id = f"limit_{uuid.uuid4().hex}"
        call = llm.FunctionToolCall(name="next_question", arguments="{}", call_id=call_id)
        yield llm.ChatChunk(id=call_id, delta=llm.ChoiceDelta(role="assistant", tool_calls=[call]))
