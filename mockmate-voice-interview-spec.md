# MockMate — AI Voice Interview Coach — Project Specification

## Overview

MockMate is a real-time voice AI that runs mock job interviews. You pick a role, level and interview type (optionally paste a job description and upload your resume), then you **talk** to an AI interviewer through your browser microphone. It asks questions, listens, asks follow-ups, gives a hint if you get stuck, lets you interrupt it, keeps track of time, and wraps up like a real interviewer would. When the interview ends, you get a scored feedback report with per-question scores, quotes from your own answers as evidence, speaking metrics (pace, filler words, answer length) and better example answers.

This is the third project in the series:

| Project | AI Pattern |
|---|---|
| DocuMind | Reactive AI: RAG, embeddings, streaming chat, tool calling, vision |
| ResearchAgent | Autonomous AI: agent loop, planning, multi-agent, background jobs |
| **MockMate** | **Real-time voice AI: audio streaming, STT → LLM → TTS pipelines, turn-taking, latency, plus evals** |

## What You'll Learn

- **Python for AI**: the voice agent runs in Python (uv, async/await, type hints, Pydantic), next to a Next.js frontend. This makes it a real polyglot fullstack project.
- **The voice pipeline**: Speech-to-Text (STT) → LLM → Text-to-Speech (TTS), and why every stage has to stream
- **WebRTC**: how live audio actually travels between a browser and a server (rooms, tracks, participants)
- **Voice Activity Detection (VAD) and turn detection**: how the AI knows you've *finished* talking rather than just pausing
- **Interruptions (barge-in)**: stopping the AI mid-sentence when you start talking
- **Latency engineering**: measuring and cutting the gap between when you stop speaking and when the AI replies
- **Prompting for speech**: writing prompts for a voice instead of a chat window
- **Function calling in real time**: tools the interviewer calls mid-conversation without awkward silences
- **LLM-as-judge**: using an LLM to grade answers against a rubric, with structured output
- **Evals**: testing the grader itself with a golden dataset, consistency checks and hallucination checks, run in CI
- **Deterministic vs AI metrics**: knowing what code should measure (pace, filler words) versus what the LLM should judge (answer quality)
- **Service-to-service architecture**: a Python service and a Next.js app talking to each other securely
- **Deployment**: Dockerizing a Python agent, deploying both services, CI/CD with GitHub Actions

## Architecture at a Glance

```
┌──────────────────────┐        WebRTC audio         ┌──────────────────────┐
│  Browser (Next.js)   │ ◀─────────────────────────▶ │   LiveKit Server     │
│  - mic + speaker     │                             │  (media router)      │
│  - live captions     │                             └──────────┬───────────┘
│  - interview UI      │                                        │ WebRTC audio
└─────────┬────────────┘                                        ▼
          │ HTTPS                                    ┌──────────────────────┐
          ▼                                          │ Python Voice Agent   │
┌──────────────────────┐   internal API (secret)     │ (LiveKit Agents)     │
│ Next.js API routes   │ ◀─────────────────────────▶ │  VAD → STT → LLM     │
│ - auth, tokens       │                             │      → TTS           │
│ - sessions, reports  │                             │  + interviewer tools │
└─────────┬────────────┘                             └──────────┬───────────┘
          │ Prisma                                              │
          ▼                                          ┌──────────┴───────────┐
┌──────────────────────┐                             │ Deepgram (STT + TTS) │
│     PostgreSQL       │                             │ Claude API (LLM)     │
└──────────────────────┘                             └──────────────────────┘
```

**Who does what:**
- **Next.js** owns users, auth, the database, the UI, LiveKit access tokens and report generation.
- **LiveKit Server** is the media router. It moves audio between the browser and the agent over WebRTC.
- **The Python agent** joins the interview "room" like a participant. It hears you, thinks, and speaks back.
- **Deepgram** turns your speech into text (STT) and the interviewer's text into speech (TTS).
- **Claude** is the interviewer's brain during the interview, and the grader afterwards.
- **PostgreSQL** is the single source of truth. Only Next.js touches it; the agent goes through Next.js internal API routes.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend + API | Next.js 14+ (App Router), TypeScript |
| UI | Tailwind CSS + shadcn/ui, Lucide icons, Recharts for progress charts |
| Database | PostgreSQL + Prisma |
| Auth | NextAuth.js (reuse your setup) |
| Real-time media | LiveKit (self-hosted dev server in Docker locally, LiveKit Cloud free "Build" plan for deployment) |
| Frontend voice SDK | `livekit-client` + `@livekit/components-react` |
| Token generation | `livekit-server-sdk` (Node) |
| Voice agent | Python 3.11+, **LiveKit Agents** framework (`livekit-agents`) |
| Python tooling | `uv` (package manager), Pydantic, httpx, pytest, ruff |
| STT | Deepgram (Nova-3 streaming) via `livekit-plugins-deepgram` |
| TTS | Deepgram Aura via the same plugin (one API key for STT and TTS). Cartesia or ElevenLabs are optional upgrades. |
| VAD / turn detection | Silero VAD (`livekit-plugins-silero`) + LiveKit turn detector (`livekit-plugins-turn-detector`) |
| LLM (live interview) | Claude, fast model (Haiku tier) via `livekit-plugins-anthropic` |
| LLM (grading) | Claude, stronger model (Sonnet tier) via `@anthropic-ai/sdk` in Next.js |
| Resume parsing | `pdf-parse` (reuse from DocuMind) |
| Validation | Zod (TypeScript), Pydantic (Python) |
| CI | GitHub Actions |

> **IMPORTANT FOR CLAUDE CODE:** LiveKit Agents moves fast and its API changes between versions. The Python snippets in this spec are **illustrative**. Before writing any LiveKit code, check the current docs at https://docs.livekit.io/agents and follow the current API (class names, session options, event names, CLI commands). The same goes for Claude model IDs: use the current Haiku-tier and Sonnet-tier model names from https://docs.claude.com.

## Accounts & API Keys You Need

| Service | Why | Cost |
|---|---|---|
| Anthropic (console.anthropic.com) | Interviewer + grader | Pay as you go (you already have this) |
| Deepgram (deepgram.com) | STT + TTS | Free signup credit, then per-minute pricing |
| LiveKit Cloud (cloud.livekit.io) | Only needed for deployment (Phase 15). Use local Docker before that. | Free Build plan, no credit card |

## Environment Variables

**`web/.env.local`**
```env
DATABASE_URL="postgresql://mockmate:mockmate@localhost:5432/mockmate?schema=public"
NEXTAUTH_URL="http://localhost:3000"
NEXTAUTH_SECRET="..."
GITHUB_ID="..."
GITHUB_SECRET="..."

ANTHROPIC_API_KEY="sk-ant-..."

# LiveKit (local dev server values — the dev server uses devkey/secret)
LIVEKIT_URL="ws://localhost:7880"
NEXT_PUBLIC_LIVEKIT_URL="ws://localhost:7880"
LIVEKIT_API_KEY="devkey"
LIVEKIT_API_SECRET="secret"

# Shared secret between the Python agent and Next.js internal API
INTERNAL_API_SECRET="generate-a-long-random-string"
```

**`agent/.env`**
```env
LIVEKIT_URL="ws://localhost:7880"
LIVEKIT_API_KEY="devkey"
LIVEKIT_API_SECRET="secret"

ANTHROPIC_API_KEY="sk-ant-..."
DEEPGRAM_API_KEY="..."

WEB_API_URL="http://localhost:3000"
INTERNAL_API_SECRET="same-string-as-web"
```

## Repository Structure (monorepo)

```
mockmate/
├── docker-compose.yml          # postgres + livekit dev server
├── README.md
├── .github/workflows/
│   ├── web.yml                 # lint, typecheck, test the Next.js app
│   ├── agent.yml               # ruff + pytest for the Python agent
│   └── evals.yml               # grader evals (on prompt changes)
├── web/                        # Next.js app
│   ├── prisma/schema.prisma
│   ├── src/
│   │   ├── app/
│   │   │   ├── (auth)/login/page.tsx
│   │   │   ├── (dashboard)/
│   │   │   │   ├── layout.tsx
│   │   │   │   ├── page.tsx                      # dashboard + progress
│   │   │   │   ├── interviews/new/page.tsx       # setup form
│   │   │   │   ├── interviews/[id]/room/page.tsx # live interview
│   │   │   │   ├── interviews/[id]/report/page.tsx
│   │   │   │   └── interviews/[id]/debug/page.tsx # latency + cost view
│   │   │   └── api/
│   │   │       ├── auth/[...nextauth]/route.ts
│   │   │       ├── interviews/route.ts             # create + list
│   │   │       ├── interviews/[id]/route.ts        # get one
│   │   │       ├── interviews/[id]/token/route.ts  # LiveKit token
│   │   │       ├── interviews/[id]/report/route.ts # generate/get report
│   │   │       ├── resume/parse/route.ts
│   │   │       └── internal/                       # agent-only routes
│   │   │           └── sessions/[id]/
│   │   │               ├── route.ts                # GET config for agent
│   │   │               ├── turns/route.ts          # POST transcript turns
│   │   │               ├── notes/route.ts          # POST interviewer notes
│   │   │               ├── metrics/route.ts        # POST latency/cost metrics
│   │   │               └── complete/route.ts       # POST interview ended
│   │   ├── components/
│   │   │   ├── interview/  (SetupForm, Room, AgentVisualizer, LiveCaptions,
│   │   │   │                Timer, ControlBar, MicCheck)
│   │   │   ├── report/     (ScoreSummary, QuestionBreakdown, SpeechMetrics,
│   │   │   │                EvidenceQuote)
│   │   │   ├── dashboard/  (InterviewCard, ProgressChart)
│   │   │   └── ui/
│   │   ├── lib/
│   │   │   ├── prisma.ts
│   │   │   ├── auth.ts
│   │   │   ├── livekit.ts          # token helpers
│   │   │   ├── internal-auth.ts    # verifies INTERNAL_API_SECRET
│   │   │   ├── ai/
│   │   │   │   ├── anthropic.ts
│   │   │   │   ├── question-plan.ts  # generates the interview plan
│   │   │   │   ├── grader.ts         # LLM-as-judge
│   │   │   │   └── prompts.ts
│   │   │   ├── metrics/speech.ts     # WPM, filler words, etc. (pure functions)
│   │   │   └── schemas.ts            # Zod schemas shared across routes
│   │   └── types/
│   └── evals/
│       ├── golden/                   # hand-labelled transcripts (JSON)
│       ├── run-evals.ts
│       └── results/                  # gitignored eval run outputs
└── agent/                     # Python voice agent
    ├── pyproject.toml
    ├── Dockerfile
    ├── src/mockmate_agent/
    │   ├── main.py            # worker entrypoint
    │   ├── interviewer.py     # Agent class, instructions, tools
    │   ├── state.py           # interview state machine
    │   ├── web_client.py      # httpx client for Next.js internal API
    │   ├── models.py          # Pydantic models (config, plan, turns)
    │   ├── metrics.py         # latency/cost collection
    │   └── prompts.py
    ├── playground/            # Phase 2 from-scratch experiments
    │   ├── v1_batch.py
    │   └── v2_streaming.py
    └── tests/
```

---

## Phase 1: Project Setup

### Goal
Set up the monorepo, both apps and local infrastructure.

### Steps

1. Create the `mockmate/` folder with `web/` and `agent/` subfolders. Initialize git at the root.

2. **Web app:**
   ```bash
   cd web
   npx create-next-app@latest . --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"
   npm install prisma @prisma/client next-auth@4 @auth/prisma-adapter
   npm install @anthropic-ai/sdk zod pdf-parse
   npm install livekit-client @livekit/components-react @livekit/components-styles livekit-server-sdk
   npm install lucide-react date-fns recharts
   npx shadcn@latest init
   npx shadcn@latest add button card input textarea select badge dialog tabs progress skeleton toast tooltip separator scroll-area
   ```

3. **Agent (Python):**
   - Install `uv` (https://docs.astral.sh/uv/).
   - Inside `agent/`: `uv init --package`, set Python to 3.11+.
   - Add dependencies (check the LiveKit docs for the current recommended install line):
     ```bash
     uv add "livekit-agents" livekit-plugins-deepgram livekit-plugins-anthropic \
            livekit-plugins-silero livekit-plugins-turn-detector \
            httpx pydantic python-dotenv
     uv add --dev pytest pytest-asyncio ruff
     ```

4. **`docker-compose.yml`** at the root:
   ```yaml
   services:
     db:
       image: postgres:16
       environment:
         POSTGRES_USER: mockmate
         POSTGRES_PASSWORD: mockmate
         POSTGRES_DB: mockmate
       ports: ["5432:5432"]
       volumes: [pgdata:/var/lib/postgresql/data]
     livekit:
       image: livekit/livekit-server:latest
       command: --dev --bind 0.0.0.0
       ports:
         - "7880:7880"     # signaling
         - "7881:7881"     # WebRTC over TCP
         - "7882:7882/udp" # WebRTC over UDP
   volumes:
     pgdata:
   ```
   `--dev` mode uses the API key `devkey` and secret `secret`. Check the LiveKit self-hosting docs if the ports or flags have changed.

5. Create both `.env` files from the template above and add `.env.example` versions to git.

6. Add root scripts or a `Makefile`: `make dev` starts docker compose, the Next.js dev server and the agent in dev mode.

### Deliverable
`docker compose up` runs Postgres and LiveKit. The Next.js app runs on :3000 and the Python project installs cleanly with `uv sync`.

---

## Phase 2: Build a Voice Loop From Scratch (Learning Phase)

### Goal
Before using a framework, build a tiny voice assistant by hand in Python so you understand exactly what LiveKit Agents does for you later. This is the "build the agent loop yourself" phase of this project.

### Key Concept — The Voice Pipeline
Every voice AI is this loop:
```
mic audio → [VAD: is someone talking?] → [STT: audio → text]
         → [LLM: text → reply text] → [TTS: reply text → audio] → speaker
```
The total delay you feel is the sum of every stage. Humans expect a reply within roughly 500-800ms of finishing a sentence. If you wait for each stage to fully finish before starting the next, you'll be at 3-5 seconds, which feels broken. **Streaming every stage** (and overlapping them) is the core trick of voice AI.

### Python Crash Notes (for a TypeScript dev)
- `uv run script.py` runs inside the project's virtual environment, like `npx` for your local packages.
- `async def` / `await` works almost exactly like JS. `asyncio.run(main())` is the entry point, since there is no top-level await in scripts.
- Pydantic models are like Zod schemas that are also classes.
- Type hints (`def f(x: str) -> int:`) aren't enforced at runtime, but ruff/pyright will check them.

### Steps

1. **`playground/v1_batch.py`: push-to-talk, fully sequential.**
   - Press Enter to start recording from the mic (use `sounddevice`, added as a dev dependency) and Enter again to stop.
   - Send the WAV to Deepgram's pre-recorded STT endpoint and print the transcript.
   - Send the transcript to Claude (non-streaming) and print the reply.
   - Send the reply to Deepgram TTS (non-streaming) and play the audio.
   - **Time every stage** with `time.perf_counter()` and print a latency table:
     ```
     STT:    850ms
     LLM:   1400ms
     TTS:    900ms
     TOTAL: 3150ms  (from you stopping → first sound)
     ```

2. **`playground/v2_streaming.py`: streaming version.**
   - Stream mic audio to Deepgram's live WebSocket STT and use its end-of-speech signal instead of pressing Enter.
   - Stream Claude's reply token by token.
   - Split the streamed reply into sentences and send **each sentence to TTS as soon as it's complete**, so audio starts playing before the LLM has finished.
   - Measure **time to first audio** again and compare it with v1. Write the two tables into `playground/RESULTS.md`.

3. Try to break it: talk while it's speaking (no interruption support, so it talks over you), pause mid-sentence (it may cut you off too early), stay silent. Write down what goes wrong. Those are exactly the problems Phases 6 and 9 solve with real tools.

### Deliverable
Two working scripts and a `RESULTS.md` showing the latency difference between batch and streaming, plus a list of the problems you hit. You now understand the pipeline LiveKit will run for you.

---

## Phase 3: Database Schema & Auth

### Goal
Model interviews, transcripts, notes, reports and metrics. Set up auth.

### Steps

1. **`web/prisma/schema.prisma`** (auth models identical to your previous projects; add `interviews InterviewSession[]` on `User`):
   ```prisma
   model InterviewSession {
     id             String          @id @default(cuid())
     userId         String
     user           User            @relation(fields: [userId], references: [id], onDelete: Cascade)
     role           JobRole                     // FRONTEND, BACKEND, FULLSTACK
     level          SeniorityLevel              // JUNIOR, MID, SENIOR
     type           InterviewType               // TECHNICAL, BEHAVIORAL, SYSTEM_DESIGN, MIXED
     durationMin    Int             @default(15)
     jobDescription String?         @db.Text
     resumeText     String?         @db.Text
     questionPlan   Json?                       // generated before the interview (Phase 7)
     status         SessionStatus   @default(CREATED)
     roomName       String          @unique     // "interview_<id>"
     startedAt      DateTime?
     endedAt        DateTime?
     endReason      String?                     // "completed", "user_ended", "timeout", "error"
     turns          Turn[]
     notes          InterviewerNote[]
     metrics        TurnMetric[]
     report         Report?
     createdAt      DateTime        @default(now())
     updatedAt      DateTime        @updatedAt
     @@index([userId])
   }

   enum JobRole { FRONTEND BACKEND FULLSTACK }
   enum SeniorityLevel { JUNIOR MID SENIOR }
   enum InterviewType { TECHNICAL BEHAVIORAL SYSTEM_DESIGN MIXED }
   enum SessionStatus { CREATED READY IN_PROGRESS COMPLETED GRADING GRADED ERROR }

   model Turn {
     id            String           @id @default(cuid())
     sessionId     String
     session       InterviewSession @relation(fields: [sessionId], references: [id], onDelete: Cascade)
     index         Int                          // order in the conversation
     speaker       Speaker
     text          String           @db.Text
     questionIndex Int?                         // which planned question this belongs to
     startedAt     DateTime
     endedAt       DateTime
     interrupted   Boolean          @default(false) // agent was cut off mid-speech
     createdAt     DateTime         @default(now())
     @@unique([sessionId, index])
     @@index([sessionId])
   }

   enum Speaker { INTERVIEWER CANDIDATE }

   model InterviewerNote {
     id            String           @id @default(cuid())
     sessionId     String
     session       InterviewSession @relation(fields: [sessionId], references: [id], onDelete: Cascade)
     questionIndex Int
     note          String           @db.Text    // "Strong on caching, vague on invalidation"
     hintGiven     Boolean          @default(false)
     createdAt     DateTime         @default(now())
     @@index([sessionId])
   }

   model Report {
     id             String           @id @default(cuid())
     sessionId      String           @unique
     session        InterviewSession @relation(fields: [sessionId], references: [id], onDelete: Cascade)
     overallScore   Float                       // 0-100
     summary        String           @db.Text
     strengths      Json                        // string[]
     improvements   Json                        // string[]
     questionScores Json                        // QuestionScore[] (see Phase 11)
     speechMetrics  Json                        // computed by code, not the LLM
     graderModel    String
     graderPromptVersion String                 // so you can compare report versions
     inputTokens    Int
     outputTokens   Int
     createdAt      DateTime         @default(now())
   }

   model TurnMetric {
     id               String           @id @default(cuid())
     sessionId        String
     session          InterviewSession @relation(fields: [sessionId], references: [id], onDelete: Cascade)
     turnIndex        Int
     eouDelayMs       Float?   // end-of-utterance: you stop talking → turn confirmed
     sttDelayMs       Float?   // final transcript delay
     llmTtftMs        Float?   // LLM time to first token
     ttsTtfbMs        Float?   // TTS time to first audio byte
     totalLatencyMs   Float?   // what you actually feel
     llmInputTokens   Int?
     llmOutputTokens  Int?
     sttAudioSeconds  Float?
     ttsCharacters    Int?
     createdAt        DateTime @default(now())
     @@index([sessionId])
   }
   ```

2. Run `npx prisma migrate dev --name init`.

3. Set up NextAuth with GitHub, the login page, middleware protecting `(dashboard)` routes and `SessionProvider`. Reuse your previous setup; this should be quick.

4. Create `lib/internal-auth.ts`: a helper that checks the `x-internal-secret` header against `INTERNAL_API_SECRET` using a constant-time comparison (`crypto.timingSafeEqual`). Every `/api/internal/*` route must call it and return 401 otherwise. Also exclude `/api/internal/*` from the NextAuth middleware, since the agent has no user session.

### Deliverable
Schema migrated, auth working, internal-route protection helper in place.

---

## Phase 4: Interview Setup UI & Dashboard

### Goal
Let users configure an interview and see their past sessions.

### Design Direction
Calm and focused, like a quiet interview room rather than a flashy dashboard. Soft neutral background, one accent color, generous spacing, large readable type. The live room (Phase 5) should feel like a video call with the camera off: a centered visualizer showing the interviewer's voice, captions below, minimal controls at the bottom.

### Steps

1. **Dashboard (`(dashboard)/page.tsx`):**
   - "Start a mock interview" call-to-action
   - List of past interviews: role, level, type, date, duration, overall score badge (if graded), status
   - Empty state: "Your first mock interview takes 15 minutes. You'll get a scored report at the end."

2. **Setup form (`interviews/new/page.tsx`):**
   - Role (Frontend / Backend / Fullstack), Level (Junior / Mid / Senior)
   - Type (Technical / Behavioral / System Design / Mixed)
   - Duration (10 / 15 / 20 / 30 minutes)
   - Optional job description textarea ("Paste the job post to get tailored questions")
   - Optional resume PDF upload, parsed server-side with `pdf-parse` via `/api/resume/parse`. Store the extracted text only, not the file, and cap it at around 15k characters.
   - Submit → `POST /api/interviews` (validated with Zod) → creates a session with `roomName = "interview_<id>"` → redirects to a **pre-interview screen**.

3. **Pre-interview screen (top of the room page, before connecting):**
   - `MicCheck` component: asks for mic permission, shows a live input level meter (Web Audio API `AnalyserNode`), lets you pick an input device
   - Short tips: "Use headphones to avoid echo. Speak naturally. You can interrupt the interviewer."
   - "Start interview" button (connecting happens in Phase 5)

4. **API routes:**
   - `POST /api/interviews`: create
   - `GET /api/interviews`: list the user's sessions
   - `GET /api/interviews/[id]`: one session (ownership-checked)

### Deliverable
You can create and list interviews, and the mic check works. Nothing talks yet.

---

## Phase 5: LiveKit Integration — Connect the Browser and the Agent

### Goal
Get audio flowing: the browser joins a LiveKit room, the Python agent gets dispatched into the same room, and it says hello.

### Key Concept — Rooms, Participants, Tracks
LiveKit thinks like a video call. A **room** is the call. The browser user and the AI agent are both **participants**. Each one publishes **tracks** (your mic audio, the agent's voice audio). LiveKit's server routes the tracks between them over WebRTC, which handles network jitter, packet loss and echo far better than raw WebSockets. That's why voice products use it instead of the WebSocket approach from Phase 2.

### Key Concept — Agent Dispatch
The Python agent runs as a long-lived **worker** that registers with the LiveKit server. When a room needs an interviewer, LiveKit **dispatches a job** to the worker, which joins that room. Use **explicit dispatch with an agent name** (for example `"interviewer"`) so the agent only joins interview rooms, and pass the session ID as dispatch metadata.

### Steps

1. **Token route (`api/interviews/[id]/token/route.ts`):**
   - Check the user owns the session and its status is `CREATED` or `READY`.
   - Create an `AccessToken` with `livekit-server-sdk` with identity = user ID, grants `roomJoin` for `session.roomName`, `canPublish`, `canSubscribe`, and a short TTL (about 15 minutes before the interview starts).
   - Attach a room configuration that **dispatches the agent named `interviewer`** with metadata `{ "sessionId": "<id>" }`. Check the current `livekit-server-sdk` docs for the exact API (`RoomConfiguration` / `RoomAgentDispatch`).
   - Return `{ token, url: NEXT_PUBLIC_LIVEKIT_URL }`.

2. **Room page (`interviews/[id]/room/page.tsx`):**
   - After "Start interview", fetch the token and render `<LiveKitRoom>` (or the current equivalent from `@livekit/components-react`) with `audio={true}` and `video={false}`.
   - Use the voice assistant hook (`useVoiceAssistant` or the current equivalent) to get the agent's **state** (`connecting`, `listening`, `thinking`, `speaking`) and its audio track.
   - `AgentVisualizer`: a bar or orb visualizer driven by the agent's audio track (LiveKit ships a `BarVisualizer`). Show the state as a label: "Listening…", "Thinking…".
   - `ControlBar`: mute/unmute, end interview.
   - Include `<RoomAudioRenderer />` so you can actually hear the agent.

3. **Internal API, first route: `GET /api/internal/sessions/[id]`** returns the session config (role, level, type, duration, JD, resume text, question plan) for the agent.

4. **Python agent `main.py` (illustrative; follow the current LiveKit docs):**
   ```python
   # Pseudocode shape of a LiveKit Agents worker
   async def entrypoint(ctx: JobContext):
       meta = json.loads(ctx.job.metadata)          # {"sessionId": "..."}
       config = await web_client.get_session(meta["sessionId"])
       await ctx.connect()

       session = AgentSession(
           stt=deepgram.STT(model="nova-3"),
           llm=anthropic.LLM(model="<current Haiku-tier model>"),
           tts=deepgram.TTS(model="<an Aura voice>"),
           vad=silero.VAD.load(),
       )
       await session.start(room=ctx.room, agent=HelloAgent(config))
       await session.generate_reply(
           instructions="Greet the candidate by saying you're their interviewer today, then stop."
       )

   if __name__ == "__main__":
       # register as the explicitly-dispatched agent named "interviewer"
       cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint, agent_name="interviewer"))
   ```

5. **`web_client.py`:** a small `httpx.AsyncClient` wrapper that sends the `x-internal-secret` header, uses a 5-second timeout and retries twice on network errors. Parse every response into Pydantic models (`models.py`) so bad data fails loudly.

6. Run the agent in dev mode (for example `uv run python -m mockmate_agent.main dev`), start an interview in the browser and hear the greeting.

### Deliverable
Clicking "Start interview" connects you to a room, the agent joins, greets you out loud, and the visualizer reacts to its voice.

---

## Phase 6: The Live Voice Pipeline

### Goal
Turn the greeting bot into a real two-way conversation with proper turn detection and live captions.

### Key Concept — VAD vs Turn Detection
- **VAD (Voice Activity Detection)** answers "is there speech in this audio right now?" It's fast and dumb: a 600ms pause looks the same as you being done.
- **Turn detection** answers "has the person *finished their thought*?" LiveKit's turn detector is a small language model that looks at the transcript. "So the main reason I chose Postgres was…" plus a pause means *not* done. "…and that's why I chose Postgres." plus a pause means done.
- Interview answers are full of thinking pauses, so turn detection matters a lot here. Without it, the interviewer will keep cutting you off.

### Steps

1. Add the **turn detector** to the `AgentSession` (download its model files with the agent CLI's download command, see the docs). Use the English model.

2. Configure Deepgram STT for interviews:
   - Nova-3, English
   - Enable `smart_format` and punctuation
   - **Enable filler words** (Deepgram can keep "um"/"uh" in transcripts). You'll need them for speech metrics in Phase 11, since STT models often drop fillers by default.
   - Add **keyterms / keywords** for tech vocabulary (React, Next.js, PostgreSQL, Kubernetes, Redis, GraphQL, TypeScript, etc.), plus terms pulled from the JD, so jargon is transcribed correctly.

3. Pick a calm, professional Aura voice and keep it consistent.

4. **Live captions in the UI (`LiveCaptions`):**
   - LiveKit Agents publishes transcriptions of both the user and the agent to the room. Use the current transcription hook/text-stream API in `@livekit/components-react` to read them.
   - Show the last 2-3 lines like video-call captions. Interim (not yet final) user text appears greyed out and turns solid when final.
   - Add a toggle to hide captions (realistic interview mode).

5. Temporary instructions for this phase: "You are a friendly interviewer. Ask the candidate to introduce themselves, then ask one follow-up question about what they said." Have a 3-4 turn conversation and confirm it doesn't cut you off during natural pauses.

6. Compare the experience with your Phase 2 scripts and note what improved.

### Deliverable
A natural back-and-forth voice conversation with live captions that waits for you to finish your thought.

---

## Phase 7: The Interviewer's Brain — Question Plan & Speech Prompting

### Goal
Make it a real interviewer: a planned set of questions tailored to the role, level, JD and resume, delivered with spoken-language prompting.

### Key Concept — Prompting for Voice Is Different
Everything the LLM writes gets **spoken**. So:
- No markdown, bullet points, code blocks, emojis or URLs. TTS will read "asterisk asterisk" or stumble.
- Short sentences, and **one question at a time**. A chatbot can ask three questions in a list; a speaker can't.
- Spell out things that are awkward to read aloud ("O of n log n", "Next J S" or "Next dot J S"), or test how the TTS voice handles them.
- Keep turns short. Long monologues feel unnatural and make interruptions more likely.
- Use natural acknowledgements ("Got it.", "Okay, interesting.") but don't overpraise. Real interviewers stay neutral.

### Steps

1. **Question plan generation (Next.js, `lib/ai/question-plan.ts`):** when the user clicks "Start interview" (before the token is issued), call Claude with **tool use / structured output** to produce a plan validated with Zod:
   ```ts
   const QuestionPlan = z.object({
     questions: z.array(z.object({
       index: z.number(),
       question: z.string(),            // as it should be spoken
       category: z.enum(["intro", "technical", "behavioral", "system_design", "resume", "closing"]),
       whatGoodLooksLike: z.string(),   // rubric notes for the grader (never spoken)
       followUps: z.array(z.string()),  // 1-3 candidate follow-ups
       hint: z.string(),                // a gentle nudge if the candidate is stuck
       targetMinutes: z.number(),
     })),
   });
   ```
   - Fit the number of questions to `durationMin` (a 15-minute interview might be intro + 4 questions + closing).
   - If a JD is provided, at least half the technical questions should target its skills.
   - If a resume is provided, include 1-2 questions about specific projects on it (for example, "In your DocuMind project, how did you decide on chunk size?").
   - Save the plan to `session.questionPlan` and set the status to `READY`.

2. **Interview state machine (`agent/state.py`):**
   ```
   INTRO → QUESTION(i) → FOLLOW_UP(i) (0-2 times) → QUESTION(i+1) → … → CLOSING → ENDED
   ```
   Track: current question index, follow-ups asked for this question, whether a hint was given, start time, time spent per question. The LLM decides *what to say*; **code** owns *where we are* in the interview. Don't rely on the LLM to remember which question it's on.

3. **Interviewer instructions (`agent/prompts.py`):** build them dynamically from the config and current state:
   - Persona: a fair, experienced interviewer at a tech company, warm but professional
   - Role, level and interview type, so a junior gets gentler depth and a senior gets probed on trade-offs
   - The **current question and its follow-ups only**, not the whole plan, to reduce the temptation to skip ahead
   - Rules: one question at a time; don't give away answers; don't teach during the interview (feedback comes in the report); if the answer is shallow, ask one probing follow-up; if the candidate goes off-track, steer back politely
   - All the speech rules from the Key Concept above
   - **Never** reveal `whatGoodLooksLike`

4. Update the instructions as the state changes. Check the docs for how to update an agent's instructions or chat context mid-session (or use a handoff to a fresh Agent per stage if that's cleaner in the current API).

### Deliverable
A coherent, tailored interview that follows a plan, asks follow-ups, and sounds natural when spoken.

---

## Phase 8: Interviewer Tools — Function Calling Mid-Conversation

### Goal
Give the interviewer tools to drive the interview: move between questions, take notes, give hints and end the interview.

### Key Concept — Tool Calls in Voice
In DocuMind, a tool call that took 2 seconds was fine because a spinner showed. In voice, 2 seconds of **silence** feels like the call dropped. So:
- Keep tools **fast**. Write to memory first and send to the database in the background.
- For anything slow, let the agent **say something first** ("Let me note that down…").
- Tool results go back to the LLM, which then speaks. Design results so the next spoken line is obvious.

### Steps

1. Define tools on the interviewer Agent class (with the `@function_tool` decorator or the current equivalent):
   - **`next_question()`**: advances the state machine and returns the next question text (or `"CLOSING"` if none are left). The instructions say to call it when the current answer plus follow-ups is complete.
   - **`save_note(note: str, signal: "strong" | "mixed" | "weak")`**: a private observation about the current answer. Notes help the grader later and are never spoken. Send them to `POST /api/internal/sessions/[id]/notes` in a background task (`asyncio.create_task`) so the conversation doesn't wait.
   - **`give_hint()`**: returns the planned hint and marks `hintGiven` for this question (the report mentions it). Only allowed once per question, which the code enforces.
   - **`get_time_status()`**: returns minutes elapsed and remaining and whether you're over the target for this question.
   - **`end_interview(reason: str)`**: transitions to CLOSING. The agent thanks the candidate and says the report is being prepared, and the code then ends the session (Phase 10).

2. **Time management in code, not just prompts:** a background timer in the agent:
   - At about 80% of the duration, inject an instruction: "Time is almost up; move to the final question after this answer."
   - At 100%, force the CLOSING stage at the next turn boundary.
   - Never cut the candidate off mid-answer.

3. Log every tool call (name, args, duration) for the Phase 13 debug view.

4. Test: ask "can I get a hint?", give a deliberately shallow answer (it should follow up), and let time run out (it should wrap up gracefully).

### Deliverable
An interviewer that moves through the plan on its own, takes private notes, gives hints on request, watches the clock and ends cleanly.

---

## Phase 9: Interruptions, Silence & Real-World Edge Cases

### Goal
Handle the messy reality of spoken conversation.

### Key Concept — Barge-in
When you start speaking while the AI is talking, it must **stop immediately**, throw away the rest of its planned sentence, and listen. The chat history must also record only what was *actually said* before the interruption. Otherwise the LLM thinks you heard things you didn't. LiveKit Agents handles truncating the history; your job is to configure it well and record the interruption.

### Steps

1. **Interruptions:**
   - Keep interruptions enabled, and set a minimum speech duration (around 0.5s) so a cough or "mm-hm" doesn't stop the agent.
   - Mark interrupted interviewer turns (`interrupted: true`) when saving transcripts (Phase 10).
   - Test: interrupt mid-question with "sorry, can you repeat that?" It should stop and repeat the question more concisely.

2. **Backchannels:** short "mm-hm", "right", "yeah" while the agent is speaking shouldn't count as a new turn or an interruption. Check whether the current LiveKit version has a setting for this. If not, add a small filter: ignore user turns under about 3 words that are pure acknowledgements while the agent is speaking.

3. **Silence handling:**
   - Candidate silent for about 8 seconds after a question → the agent gently checks in ("Take your time. Would you like me to rephrase the question?")
   - Silent for about 30 seconds → offer the hint or the option to skip
   - Use the framework's user-away / user-state events if available, otherwise your own timer reset on speech.

4. **"Let me think" handling:** if the candidate says "let me think about that" or "give me a second", the agent should say something brief like "Sure, take your time" and then wait **without** treating the following pause as the end of the answer. Implement this as a rule in the instructions plus a longer end-of-turn delay for the next turn.

5. **Connection problems:**
   - The browser shows a "Reconnecting…" banner on LiveKit connection state changes.
   - If the candidate drops for more than about 60 seconds, the agent ends the session with `endReason = "disconnected"` and whatever was recorded is still graded.
   - If the agent crashes, the UI shows an error state and the session is marked `ERROR`. Offer "restart from current question" as a stretch goal.

6. **Echo:** test with laptop speakers (not headphones). WebRTC echo cancellation should stop the agent hearing itself. If it doesn't, document it and keep "use headphones" in the pre-interview tips.

### Deliverable
The interviewer handles interruptions, backchannels, silence, thinking pauses and disconnects gracefully. Write a short `docs/edge-cases.md` with what you tested and how each case behaves.

---

## Phase 10: Transcripts & Session Lifecycle

### Goal
Save a clean, timestamped transcript and manage the session status from start to finish.

### Steps

1. **Collect turns in the agent:** listen for the session's conversation/transcription events (check the docs for current event names, such as a "conversation item added" event). For each **final** user or agent message, record speaker, text, start/end timestamps, current `questionIndex` and the interrupted flag.

2. **Send turns to Next.js** with `POST /api/internal/sessions/[id]/turns`:
   - Buffer in memory and flush every few turns plus at the end (fewer requests, and resilient to brief network errors)
   - Use idempotency: `@@unique([sessionId, index])` plus an upsert, so retries don't duplicate turns

3. **Lifecycle:**
   - Agent joins → `POST …/complete`-style status update or a dedicated "started" call → `IN_PROGRESS`, `startedAt`
   - Interview ends (via `end_interview`, user clicks End, timeout or disconnect) → flush remaining turns and metrics → `POST /api/internal/sessions/[id]/complete` with `endReason` → status `COMPLETED`, `endedAt`
   - Then the agent leaves the room / closes the session.
   - The `complete` route **kicks off grading** (Phase 11) without blocking the agent's request. Use a fire-and-forget call to the report route, or `waitUntil`/`after()` if your Next.js version supports it.

4. **User clicks "End interview" in the UI:** send a data message or RPC to the agent (LiveKit supports both; check the docs) so the agent wraps up politely in one sentence before disconnecting, rather than the audio just cutting off.

5. **Transcript view:** on the report page, a "Transcript" tab shows the conversation as chat bubbles with timestamps. Mark interrupted turns with a small icon and show question boundaries as dividers.

### Deliverable
Every interview produces a complete, ordered, timestamped transcript in the database, and the session status moves correctly through the lifecycle however the interview ends.

---

## Phase 11: The Feedback Report — LLM-as-Judge + Deterministic Metrics

### Goal
Generate a genuinely useful, evidence-backed report.

### Key Concept — What Code Measures vs What the LLM Judges
- **Code measures** things that have a correct numeric answer: words per minute, filler-word count, answer length, how long you took to start answering, talk-time ratio. Never ask an LLM to count. It's slower, costs money and gets it wrong.
- **The LLM judges** things that need understanding: was the answer correct, deep, well-structured, relevant?
- **Evidence or it didn't happen:** every LLM score must cite a quote from the candidate's actual words. That keeps the grader grounded and lets you automatically detect made-up quotes (Phase 12).

### Steps

1. **Speech metrics (`lib/metrics/speech.ts`), all pure functions with unit tests:**
   - `wordsPerMinute` per answer and overall (from turn timestamps). A comfortable range is roughly 120-160.
   - `fillerWords`: counts of "um", "uh", "like" (filler use only, approximately), "you know", "basically", "actually", "sort of", plus a rate per 100 words
   - `answerLengthSeconds` per question, compared with the plan's `targetMinutes`
   - `responseLatencySeconds`: interviewer finished → candidate started
   - `talkRatio`: candidate talk time / total talk time
   - `interruptionsByCandidate` count

2. **Grader (`lib/ai/grader.ts`):** call the Sonnet-tier Claude model with **tool use** to force structured output:
   ```ts
   const QuestionScore = z.object({
     questionIndex: z.number(),
     question: z.string(),
     scores: z.object({
       correctness: z.number().min(1).max(5),
       depth: z.number().min(1).max(5),
       communication: z.number().min(1).max(5),
       structure: z.number().min(1).max(5),   // STAR for behavioral, clear approach for technical
     }),
     evidenceQuotes: z.array(z.string()).min(1), // EXACT quotes from the candidate's answer
     whatWentWell: z.string(),
     whatToImprove: z.string(),
     betterAnswerOutline: z.string(),           // 3-5 sentence model answer outline
     hintUsed: z.boolean(),
   });
   const GradeResult = z.object({
     questionScores: z.array(QuestionScore),
     overallScore: z.number().min(0).max(100),
     summary: z.string(),
     strengths: z.array(z.string()).max(4),
     improvements: z.array(z.string()).max(4),
   });
   ```
   - Inputs: config (role/level/type), the question plan **including `whatGoodLooksLike`**, the transcript grouped by question, interviewer notes, and the deterministic speech metrics (so it can mention pace, but it must not recompute them).
   - The rubric goes in the prompt with **anchored descriptions for each score level** (what a 1, 3 and 5 look like for each dimension) and is calibrated to seniority, so a junior isn't judged against senior expectations.
   - Rules: quotes must be copied word for word; don't penalize transcription glitches; don't reward length for its own sake.
   - Store `graderModel`, `graderPromptVersion` (a constant like `"v1"` bumped on every prompt change) and token usage.
   - Validate with Zod. On failure, retry once with the validation error included in the prompt.
   - Status: `COMPLETED → GRADING → GRADED` (or `ERROR`).

3. **Report page (`interviews/[id]/report/page.tsx`):**
   - While grading: a progress state ("Reviewing your answers…") that polls status every 2-3s
   - `ScoreSummary`: big overall score, summary, strengths, improvements
   - `QuestionBreakdown`: an accordion per question with the four dimension scores (small bars), evidence quotes styled as quotes, went well / to improve, a "better answer" outline, and a "hint used" badge
   - `SpeechMetrics`: WPM gauge with the comfortable range shaded, filler words per 100 words with the top fillers, answer length vs target per question
   - Tabs: Report | Transcript | Debug (Phase 13)
   - "Practice again" button → new interview with the same config

### Deliverable
A detailed report a few seconds after the interview ends. The scores are grounded in quotes and the speech metrics are computed exactly by code.

---

## Phase 12: Evals — Testing the Grader

### Goal
Prove the grader is accurate, consistent and honest, and catch regressions when you change prompts or models.

### Key Concept — Why Evals?
You'll tweak the grader prompt many times. How do you know a change made it *better* and not just *different*? You test it on a fixed dataset with known answers, exactly like unit tests but for fuzzy AI behavior. This is one of the most valuable skills in AI engineering, and most portfolio projects skip it.

### Steps

1. **Golden dataset (`web/evals/golden/*.json`):** 12-15 short transcripts (2-3 questions each) covering:
   - Strong, average and weak answers across technical, behavioral and system-design questions
   - Tricky cases: a confident but **wrong** answer (should score low on correctness despite good communication); a nervous answer full of fillers that is technically **right**; a rambling long answer with little substance; an answer where a hint was used
   - Each file: config, plan, transcript, plus **your human labels**: the expected score range for each dimension (for example correctness `[4,5]`) and an expected overall band

   You can draft transcripts with Claude, but **you** set the labels. That's the point.

2. **Eval runner (`web/evals/run-evals.ts`, run with `npm run eval`):** for each golden case, run the grader and check:
   - **Accuracy**: percentage of dimension scores inside the labelled range
   - **Consistency**: run each case 3 times, report the standard deviation of the overall score (target: under 5 points)
   - **Grounding / hallucination check**: every `evidenceQuote` must actually appear in the candidate's transcript (normalized substring match, ignoring case and punctuation). Report the percentage of fabricated quotes (target: 0%).
   - **Schema validity**: percentage of runs that passed Zod on the first try
   - **Cost & latency**: average tokens and seconds per grading

   Print a summary table and save JSON results to `evals/results/<timestamp>-<promptVersion>.json`.

3. **Compare runs:** `npm run eval:compare <a> <b>` shows the metric differences between two result files, so you can see if grader prompt `v2` beat `v1`.

4. **Iterate:** run the evals, find the worst failures, improve the rubric or prompt, bump `graderPromptVersion` and re-run. Record two or three iterations in `evals/README.md` (what you changed, what improved). This makes a strong story for interviews.

5. **CI (`.github/workflows/evals.yml`):** run evals when `lib/ai/grader.ts`, `prompts.ts` or `evals/golden/**` change. Fail the build if accuracy drops below your threshold or any fabricated quote appears. Store `ANTHROPIC_API_KEY` as a GitHub secret, and keep the dataset small so CI cost stays at a few cents.

6. **Unit tests:** Vitest for `lib/metrics/speech.ts` (deterministic, no API calls) and pytest for the agent's state machine and turn-buffering logic.

### Deliverable
A repeatable eval suite with accuracy, consistency, grounding and cost metrics, a documented prompt-iteration history, and CI that blocks regressions.

---

## Phase 13: Latency & Cost Observability

### Goal
Measure what the candidate feels (response delay) and what each interview costs, then optimize.

### Key Concept — The Latency Budget
For each turn:
```
total felt latency ≈ end-of-utterance delay (VAD + turn detector + final STT)
                   + LLM time-to-first-token
                   + TTS time-to-first-byte
                   (+ network)
```
Aim for under about 1 second on average. Measure first, then optimize the biggest slice.

### Steps

1. **Collect metrics in the agent:** subscribe to the framework's metrics events (check the docs; LiveKit Agents emits STT, LLM, TTS and end-of-utterance metrics). For each turn, combine them into one `TurnMetric` (EOU delay, LLM TTFT, TTS TTFB, total, tokens, STT audio seconds, TTS characters). Batch-send to `POST /api/internal/sessions/[id]/metrics`.

2. **Cost calculation (`lib/costs.ts`):** keep a rates table in one config file (LLM per million input/output tokens, STT per minute, TTS per character), and **note the date you checked the prices**. Compute cost per session: interviewer LLM + STT + TTS + grader LLM.

3. **Debug page (`interviews/[id]/debug/page.tsx`):**
   - A latency chart per turn (stacked bars: EOU / LLM / TTS)
   - p50 and p95 total latency
   - Cost breakdown by component
   - Tool call log (from Phase 8) with durations
   - Only visible to the session owner (and hidden behind a "Developer" toggle)

4. **Optimize and record results in `docs/latency.md`:**
   - Baseline numbers first
   - Try **preemptive generation** (start the LLM on the interim transcript before the turn is confirmed) if your LiveKit version supports it, and measure
   - Keep the system prompt lean: big prompts increase TTFT, which is another reason to only include the current question
   - Compare two TTS voices or models for TTFB
   - Check that the agent runs close to the LiveKit server (same region) when deployed
   - Before/after table for each change

### Deliverable
Per-turn latency and per-session cost visible in the app, plus a `latency.md` showing measured improvements.

---

## Phase 14: Progress Tracking & Practice Loops

### Goal
Turn one-off interviews into a practice habit.

### Steps

1. **Progress chart on the dashboard (Recharts):** overall score over time, filterable by interview type, with a second line for filler words per 100 words (lower is better).

2. **Dimension trends:** average correctness / depth / communication / structure over the last 5 interviews compared with the 5 before. Show "Most improved" and "Focus area".

3. **Retry a single question:** from the report, "Practice this question again" starts a short 3-minute session with just that question and its follow-ups, using the same pipeline with a one-question plan. The new report shows the earlier score next to the new one.

4. **Weak-spot interviews:** "Generate an interview from my weak areas" builds a plan from the categories where past scores were lowest.

5. **Shareable summary (optional):** a read-only public link to a report (with an opt-in, and no transcript by default) for sharing progress with a mentor.

### Deliverable
A dashboard that shows improvement over time, plus targeted practice options.

---

## Phase 15: Deployment, CI/CD & GitHub-Ready

### Goal
Ship both services and make the repo portfolio-ready.

### Steps

1. **Database:** a hosted Postgres (Neon or Supabase free tier). Run `prisma migrate deploy`.

2. **LiveKit:** create a LiveKit Cloud project (free Build plan) and swap the `LIVEKIT_URL`, key and secret in both apps for the Cloud values.

3. **Agent:**
   - `agent/Dockerfile`: slim Python base image, install with `uv`, and **download the turn-detector/VAD model files at build time** (not on startup)
   - Deploy using the method LiveKit currently recommends (LiveKit Cloud agent hosting via the `lk` CLI, or any container host such as Fly.io / Railway / Render)
   - Health check and graceful shutdown: let active interviews finish before a worker exits during deploys

4. **Web:** deploy Next.js to Vercel with all env vars. Confirm `/api/internal/*` is reachable by the agent and rejects requests without the secret.

5. **CI/CD:**
   - `web.yml`: lint, typecheck, Vitest, `next build` on every PR
   - `agent.yml`: ruff + pytest on every PR
   - `evals.yml`: as in Phase 12
   - Optional: auto-deploy the agent on merge to `main`

6. **Production hardening:**
   - Rate limit interview creation (for example 10 per user per day) so nobody can run up your API bill
   - Cap the session length server-side (the agent force-ends at duration + 2 minutes no matter what)
   - Never log raw resume text; delete resume text when a session is deleted
   - Show a clear notice that the audio is processed by third-party AI providers, and that MockMate stores transcripts but not audio

7. **README.md:**
   - One-line pitch plus a **demo video or GIF**. For a voice app this matters most, so record a 60-90 second screen capture *with audio*.
   - Architecture diagram (the one at the top of this spec)
   - "AI concepts demonstrated" list (from "What You'll Learn")
   - **Latency table** (from `docs/latency.md`) and **eval results table** (from `evals/README.md`). These numbers are what make the project stand out.
   - Local setup (Docker, uv, keys), cost per interview estimate
   - Links to `docs/edge-cases.md`, `docs/latency.md` and `evals/README.md`

### Deliverable
A live, deployed voice interview coach, a CI pipeline including evals, and a README with a demo, architecture, latency numbers and eval results.

---

## Build Order Summary

| Phase | What You Build | Concept Learned |
|---|---|---|
| 1 | Monorepo, Docker, both apps | Polyglot project setup, uv |
| 2 | Voice loop from scratch (playground) | **The voice pipeline and why streaming matters** |
| 3 | Schema, auth, internal API security | Service-to-service auth |
| 4 | Setup form, dashboard, mic check | Browser audio APIs |
| 5 | LiveKit rooms, tokens, agent dispatch | **WebRTC, rooms/tracks, agent workers** |
| 6 | Real conversation + captions | **VAD vs turn detection**, STT tuning |
| 7 | Question plan + interviewer prompts | **Prompting for speech**, code-owned state |
| 8 | Interviewer tools + timer | Real-time function calling |
| 9 | Interruptions, silence, disconnects | **Barge-in**, conversational edge cases |
| 10 | Transcripts + lifecycle | Idempotent event ingestion |
| 11 | Feedback report | **LLM-as-judge**, structured output, deterministic metrics |
| 12 | Eval suite + CI | **Evals**: accuracy, consistency, grounding |
| 13 | Latency + cost dashboard | **Latency engineering**, cost tracking |
| 14 | Progress + targeted practice | Product thinking |
| 15 | Deploy + README | Docker, CI/CD, production hardening |

## Important Notes

- **Check current docs before coding.** LiveKit Agents, its plugins and Claude model names change often. The snippets here show the *shape* of the code; Claude Code should confirm the exact APIs against https://docs.livekit.io/agents and https://docs.claude.com.
- **Use headphones while developing** to avoid echo confusing the agent.
- **Local first:** the LiveKit dev server in Docker is free and fine for Phases 1-14. You only need LiveKit Cloud for deployment.
- **Cost:** the rough expectation is well under a dollar per 15-20 minute interview (STT minutes + TTS characters + a fast LLM during the call + one grader call). Phase 13 gives you exact numbers; check current provider pricing when you get there. Deepgram's signup credit should cover all of development.
- **Model choice:** use the fast Haiku-tier Claude model for the live interviewer (low time-to-first-token matters more than raw intelligence for each turn) and the Sonnet-tier model for planning and grading (quality matters, latency doesn't).
- **Phase 2 is not optional.** It's where you actually learn how voice AI works. Everything after it is "now do it properly with real infrastructure."
