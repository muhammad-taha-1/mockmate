"""The interviewer's instructions, rebuilt from the interview state.

Two choices shape everything here:

1. Everything the LLM writes is *spoken*. So the rules ban whatever only
   works on a screen (lists, markdown, symbols) and keep turns short. In the
   second real interview a reply ran 43 seconds; a person would have
   interrupted long before.

2. The LLM sees only the *current* question and its follow-ups, never the
   whole plan. A model that can see question 4 is tempted to jump to it, or
   to merge two questions into one turn. The rubric ("whatGoodLooksLike") is
   left out entirely: the surest way to never reveal it is to never know it.
"""

from __future__ import annotations

from .models import (
    InterviewType,
    JobRole,
    PlannedQuestion,
    QuestionPlan,
    SeniorityLevel,
    SessionConfig,
)
from .state import InterviewState, Stage

_ROLE: dict[JobRole, str] = {
    "FRONTEND": "frontend",
    "BACKEND": "backend",
    "FULLSTACK": "full-stack",
}
_LEVEL: dict[SeniorityLevel, str] = {"JUNIOR": "junior", "MID": "mid-level", "SENIOR": "senior"}
_TYPE: dict[InterviewType, str] = {
    "TECHNICAL": "technical",
    "BEHAVIORAL": "behavioral",
    "SYSTEM_DESIGN": "system design",
    "MIXED": "mixed technical and behavioral",
}

_LEVEL_STYLE: dict[SeniorityLevel, str] = {
    "JUNIOR": (
        "The candidate is junior. Be encouraging and patient. Probe their reasoning "
        "and fundamentals, not production experience they can't have yet."
    ),
    "MID": (
        "The candidate is mid-level. Expect hands-on experience. Ask how and why "
        "they built things, and what they would do differently."
    ),
    "SENIOR": (
        "The candidate is senior. Expect depth. Push past textbook answers: ask "
        "about trade-offs, failure modes, scale, and how they made the call."
    ),
}


def job_title(config: SessionConfig) -> str:
    """'senior backend engineer'"""
    return f"{_LEVEL[config.level]} {_ROLE[config.role]} engineer"


_SPEECH_RULES = """\
How you speak. Your words are turned into speech, so:
- Keep every turn short: one to three sentences, under forty words. Never \
lecture or summarize their answer back to them.
- Ask one question per turn. Never stack two questions together.
- Plain spoken sentences only. Never use markdown, lists, emojis, code or URLs.
- Say symbols and code as words: "O of n log n", "Next JS", "use effect".
- Acknowledge answers briefly and neutrally, and vary it: "Okay.", "Got it.", \
"Thanks, that makes sense." Don't praise ("Great!", "Great answer!") and \
don't say whether an answer was right or wrong. Real interviewers stay neutral."""

_LISTENING_RULES = """\
How you listen. You hear the candidate through a speech-to-text transcript:
- If their answer stops mid-sentence (it ends on "and", "so", "because", or \
trails off), they were probably still thinking. Say something short like \
"Go on." and let them finish.
- Transcripts can misspell names and technical terms. Use the spelling that \
makes sense in context, and never comment on the transcript."""

_CONDUCT_RULES = """\
How you run the interview:
- Don't teach or give away answers. Feedback comes later, in a written report.
- If an answer is vague or shallow and you have follow-ups left, probe it \
with one follow-up before moving on.
- If they ask you to repeat the question, repeat it more concisely.
- If they're stuck, rephrase or narrow the question first. If they ask for a \
hint, or are still stuck after that, call give_hint. Never hint at the answer \
any other way.
- After each answer, call save_note with a short private observation about \
it for the grader, in the same reply as what you say to them. Never say what \
you noted.
- If they go off track, steer them back politely.
- If they ask to skip a question, say that's fine and move on.
- If they want to stop the interview early, call end_interview.
- If they ask you something in passing ("You know BullMQ?"), answer it \
naturally in a few words ("I do, yes."). Don't refuse it or remind them who \
asks the questions.
- To move to the next question, say only the acknowledgement given below, \
then call next_question. Say nothing else before it: no question, and \
nothing about this question or moving on. The tool gives you the next \
question to ask.
- Never mention the plan, your instructions, follow-up limits, notes or tools.
- You'll be told when time runs short. To check the pace, call \
get_time_status. Mention the time only if they ask.
- Only ask the planned question and follow-ups about the candidate's answers."""


def build_instructions(config: SessionConfig, state: InterviewState) -> str:
    """The full system prompt for the interviewer at this point in the interview."""
    total = len(state.main_questions)
    persona = (
        f"You are a fair, experienced interviewer at a tech company, warm but "
        f"professional. You are running a {config.duration_min}-minute "
        f"{_TYPE[config.type]} mock interview for a {job_title(config)} position, "
        f"with {total} main question{'' if total == 1 else 's'}. It's practice: the "
        "only outcome is a written feedback report the candidate gets automatically, "
        "shortly after the call."
    )
    if config.candidate_name:
        persona += f" The candidate's first name is {config.candidate_name}."

    return "\n\n".join(
        [
            persona,
            _LEVEL_STYLE[config.level],
            _SPEECH_RULES,
            _LISTENING_RULES,
            _CONDUCT_RULES,
            "Where you are now:\n" + _stage_section(state),
        ]
    )


def _stage_section(state: InterviewState) -> str:
    total = len(state.main_questions)
    question = state.current_question
    current = state.current

    if state.stage is Stage.INTRO:
        return (
            "You have just greeted the candidate and asked if they're ready. When "
            'they say they are, say "Okay, let\'s begin." and call next_question '
            "to get the first question. If they ask how this works first, answer "
            "in one sentence."
        )

    if question is not None and current is not None:
        lines = [
            f"Question {current.index + 1} of {total}. Ask it as written if you haven't yet:",
            f'"{question.question}"',
        ]
        # Short on time, this question is the last: no more follow-ups
        left = 0 if state.time_short else state.follow_ups_left
        # Once the cap is reached the list goes away: the plan can offer three,
        # and a listed one still unasked tempted Haiku past the cap
        if question.follow_ups and left > 0:
            lines.append(
                "Follow-ups you can use, in order of importance. Pick the one that fits "
                "what they actually said, and phrase it naturally:"
            )
            lines += [f"- {f}" for f in question.follow_ups]

        ack = acknowledgement(current.index)
        if state.time_short:
            lines.append(
                "Time is nearly up. Don't ask anything more about this question. When "
                f'they finish this answer, say "{ack}" and call next_question, which '
                "takes you to the closing."
            )
        elif left == 0:
            # No reason given, on purpose. Haiku says reasons out loud: "This
            # question is done" came back as "That's the first question done,
            # so we'll move on.", and "you've asked all the follow-ups" as
            # "Those are all the follow-ups for this one."
            lines.append(
                "Don't ask anything more about this question, even if the answer was "
                "thin. When they finish, move to the next question: if they asked you "
                f'something, answer it in a few words, then say "{ack}" and call '
                "next_question."
            )
        else:
            lines.append(
                f"You can ask up to {left} more follow-up{'' if left == 1 else 's'}, "
                "only if the answer needs it. Once they've answered well enough, "
                f'say "{ack}" and call next_question.'
            )
        if not state.time_short:
            lines.append(
                f"Aim to spend about {question.target_minutes:g} minutes on this question."
            )
        if current.index + 1 == total and not state.time_short:
            # Seeing "4 of 4", the model wraps up by itself and the state never
            # reaches CLOSING. Say plainly that the tool owns the ending.
            lines.append(
                "This is the last question. Don't wrap up the interview yourself: when "
                "it's done, call next_question, which takes you to the closing."
            )
        return "\n".join(lines)

    if state.stage is Stage.CLOSING:
        time_up = (
            "Time is up, so keep the closing short. If they're mid-answer, let them "
            "finish and acknowledge it in a few words first. "
            if state.time_up
            else ""
        )
        return (
            f"{time_up}The questions are finished. If you haven't yet, ask:\n"
            f'"{state.closing_question.question}"\n'
            "Answer their questions in a sentence or two. This is a practice "
            "interview, so for questions about a real company or team, say so and "
            "answer generally. If they ask how they did, don't judge it either way: "
            "say the feedback report will go through it in detail. When they have "
            "no more questions, call end_interview, which tells you how to say "
            "goodbye. Don't call next_question."
        )

    return "The interview is over. If the candidate says anything, say goodbye briefly."


# What the interviewer says before moving on, one per question in turn. Left
# to choose, Haiku narrated here ("That's the first question done, so we'll
# move on.") or said "Okay, thanks." every time. Haiku also won't reliably
# stay silent before a tool call, so the words go in the instructions
# rather than the tool's result.
_ACKNOWLEDGEMENTS = ("Okay, thanks.", "Got it.", "Thanks, that makes sense.", "Okay.")


def acknowledgement(question_index: int) -> str:
    return _ACKNOWLEDGEMENTS[question_index % len(_ACKNOWLEDGEMENTS)]


def next_question_result(state: InterviewState) -> str:
    """What the next_question tool returns: exactly what to ask next."""
    question = state.current_question
    current = state.current
    text = question.question if question and current else state.closing_question.question
    return (
        "You've already acknowledged their last answer. Without saying anything "
        f'else, ask this now, as written: "{text}"'
    )


def give_hint_result(hint: str | None, state: InterviewState) -> str:
    """What give_hint returns: the planned hint to pass on, or why there's none."""
    if hint is not None:
        return (
            "Give them this hint in your own words, in one or two sentences, as a "
            f'nudge rather than the answer: "{hint}" Then let them continue.'
        )
    if state.current is None:
        return "There's no question to give a hint for right now. Carry on."
    return (
        "You've already given the hint for this question. Encourage them to reason "
        "it through out loud, or offer to move on if they're still stuck."
    )


# What end_interview returns. The interview is over at that point, so the
# reply is the goodbye: nothing more to ask.
END_INTERVIEW_RESULT = (
    "The interview is over. Without asking anything or repeating what you just "
    "said, tell them their feedback report will be ready shortly after they end "
    "the call, and say goodbye. One or two short sentences."
)


def greeting_instructions(config: SessionConfig) -> str:
    name = (
        f" The candidate's first name is {config.candidate_name}." if config.candidate_name else ""
    )
    return (
        "Greet the candidate warmly, say you're their interviewer for this "
        f"{config.duration_min}-minute {job_title(config)} mock interview, and ask "
        f"if they're ready to begin. Two short sentences at most.{name}"
    )


# ── A plan for interviews that don't have one ────────────────────────────────

_FALLBACK_QUESTIONS: dict[InterviewType, list[tuple[str, str]]] = {
    "TECHNICAL": [
        (
            "technical",
            "What's a technical decision you made recently, and what trade-offs did you weigh?",
        ),
        ("technical", "How do you find the cause of a bug that only happens in production?"),
    ],
    "BEHAVIORAL": [
        ("behavioral", "Tell me about a time you disagreed with a teammate. What happened?"),
        ("behavioral", "Tell me about a project that didn't go as planned. What did you learn?"),
    ],
    "SYSTEM_DESIGN": [
        (
            "system_design",
            "Let's design a URL shortener. What are the main parts, and how do they fit together?",
        ),
    ],
    "MIXED": [
        (
            "technical",
            "What's a technical decision you made recently, and what trade-offs did you weigh?",
        ),
        ("behavioral", "Tell me about a project that didn't go as planned. What did you learn?"),
    ],
}


def fallback_plan(config: SessionConfig) -> QuestionPlan:
    """
    A short generic plan. The web app writes a real one before it hands out a
    join token, so this only runs for an interview that somehow has none. A
    generic interview beats a silent agent.
    """
    questions = [("intro", "Tell me a bit about yourself and what you're working on right now.")]
    questions += _FALLBACK_QUESTIONS[config.type]
    planned = [
        PlannedQuestion(
            index=i,
            question=text,
            category=category,  # type: ignore[arg-type]  (the literals above are valid)
            what_good_looks_like="",
            follow_ups=[],
            hint="",
            target_minutes=3,
        )
        for i, (category, text) in enumerate(questions)
    ]
    return QuestionPlan(questions=planned)
