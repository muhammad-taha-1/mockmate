"""Fails fast if the LiveKit Agents install or its plugins are broken."""


def test_livekit_agents_and_plugins_import() -> None:
    from livekit.agents import Agent, AgentServer, AgentSession  # noqa: F401
    from livekit.plugins import anthropic, deepgram, silero  # noqa: F401
