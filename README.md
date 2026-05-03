# AGENTIC.LIVE

> The broadcast booth in a browser tab. Five Gemini agents narrate any cricket screen, in any language, signed in ISL.

Built solo by **Arun AK** for **Build With AI :: Agentic Premier League** — GDG Cloud New Delhi · 03 May 2026.

Problem Statement 2: *"Generate live commentary when you point your camera at a match. Broadcast it to multiple devices for people on a video call."*

---

## What it does

Point your laptop webcam (or screen-capture) at any cricket broadcast. Five Gemini agents take over:

| Agent | Model | Job |
|---|---|---|
| **Vision** | `gemini-2.5-flash-native-audio-preview` (Live API) | Watches frames at 1 FPS. Speaks Hinglish commentary in your chosen persona's voice. |
| **Stat** | `gemini-2.5-flash` | OCRs the on-screen scoreboard. Grounds the Vision agent so it can't hallucinate scores. |
| **Crowd** | `gemini-2.5-flash` | Reads viewer emoji reactions in 5-sec windows and tells the Director if the room is on fire. |
| **Director** | `gemini-2.5-flash` | Decides if Vision's draft goes out, gets rewritten, or held. Prevents stale lines. |
| **Translator** | `gemini-2.5-flash` | Per-viewer language routing — English, Hindi, Tamil, Bengali, plus ISL gloss for the Vaani avatar. |

The commentary is fanned out via PartyKit to a watch-party room. Anyone scans the QR on the caster screen and joins on their phone — captions in their language + emoji reactions back to the booth.

The same line, in parallel, is converted to ISL gloss and posted via `postMessage` to an iframe of [Vaani](https://vaani-gold.vercel.app) — a 3D signing avatar built solo at Hack Helix 2026 for India's 1.8 crore Deaf cricket fans.

---

## Why this is "Agentic"

The event is named *Agentic Premier League*. The booth literalizes it — five agents argue on screen in a live dashboard. You see Director's `HOLD` / `REWRITE` / `APPROVE` decisions, Crowd's read on the room, Stat's OCR confidence. The agentic story is visible, not invisible.

## Why it stands out

- **Cited research punch:** *MatchTime* (EMNLP 2024 Oral) measured human commentators lag live action by 3–7 seconds. *LiveCC* (CVPR 2025) is the first streaming-trained video LLM. AI commentary is now faster and more grounded than humans.
- **Accessibility moat:** Vaani integration delivers ISL on *any* match — not just the marquee broadcasts that have human interpreters.
- **Per-viewer language fan-out:** two judges, two phones, two different languages, one room.
- **Persona toggle:** Bhogle (calm authority), Shastri (booming catchphrases), Sidhu (theatrical Punjabi shayari).

## Architecture

```
                    ┌─────────────────────────────────────────────┐
                    │  VISION AGENT (Gemini Live, voice = Puck)   │
                    │  Webcam @ 1 FPS  →  spoken Hinglish         │
                    └──────────────┬──────────────────────────────┘
                                   │ draft transcript
                                   ▼
   ┌──────────┐    ┌──────────────────────────┐    ┌──────────┐
   │  STAT    │───▶│      DIRECTOR           │◀───│  CROWD   │
   │  (OCR)   │    │  APPROVE / REWRITE /    │    │ (emojis) │
   └──────────┘    │  HOLD / ESCALATE        │    └──────────┘
                   └────────────┬────────────┘
                                ▼
                   ┌─────────────────────────────────┐
                   │      TRANSLATOR · per-channel   │
                   │  english · hindi · tamil ·      │
                   │  bengali · ISL→Vaani postMessage│
                   └────────────┬────────────────────┘
                                ▼
                   PartyKit room  +  iframe(vaani-gold/embed)
```

## Stack

- **Next.js 16** + TypeScript + Tailwind v4
- **`@google/genai` v1.51** — Gemini Live (vision agent) + Flash (sidecar agents)
- **PartyKit** on Cloudflare Workers — sub-second pub/sub for the watch-party room
- **Vaani** (proprietary, integrated via `/embed` postMessage) — ISL signing avatar
- Lifted from `google-gemini/live-api-web-console` (Apache-2.0): `audio-recorder.ts`, `audio-streamer.ts`, `genai-live-client.ts`, webcam/screen-capture hooks

## Run locally

```bash
bun install
cp .env.local.example .env.local         # add your Gemini API key from aistudio.google.com
bunx partykit dev                         # starts the room server on :1999
bun run dev                               # starts Next on :3000
```

Open http://localhost:3000/caster, click **Start The Booth**, point webcam at a cricket video.
Open http://localhost:3000/viewer/ipl-room on a phone (same WiFi) to join the watch party.

## Submission

- **Event:** [Build With AI :: Agentic Premier League](https://www.commudle.com) · #BWAI-APL-DELHI
- **Tagged:** GDG Cloud New Delhi · GDG New Delhi
- **Author:** Arun AK · CSE 2nd Year · Thapar Institute of Engineering and Technology

## Credits & integrated work

- **Vaani** — *not built during this hackathon.* Solo prior project from Hack Helix 2026 (24 hours, also Arun AK). Integrated here via its existing `postMessage` protocol. Repo is proprietary; live demo at vaani-gold.vercel.app.
- Reference code lifted from `google-gemini/live-api-web-console` under Apache-2.0.
