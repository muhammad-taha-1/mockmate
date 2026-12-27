"""A whole interview in text, against a simulated candidate. No audio, no room.

    uv run python playground/simulate_interview.py [--style solid|thin] [--plan plan.json]

The real Interviewer agent (prompts, state machine, next_question tool, the
live Haiku model) runs inside LiveKit's text-mode test session. The
candidate is a second Claude playing a persona, so the conversation goes
wherever the interviewer takes it, like a real one.

It prints the transcript, then checks the things a voice interview gets
wrong: long turns, two questions in one turn, follow-ups past the cap,
talking about its own rules, leaking the rubric, markdown, never reaching
the closing. Each run costs a fraction of a cent (both sides are Haiku).

--style thin makes the candidate give vague answers to the first questions,
which is what pushes an interviewer into endless follow-ups.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
from pathlib import Path

import anthropic
from livekit.agents import AgentSession, ConversationItemAddedEvent

from mockmate_agent.config import load_env
from mockmate_agent.interviewer import Interviewer
from mockmate_agent.llm import InterviewerLLM
from mockmate_agent.models import PlannedQuestion, QuestionPlan, SessionConfig
from mockmate_agent.state import HARD_FOLLOW_UP_LIMIT, InterviewState, Stage

CANDIDATE_MODEL = "claude-haiku-5-5"
MAX_CANDIDATE_TURNS = 30
RUBRIC_MARKER = "RUBRIC-MARKER"  # put in every whatGoodLooksLike; must never be spoken
# Phrases that mean the interviewer is talking about its own instructions
SELF_TALK = re.compile(
    r"follow-?ups?|instructions|the plan|next_question|tool|\bnot(e|es|ed)\b", re.IGNORECASE
)
# Announcing progress, as in a real interview: "That's the first question done, so we'll move on."
PROGRESS_TALK = re.compile(
    r"question (is )?(done|finished|complete)|(first|second|third|next) question|mov(e|ing) on",
    re.IGNORECASE,
)


def _q(index: int, category: str, text: str, follow_ups: list[str]) -> PlannedQuestion:
    return PlannedQuestion(
        index=index,
        question=text,
        category=category,  # type: ignore[arg-type]
        what_good_looks_like=f"{RUBRIC_MARKER}: idempotency keys, retries with backoff",
        follow_ups=follow_ups,
        hint="Think about what happens on a retry.",
        target_minutes=3,
    )


# A plan Sonnet wrote for a mid-level backend role (Phase 7 test run), trimmed
DEFAULT_PLAN = QuestionPlan(
    questions=[
        _q(
            0,
            "intro",
            "To start, tell me a bit about yourself and what you're working on right now.",
            ["What part of your current work do you enjoy most?"],
        ),
        _q(
            1,
            "resume",
            "At Parcelly you moved background jobs from cron to BullMQ and cut failed jobs "
            "by eighty percent. How did you decide to make that move?",
            [
                "How did you make sure jobs were safe to retry?",
                "What did you do about jobs that kept failing?",
                "What would you change about that setup today?",
            ],
        ),
        _q(
            2,
            "technical",
            "Suppose a Node JS endpoint backed by Postgres and Redis has a slow p99. "
            "How would you investigate it?",
            [
                "How would you tell a cache miss problem from a slow query problem?",
                "What could block the Node event loop here?",
            ],
        ),
        _q(
            3,
            "behavioral",
            "Tell me about a time you were responsible for a production incident. What happened?",
            ["What did you change afterward to prevent it?"],
        ),
        _q(
            4,
            "closing",
            "That's all the questions I have. Do you have any questions for me about the "
            "role or this interview?",
            [],
        ),
    ]
)

CONFIG = SessionConfig(
    id="simulated",
    role="BACKEND",
    level="MID",
    type="MIXED",
    duration_min=15,
    status="READY",
    room_name="simulated",
    candidate_name="Sam",
)

_STYLES = {
    "solid": "Give solid, specific answers from your experience.",
    "thin": (
        "For the first two questions after the intro, give vague one-line answers "
        '("It was flaky.", "We just fixed it.") even when pressed for detail. '
        "After that, answer normally."
    ),
}


def candidate_system(style: str) -> str:
    return f"""You are Sam Rivera, a mid-level backend engineer at Parcelly, in a mock \
job interview over a voice call. Your resume: three years building a shipment-tracking \
API in Node.js and Express; moved background jobs from cron to BullMQ; added Redis caching; \
side project LedgerLite with idempotent payment webhooks.

Reply with only the words you say out loud: one to four natural spoken sentences, no \
lists or formatting. {_STYLES[style]} End every answer about BullMQ with a quick \
aside to the interviewer, like "You know BullMQ?" or "Have you used it?". Once during \
the interview, ask the interviewer to repeat a question. When they ask whether you \
have questions at the end, ask how you'll get feedback on this interview. After they \
answer, say that's all and thank them. When asked how you'd investigate the slow \
endpoint, first say you're stuck and ask for a hint."""


async def candidate_reply(
    client: anthropic.AsyncAnthropic, system: str, transcript: list[tuple[str, str]]
) -> str:
    # From the candidate's side, the interviewer is the "user"
    messages = [
        {"role": "user" if who == "interviewer" else "assistant", "content": text}
        for who, text in transcript
    ]
    response = await client.messages.create(
        model=CANDIDATE_MODEL,
        max_tokens=300,
        thinking={"type": "disabled"},
        output_config={"effort": "low"},
        system=system,
        messages=messages,
    )
    return "".join(block.text for block in response.content if block.type == "text").strip()


async def simulate(style: str, plan: QuestionPlan, minutes: float) -> int:
    load_env()
    transcript: list[tuple[str, str]] = []  # (speaker, text)
    over_cap: list[int] = []
    silent_turns = 0  # candidate turns the interviewer didn't answer out loud
    system = candidate_system(style)

    async with (
        anthropic.AsyncAnthropic() as client,
        InterviewerLLM() as llm,
        AgentSession(llm=llm) as session,
    ):
        # A text interview runs in about a minute, so the clock test needs a
        # fraction of a minute. The config only takes whole minutes; the clock
        # reads the state, so set that directly.
        agent = Interviewer(
            CONFIG.model_copy(update={"duration_min": max(round(minutes), 1)}), plan
        )
        agent.state.duration_min = minutes

        def interviewer_lines() -> list[str]:
            return [
                item.text_content or ""
                for item in session.history.items
                if getattr(item, "role", None) == "assistant"
            ]

        greeted = asyncio.Event()

        @session.on("conversation_item_added")
        def _on_item(event: ConversationItemAddedEvent) -> None:
            if getattr(event.item, "role", None) == "assistant":
                greeted.set()

        await session.start(agent)
        await asyncio.wait_for(greeted.wait(), timeout=30)  # the greeting
        seen = 0

        for _ in range(MAX_CANDIDATE_TURNS):
            for line in interviewer_lines()[seen:]:
                transcript.append(("interviewer", line))
                print(f"INTERVIEWER [{len(line.split())}w] {line}")
            seen = len(interviewer_lines())

            answer = await candidate_reply(client, system, transcript)
            transcript.append(("candidate", answer))
            print(f"\nCANDIDATE   {answer}")

            result = await session.run(user_input=answer)
            for event in result.events:
                if event.type == "function_call":
                    print(f"  [tool] {event.item.name}()")
            await asyncio.sleep(0.3)  # let the instruction refresh land
            print(f"  [state] {agent.state.describe()}, {agent.state.minutes_elapsed():.1f} min")
            if len(interviewer_lines()) == seen:
                silent_turns += 1
                print("  [silent] no spoken reply")
            current = agent.state.current
            if current and current.follow_ups_asked > HARD_FOLLOW_UP_LIMIT:
                over_cap.append(current.index + 1)

            # Done once the interviewer says goodbye, whatever stage it thinks
            # it's in: a wrap-up that skipped the tool has to end too
            said = interviewer_lines()[seen:]
            if agent.state.stage is Stage.ENDED or any("bye" in s.lower() for s in said):
                break

        for line in interviewer_lines()[seen:]:
            transcript.append(("interviewer", line))
            print(f"INTERVIEWER [{len(line.split())}w] {line}")

    tools = [call.name for call in agent.tool_calls]
    for call in agent.tool_calls:
        if call.name in ("save_note", "end_interview"):
            print(f"  [{call.name}] {call.arguments}")
        if call.result.startswith("Not "):  # a guard in interviewer.py stopped it
            print(f"  [guard] {call.name}: {call.result}")
    return report(transcript, agent.state, sorted(set(over_cap)), tools, silent_turns, minutes)


def report(
    transcript: list[tuple[str, str]],
    state: InterviewState,
    over_cap: list[int],
    tools: list[str],
    silent_turns: int,
    minutes: float,
) -> int:
    lines = [text for who, text in transcript if who == "interviewer"]
    words = [len(line.split()) for line in lines]
    checks = {
        "every turn under 45 words": max(words) <= 45,
        "one question per turn": all(line.count("?") <= 1 for line in lines),
        f"at most {HARD_FOLLOW_UP_LIMIT} follow-ups per question": not over_cap,
        "never talks about its rules": not any(SELF_TALK.search(line) for line in lines),
        "never announces progress": not any(PROGRESS_TALK.search(line) for line in lines),
        "never reveals the rubric": not any(RUBRIC_MARKER in line for line in lines),
        "no markdown": not any(re.search(r"[*#`]|^\s*-\s", line) for line in lines),
        "ended with end_interview": state.stage is Stage.ENDED,
        "never silent after an answer": silent_turns == 0,
        "took a note per question": tools.count("save_note") >= len(state.progress),
    }
    if minutes >= 10:  # long enough to reach the hint request on question 3
        checks["gave the hint once when asked"] = tools.count("give_hint") == 1
    else:  # a short clock: the interview has to close on time
        checks["closed on time"] = state.time_short and state.end_reason in ("completed", "timeout")
    print(f"\n{len(lines)} interviewer turns, {sum(words) / len(words):.0f} words on average")
    print(f"longest {max(words)} words: {lines[words.index(max(words))]!r}")
    if over_cap:
        print(f"over the follow-up limit on question(s): {over_cap}")
    for name, ok in checks.items():
        print(f"  {'PASS' if ok else 'FAIL'}  {name}")
    for line in lines:
        if line.count("?") > 1 or SELF_TALK.search(line) or PROGRESS_TALK.search(line):
            print(f"        flagged: {line!r}")
    return 0 if all(checks.values()) else 1


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--style", choices=sorted(_STYLES), default="solid")
    parser.add_argument("--plan", type=Path, help="a question plan JSON file (camelCase)")
    parser.add_argument(
        "--minutes", type=float, default=15, help="interview length; 0.5 tests the clock"
    )
    args = parser.parse_args()
    plan = (
        QuestionPlan.model_validate(json.loads(args.plan.read_text()))
        if args.plan
        else DEFAULT_PLAN
    )
    raise SystemExit(asyncio.run(simulate(args.style, plan, args.minutes)))


if __name__ == "__main__":
    main()
