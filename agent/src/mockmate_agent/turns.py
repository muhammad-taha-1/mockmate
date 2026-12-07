"""When is the candidate done talking? The settings that decide it.

How LiveKit 1.9 ends a turn:

  1. VAD (Silero) notices the candidate went quiet.
  2. The turn detector looks at the last few seconds of *audio*: pitch,
     rhythm, how the sentence trailed off. It returns the probability that
     the candidate has finished, e.g. 0.9 after "...and that's why we chose
     Postgres." and 0.05 after "...the main reason was, um".
  3. That probability picks how long to keep waiting for more speech:
       probability >= threshold (about 0.25 for English)  ->  min_delay
       probability <  threshold ("unlikely to be done")   ->  max_delay
     If the candidate speaks again within that window, it's the same turn.
     If not, the turn is committed and the interviewer replies.

In the first real mock interview (2026-12-04), about 5 answers were split in
two. With the defaults (min 0.5 s, max 3.0 s), a thinking pause that the
detector rated "probably done" only bought half a second. LiveKit also warned
that Deepgram's final transcript sometimes arrived *after* the turn had been
committed, so its words became the start of a new turn.

The changes below trade a little reply speed for not cutting people off.
In an interview that's the right trade: a human interviewer leaves about a
second before answering, and a mid-thought interruption feels worse than a
short wait.
"""

from __future__ import annotations

import logging

from livekit.agents import TurnHandlingOptions, inference

# 1.0 s, not 0.8 s: in real interviews from this machine, Deepgram's final
# words often arrived 0.2-0.7 s after a 0.8 s wait had closed the turn, which
# split it in two (2026-12-07, agent/playground/RESULTS.md). 1.0 s catches
# about half of those for 0.2 s more before each reply.
ENDPOINTING_MIN_DELAY = 1.0
ENDPOINTING_MAX_DELAY = 3.5


def turn_handling() -> TurnHandlingOptions:
    """A fresh options dict for each AgentSession (the detector holds per-call state)."""
    return {
        # The local v1-mini model (it runs on this machine). Left on auto,
        # LiveKit picks the cloud v1 model, which returns 401 against our
        # self-hosted server.
        "turn_detection": inference.TurnDetector(version="v1-mini"),
        "endpointing": {
            # "dynamic" learns this candidate's pause length during the call.
            # It watches the gaps between the candidate's speech segments, and
            # the case "the interviewer started replying, then the candidate
            # kept talking", which means it cut in too early. min_delay rises
            # to cover pauses like those (never above max_delay, and never
            # below the floor set here).
            "mode": "dynamic",
            # The floor when the detector thinks the candidate is done: 0.5 s
            # was shorter than a thinking pause, and too tight for Deepgram's
            # final transcript to arrive before the turn closed.
            "min_delay": ENDPOINTING_MIN_DELAY,
            # The wait when the detector thinks the candidate is mid-thought
            "max_delay": ENDPOINTING_MAX_DELAY,
        },
        # Did the candidate start talking over the interviewer? Plain VAD;
        # the "adaptive" mode needs LiveKit Cloud. Phase 9 tunes the rest
        # (false interruptions, backchannels like "mm-hm").
        "interruption": {"mode": "vad"},
    }


class _EotPredictionFilter(logging.Filter):
    """
    Shows LiveKit's "eot prediction" debug line at INFO, and changes nothing else.

    One line per pause: the detector's probability, the threshold and the
    delay it chose. That's the data for tuning the numbers above from real
    interviews instead of guessing.

    To see a DEBUG line the logger must be open to DEBUG, which would also
    let through LiveKit's other debug lines (hundreds a minute). So the
    filter remembers the level the logger had before (`floor`) and keeps
    hiding everything below it, as before. In dev mode the floor is already
    DEBUG and every line shows.
    """

    def __init__(self, floor: int) -> None:
        super().__init__()
        self.floor = floor

    def filter(self, record: logging.LogRecord) -> bool:
        if record.msg == "eot prediction" and record.levelno < logging.INFO:
            record.levelno, record.levelname = logging.INFO, "INFO"
            return True
        return record.levelno >= self.floor


def log_turn_decisions() -> None:
    """Install the filter. Safe to call more than once (each process calls it)."""
    lk_logger = logging.getLogger("livekit.agents")
    if any(isinstance(f, _EotPredictionFilter) for f in lk_logger.filters):
        return
    lk_logger.addFilter(_EotPredictionFilter(floor=lk_logger.getEffectiveLevel()))
    lk_logger.setLevel(logging.DEBUG)
