"""Drops the interviewer's sentences that narrate the interview's progress.

When Haiku moves to the next question it speaks on its way into the tool
call, and what it says is often narration: "That's the first question done,
so we'll move on." (a real interview), "Let's move on.", "That covers this
question." A real interviewer just says "Okay, thanks." and asks.

Prompt rules only moved the problem around: every wording that mentioned
moving on primed it, and each fix brought back a different phrasing. So
code enforces it, the way state.py enforces the follow-up count: the LLM's
text is cut into sentences, and a sentence that narrates progress is
dropped before it's spoken or shown in the captions.

Only statements are dropped. A sentence with a "?" is a question for the
candidate, so a real follow-up ("Before we move on, what would you change?")
is never lost. The filter costs no time: the voice already waits for a whole
sentence before speaking it (speech.py), so holding text until a sentence
ends delays nothing.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterable, AsyncIterator

from livekit.agents import llm
from livekit.agents.types import FlushSentinel

NARRATION = re.compile(
    r"\bmov(e|es|ing)( us)? (on|along)\b"
    r"|\b(next|last|first|this|that) question\b"
    r"|\bfollow-?ups?\b"
    r"|\bthat covers\b"
    r"|\b(this|that|next) (section|part)\b"
    # Said just before the closing question, which opens with the same words
    r"|\ball (the|my) questions\b"
    r"|\bwrap(ping)? (up|this)\b"
    r"|\bleave it there\b",
    re.IGNORECASE,
)

# A sentence ends at . ! or ? followed by a space. "Node.js" and "p99." at the
# very end of the text don't split until more text (or the end) arrives.
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+")


def is_narration(sentence: str) -> bool:
    return "?" not in sentence and bool(NARRATION.search(sentence))


def split_sentences(buffer: str) -> tuple[list[str], str]:
    """The finished sentences (each with its trailing space), and the unfinished rest."""
    sentences, start = [], 0
    for match in _SENTENCE_END.finditer(buffer):
        sentences.append(buffer[start : match.end()])
        start = match.end()
    return sentences, buffer[start:]


def _without_text(chunk: llm.ChatChunk) -> llm.ChatChunk | None:
    """What's left of a chunk once its text is taken out, or None if nothing is."""
    delta = chunk.delta
    if delta is None:
        return chunk  # usage only
    if not delta.tool_calls and chunk.usage is None:
        return None
    return chunk.model_copy(update={"delta": delta.model_copy(update={"content": None})})


async def drop_narration(
    chunks: AsyncIterable[llm.ChatChunk | str | FlushSentinel],
) -> AsyncIterator[llm.ChatChunk | str | FlushSentinel]:
    """Pass the LLM stream through, holding text back one sentence at a time.

    Text comes out as plain strings, a sentence each, minus the narration.
    Tool calls and usage pass through as chunks without their text.
    """
    held = ""
    async for chunk in chunks:
        if isinstance(chunk, str):
            text, rest = chunk, None
        elif not isinstance(chunk, llm.ChatChunk):
            # A FlushSentinel ("speak what you have now"): release the held text first
            if held and not is_narration(held):
                yield held
            held = ""
            yield chunk
            continue
        else:
            text = (chunk.delta.content or "") if chunk.delta else ""
            rest = _without_text(chunk)

        if text:
            sentences, held = split_sentences(held + text)
            for sentence in sentences:
                if not is_narration(sentence):
                    yield sentence
        if rest is not None:
            # A tool call ends the text before it, finished sentence or not
            if held and rest.delta is not None and rest.delta.tool_calls:
                if not is_narration(held):
                    yield held
                held = ""
            yield rest

    if held and not is_narration(held):
        yield held
