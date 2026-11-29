# mockmate-agent

The Python voice agent. Built with [LiveKit Agents](https://docs.livekit.io/agents/), using uv.

```bash
uv sync                                         # install (uv fetches Python 3.12 if needed)
uv run python -m mockmate_agent.main dev        # run the worker in dev mode
uv run pytest                                   # tests
uv run ruff check . && uv run ruff format .     # lint + format
```

Copy `.env.example` to `.env` first.
