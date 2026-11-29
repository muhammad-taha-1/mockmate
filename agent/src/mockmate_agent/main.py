"""Worker entrypoint. Run with: uv run python -m mockmate_agent.main dev

Placeholder until Phase 5, where this becomes a LiveKit AgentServer that is
explicitly dispatched (agent_name="interviewer") into interview rooms.
"""

import sys


def main() -> None:
    print("mockmate-agent: the LiveKit worker is built in Phase 5.", file=sys.stderr)


if __name__ == "__main__":
    main()
