"""The LiveKit worker. Run with: uv run python -m mockmate_agent.main dev

How a job reaches this file:

  1. The worker starts and registers with the LiveKit server as "interviewer".
     Registering with a name turns on *explicit dispatch*: LiveKit never
     sends it into a room on its own.
  2. The browser joins room interview_<id> with a token from the web app.
     The token's room configuration says "dispatch interviewer with
     {"sessionId": "<id>"}".
  3. LiveKit offers the job to a registered worker, which starts the
     `interview` entrypoint below in a separate process. One process per
     interview, so a crash in one never takes down another.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os

import anthropic
from livekit.agents import AgentServer, AgentSession, CloseEvent, JobContext, JobProcess, cli
from livekit.agents.worker import ServerEnvOption
from livekit.plugins import deepgram, silero

from .config import load_env, load_settings
from .interviewer import Interviewer
from .keyterms import base_keyterms, extract_keyterms, interview_keyterms
from .llm import InterviewerLLM
from .models import InterviewerNote, JobMetadata, SessionConfig
from .prompts import fallback_plan
from .speech import interviewer_tts
from .turns import log_turn_decisions, turn_handling
from .web_client import WebClient

load_env()

logger = logging.getLogger("mockmate.agent")

AGENT_NAME = "interviewer"  # must match AGENT_NAME in web/src/lib/livekit.ts
STT_MODEL = "nova-3"
TTS_VOICE = "aura-2-neptune-en"  # "professional, patient, polite"
# Keyterm extraction runs while the greeting plays. If Claude is slow, the
# interview goes on with the base keyterms rather than waiting.
KEYTERM_TIMEOUT_S = 10.0

server = AgentServer(
    # A job runs in its own process, and starting one costs ~9 s on Windows
    # (mostly importing the inference models). LiveKit keeps processes warm
    # so jobs skip that, but its dev mode keeps none, which left candidates
    # in silence for 10 s. Keep one warm in dev; production keeps LiveKit's
    # default of one per CPU core.
    num_idle_processes=ServerEnvOption(dev_default=1, prod_default=os.cpu_count() or 1),
)


def prewarm(proc: JobProcess) -> None:
    """
    Runs once per worker process, before it's handed any job. Loading the
    Silero VAD model (voice activity detection: is anyone talking right
    now?) takes a moment, so it's done here instead of while a candidate
    waits in the room.
    """
    proc.userdata["vad"] = silero.VAD.load()
    # Each job process configures its own logging, so install the filter here
    log_turn_decisions()


server.setup_fnc = prewarm


@server.rtc_session(agent_name=AGENT_NAME)
async def interview(ctx: JobContext) -> None:
    # Check our own inputs first: bad metadata or an unreachable web app ends
    # the job here, with a clear log line, before anyone hears anything.
    meta = JobMetadata.model_validate(json.loads(ctx.job.metadata or "{}"))
    ctx.log_context_fields = {"session_id": meta.session_id}

    # One client for the whole interview: it fetches the settings now and
    # sends the interviewer's notes later. Closed when the job shuts down.
    web = WebClient.from_settings(load_settings())
    try:
        config = await web.get_session(meta.session_id)
    except BaseException:
        await web.aclose()
        raise
    logger.info("starting interview: %s %s, %s", config.level, config.role, config.type)

    plan = config.question_plan
    if plan is None:
        # The token route writes the plan before anyone can join, so this
        # means something skipped it. Run a generic interview, not none.
        logger.warning("interview has no question plan, using the generic fallback")
        plan = fallback_plan(config)
    logger.info("question plan: %d questions", len(plan.questions))

    # Start reading the resume for keyterms now. It runs while the session
    # starts and the greeting plays, so it adds no wait for the candidate.
    keyterm_task = asyncio.create_task(_extract_keyterms(config))

    session = AgentSession(
        vad=ctx.proc.userdata["vad"],
        stt=deepgram.STT(
            model=STT_MODEL,
            language="en-US",
            # "Next.js", "$40k", "2019": formatted like written text
            smart_format=True,
            punctuate=True,
            # Keep "um" and "uh" in the transcript. The speech metrics in
            # Phase 11 count them, and the plugin's default could change.
            filler_words=True,
        ),
        llm=InterviewerLLM(),
        tts=interviewer_tts(TTS_VOICE),
        turn_handling=turn_handling(),
        # Known before any API call. The resume's terms are added below.
        stt_context_options={"keyterms": base_keyterms(config)},
    )

    @session.on("close")
    def _on_close(event: CloseEvent) -> None:
        # The candidate hung up, or the session failed. Leave the room now:
        # staying in the empty room until the server closes it ~20 s later
        # logs "data channel closed unexpectedly" errors. (Phase 10 saves the
        # interview here before leaving.)
        ctx.shutdown(reason=f"session closed: {event.reason.value}")

    async def send_note(note: InterviewerNote) -> None:
        await web.save_note(config.id, note)

    interviewer = Interviewer(config, plan, send_note=send_note)

    async def _flush_and_close() -> None:
        # Notes taken in the last seconds may still be on their way
        await interviewer.drain()
        await web.aclose()

    ctx.add_shutdown_callback(_flush_and_close)

    # Joins the room, subscribes to the candidate's mic and publishes the
    # interviewer's voice track. on_enter (the greeting) runs once it's live.
    await session.start(room=ctx.room, agent=interviewer)

    extracted = await keyterm_task
    if not extracted:
        logger.info("keyterms: base list only (no resume or job post terms)")
    else:
        keyterms = interview_keyterms(config, extracted)
        # Deepgram reconnects to apply a new list, and waits until the
        # candidate stops speaking to do it, so no words are cut off.
        session.update_options(keyterms=keyterms)
        logger.info("keyterms: %d total, from the resume/job post: %s", len(keyterms), extracted)


async def _extract_keyterms(config: SessionConfig) -> list[str]:
    """The resume and job post's terms, or [] if anything goes wrong. Never raises:
    keyterms make transcripts better, but the interview works without them."""
    try:
        async with anthropic.AsyncAnthropic(max_retries=1) as client:
            return await asyncio.wait_for(extract_keyterms(config, client), KEYTERM_TIMEOUT_S)
    except Exception:
        logger.warning("keyterm extraction failed, using the base keyterms only", exc_info=True)
        return []


if __name__ == "__main__":
    # The classic CLI: `dev` (hot reload), `start`, `console`. LiveKit marks it
    # deprecated in favour of driving workers from their `lk` CLI, which this
    # project doesn't need yet.
    cli.run_app(server)
