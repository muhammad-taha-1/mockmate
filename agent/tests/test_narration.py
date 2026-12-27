import asyncio
from collections.abc import AsyncIterator

import pytest
from livekit.agents import llm

from mockmate_agent.narration import drop_narration, is_narration, split_sentences

# Every one was said out loud: the first in a real interview, the rest in
# simulated ones (playground/simulate_interview.py)
NARRATION = [
    "That's the first question done, so we'll move on.",
    "Let's move on.",
    "Let's move on for now.",
    "I'll move us along.",
    "That's the end of this question, so let's move on.",
    "I'd like to move on, so I'll stop asking about the BullMQ settings there.",
    "That covers this question.",
    "I'll move on to the last question.",
    "That's the last question, so I'll wrap up this part.",
    "Let's wrap up this question there.",
    "I'll leave it there for this question.",
    "Those are all the follow-ups for this one, so let's move on.",
    "That's all the questions I have for today.",
    "That completes this section of the interview.",
]

KEEP = [
    "Okay, thanks.",
    "Got it.",
    "Thanks, that makes sense.",
    "I do, yes.",
    "Okay, let's begin.",
    # A question for the candidate always stays, whatever it mentions
    "Before we move on, what would you change about that setup today?",
    "How would you tell a cache miss problem from a slow query problem?",
]


@pytest.mark.parametrize("sentence", NARRATION)
def test_narration_is_caught(sentence: str) -> None:
    assert is_narration(sentence)


@pytest.mark.parametrize("sentence", KEEP)
def test_acknowledgements_and_questions_are_kept(sentence: str) -> None:
    assert not is_narration(sentence)


def test_split_keeps_spacing_and_the_unfinished_rest() -> None:
    assert split_sentences("Okay, thanks. Let's move on. How did you") == (
        ["Okay, thanks. ", "Let's move on. "],
        "How did you",
    )
    # "Node.js" has no space after the dot, so it doesn't end a sentence
    assert split_sentences("We used Node.js for it") == ([], "We used Node.js for it")


def _text(content: str) -> llm.ChatChunk:
    return llm.ChatChunk(id="c", delta=llm.ChoiceDelta(role="assistant", content=content))


def _tool_call() -> llm.ChatChunk:
    call = llm.FunctionToolCall(call_id="t1", name="next_question", arguments="{}")
    return llm.ChatChunk(id="c", delta=llm.ChoiceDelta(role="assistant", tool_calls=[call]))


async def _run(chunks: list[llm.ChatChunk | str]) -> list[llm.ChatChunk | str]:
    async def stream() -> AsyncIterator[llm.ChatChunk | str]:
        for chunk in chunks:
            yield chunk

    return [chunk async for chunk in drop_narration(stream())]


def test_stream_drops_narration_before_a_tool_call_and_keeps_the_call() -> None:
    # Streamed in pieces that cut across sentences, as the LLM sends them
    out = asyncio.run(
        _run(
            [
                _text("Okay, thanks. That's the first "),
                _text("question done, so we'll move on."),
                _tool_call(),
            ]
        )
    )
    texts = [c for c in out if isinstance(c, str)]
    calls = [c for c in out if isinstance(c, llm.ChatChunk)]
    assert "".join(texts) == "Okay, thanks. "
    assert len(calls) == 1 and calls[0].delta is not None
    assert calls[0].delta.tool_calls[0].name == "next_question"


def test_stream_passes_ordinary_replies_through_unchanged() -> None:
    reply = "Got it. When you moved to the back end, what was the biggest piece of work?"
    out = asyncio.run(_run([_text(reply[:20]), _text(reply[20:])]))
    assert "".join(c for c in out if isinstance(c, str)) == reply
