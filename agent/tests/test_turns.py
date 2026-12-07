"""Turn-handling settings and the turn-decision log filter."""

from __future__ import annotations

import logging

import pytest
from livekit.agents import inference

from mockmate_agent.turns import (
    ENDPOINTING_MAX_DELAY,
    ENDPOINTING_MIN_DELAY,
    _EotPredictionFilter,
    log_turn_decisions,
    turn_handling,
)


def test_turn_handling_uses_the_local_detector_and_patient_endpointing() -> None:
    options = turn_handling()
    detector = options["turn_detection"]
    assert isinstance(detector, inference.TurnDetector)
    assert detector.model == "turn-detector-v1-mini"  # local, never LiveKit Cloud
    assert options["endpointing"] == {
        "mode": "dynamic",
        "min_delay": ENDPOINTING_MIN_DELAY,
        "max_delay": ENDPOINTING_MAX_DELAY,
    }
    # Longer than LiveKit's 0.5 s default, shorter than the "mid-thought" wait
    assert 0.5 < ENDPOINTING_MIN_DELAY < ENDPOINTING_MAX_DELAY
    assert options["interruption"] == {"mode": "vad"}


def test_each_session_gets_its_own_detector() -> None:
    assert turn_handling()["turn_detection"] is not turn_handling()["turn_detection"]


def record(level: int, msg: str) -> logging.LogRecord:
    return logging.LogRecord("livekit.agents", level, __file__, 1, msg, None, None)


def test_filter_promotes_eot_predictions_and_keeps_the_old_level_for_the_rest() -> None:
    f = _EotPredictionFilter(floor=logging.INFO)

    eot = record(logging.DEBUG, "eot prediction")
    assert f.filter(eot)
    assert (eot.levelno, eot.levelname) == (logging.INFO, "INFO")

    assert not f.filter(record(logging.DEBUG, "something chatty"))
    assert f.filter(record(logging.INFO, "normal info"))
    assert f.filter(record(logging.WARNING, "a warning"))


def test_filter_hides_nothing_when_debug_was_already_on() -> None:
    f = _EotPredictionFilter(floor=logging.DEBUG)
    assert f.filter(record(logging.DEBUG, "something chatty"))


def test_log_turn_decisions_installs_the_filter_once(monkeypatch: pytest.MonkeyPatch) -> None:
    lk_logger = logging.getLogger("livekit.agents")
    monkeypatch.setattr(lk_logger, "filters", [])
    monkeypatch.setattr(lk_logger, "level", logging.INFO)
    log_turn_decisions()
    log_turn_decisions()
    filters = [f for f in lk_logger.filters if isinstance(f, _EotPredictionFilter)]
    assert len(filters) == 1
    assert filters[0].floor == logging.INFO  # the level it had before
    assert lk_logger.level == logging.DEBUG


def test_the_voice_is_opus_fed_one_sentence_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    from livekit.agents import tts

    from mockmate_agent.speech import OPUS_SAMPLE_RATE, OpusTTS, interviewer_tts

    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key")
    voice = interviewer_tts("aura-2-neptune-en")
    assert isinstance(voice, tts.StreamAdapter)
    assert voice.capabilities.streaming  # the adapter streams; OpusTTS underneath doesn't
    assert isinstance(voice._wrapped_tts, OpusTTS)
    assert voice._wrapped_tts.model == "aura-2-neptune-en"
    assert voice.sample_rate == OPUS_SAMPLE_RATE
