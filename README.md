# MockMate — AI Voice Interview Coach

Talk to an AI interviewer in your browser, then get a scored report with quotes from your own answers as evidence, speaking metrics (pace, filler words, answer length) and better example answers.

> Work in progress. See [`mockmate-voice-interview-spec.md`](mockmate-voice-interview-spec.md) for the full build plan.

## How it fits together

| Piece | Lives in | Job |
| --- | --- | --- |
| Next.js app | `web/` | UI, auth, database, LiveKit tokens, question planning, grading |
| Voice agent | `agent/` | Joins the interview room, listens (Deepgram STT), thinks (Claude), speaks (Deepgram TTS) |
| LiveKit server | Docker | Routes live audio between the browser and the agent over WebRTC |
| PostgreSQL | Docker | Single source of truth; only Next.js touches it |

## Local setup

Prerequisites: Node 22+, Docker Desktop, [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 for you).

```bash
npm run setup                          # install root, web and agent dependencies
cp web/.env.example web/.env.local     # then fill in the values
cp agent/.env.example agent/.env       # then fill in the values
npm run dev                            # Postgres + LiveKit (Docker), Next.js on :3000, voice agent
```

| Script | What it does |
| --- | --- |
| `npm run infra` / `infra:down` | Start / stop Postgres (port 5433) and the LiveKit dev server (port 7880) |
| `npm run dev:web` | Next.js dev server only |
| `npm run dev:agent` | Voice agent only, in dev mode |

## License

MIT
