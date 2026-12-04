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

import json
import logging
import os

from livekit.agents import AgentServer, AgentSession, JobContext, JobProcess, cli, inference
from livekit.agents.worker import ServerEnvOption
from livekit.plugins import deepgram, silero

from .config import load_env, load_settings
from .interviewer import Interviewer
from .llm import InterviewerLLM
from .models import JobMetadata
from .web_client import WebClient

load_env()

logger = logging.getLogger("mockmate.agent")

AGENT_NAME = "interviewer"  # must match AGENT_NAME in web/src/lib/livekit.ts
STT_MODEL = "nova-3"
TTS_VOICE = "aura-2-neptune-en"  # "professional, patient, polite"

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


server.setup_fnc = prewarm


@server.rtc_session(agent_name=AGENT_NAME)
async def interview(ctx: JobContext) -> None:
    # Check our own inputs first: bad metadata or an unreachable web app ends
    # the job here, with a clear log line, before anyone hears anything.
    meta = JobMetadata.model_validate(json.loads(ctx.job.metadata or "{}"))
    ctx.log_context_fields = {"session_id": meta.session_id}

    async with WebClient.from_settings(load_settings()) as web:
        config = await web.get_session(meta.session_id)
    logger.info("starting interview: %s %s, %s", config.level, config.role, config.type)

    session = AgentSession(
        vad=ctx.proc.userdata["vad"],
        stt=deepgram.STT(model=STT_MODEL),
        llm=InterviewerLLM(),
        tts=deepgram.TTS(model=TTS_VOICE),
        # Left to auto-select, both of these try LiveKit Cloud first and get a
        # 401 against our self-hosted server. Pin the local versions. Phase 6
        # tunes turn handling properly; this only keeps it off the cloud.
        turn_handling={
            # Is the candidate done talking, or just pausing? A small local model
            # reads the transcript so far and decides.
            "turn_detection": inference.TurnDetector(version="v1-mini"),
            # Did the candidate start talking over the interviewer? Plain VAD.
            "interruption": {"mode": "vad"},
        },
    )
    # Joins the room, subscribes to the candidate's mic and publishes the
    # interviewer's voice track. on_enter (the greeting) runs once it's live.
    await session.start(room=ctx.room, agent=Interviewer(config))


if __name__ == "__main__":
    # The classic CLI: `dev` (hot reload), `start`, `console`. LiveKit marks it
    # deprecated in favour of driving workers from their `lk` CLI, which this
    # project doesn't need yet.
    cli.run_app(server)
