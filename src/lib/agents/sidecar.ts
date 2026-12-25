// All Gemini calls: Vision, Stat, Director, Crowd, Translator and ISL Listener.
// Server only, because the key is here. Pages call them through ./client.

import "server-only"; // the build fails if browser code imports this file
import { GoogleGenAI } from "@google/genai";
import {
  STAT_PROMPT,
  DIRECTOR_PROMPT,
  CROWD_PROMPT,
  translatorPrompt,
  visionPrompt,
  type Mode,
  type Persona,
} from "./prompts";

const FLASH_MODEL = "gemini-2.5-flash";

// The second name is the old one, so existing deployments keep working. It is looked up by name
// at run time: written as process.env.NEXT_PUBLIC_..., the build would copy its value into files.
const KEY_NAMES = ["GEMINI_API_KEY", "NEXT_PUBLIC_GEMINI_API_KEY"];

export class MissingKeyError extends Error {}

function client() {
  const apiKey = KEY_NAMES.map((name) => process.env[name]).find(Boolean);
  if (!apiKey) throw new MissingKeyError("GEMINI_API_KEY is not set");
  return new GoogleGenAI({ apiKey });
}

export type StatJSON = {
  score?: string | null;
  batters?: string[] | null;
  bowler?: string | null;
  phase?: "powerplay" | "middle" | "death" | "unknown";
  key_fact?: string | null;
  confidence: number;
};

export type DirectorJSON = {
  action: "APPROVE" | "REWRITE" | "HOLD" | "ESCALATE";
  line: string;
  tag: "EXCITED" | "HUSHED" | "ANALYTICAL" | "NEUTRAL";
};

const safeParseJSON = <T>(s: string, fallback: T): T => {
  try {
    const cleaned = s.replace(/^```json\s*|\s*```$/g, "").trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
};

/** Vision Agent: takes a base64 JPEG frame, returns one line of commentary, or "" for silence. */
export async function runVisionAgent(
  persona: Persona,
  mode: Mode,
  frameBase64: string
): Promise<string> {
  const ai = client();
  const result = await ai.models.generateContent({
    model: FLASH_MODEL,
    config: { systemInstruction: visionPrompt(persona, mode), temperature: 0.9 },
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "image/jpeg", data: frameBase64 } },
          { text: "What just happened? One short Hinglish line, max 12 words. If nothing notable, reply with exactly: SILENCE" },
        ],
      },
    ],
  });
  const text = (result.text ?? "").trim();
  return /^silence/i.test(text) ? "" : text;
}

/** Stat Agent: takes a base64 JPEG frame, returns scoreboard JSON. */
export async function runStatAgent(
  frameBase64: string
): Promise<StatJSON> {
  const ai = client();
  const result = await ai.models.generateContent({
    model: FLASH_MODEL,
    config: { systemInstruction: STAT_PROMPT, responseMimeType: "application/json" },
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "image/jpeg", data: frameBase64 } },
          { text: "Read the scoreboard and output the JSON." },
        ],
      },
    ],
  });
  return safeParseJSON<StatJSON>(result.text ?? "", { confidence: 0 });
}

/** Director Agent: decides whether the Vision draft goes out. */
export async function runDirectorAgent(
  args: {
    visionDraft: string;
    stat: StatJSON | null;
    crowd: string;
    secondsSinceLast: number;
  }
): Promise<DirectorJSON> {
  const ai = client();
  const userMsg = JSON.stringify({
    vision_draft: args.visionDraft,
    stat: args.stat,
    crowd: args.crowd,
    seconds_since_last: args.secondsSinceLast,
  });
  const result = await ai.models.generateContent({
    model: FLASH_MODEL,
    config: { systemInstruction: DIRECTOR_PROMPT, responseMimeType: "application/json" },
    contents: [{ role: "user", parts: [{ text: userMsg }] }],
  });
  return safeParseJSON<DirectorJSON>(result.text ?? "", {
    action: "APPROVE",
    line: args.visionDraft,
    tag: "NEUTRAL",
  });
}

/** Crowd Agent: summarizes recent emoji reactions. */
export async function runCrowdAgent(
  emojis: string[]
): Promise<string> {
  if (emojis.length === 0) return "";
  const ai = client();
  const result = await ai.models.generateContent({
    model: FLASH_MODEL,
    config: { systemInstruction: CROWD_PROMPT },
    contents: [
      { role: "user", parts: [{ text: JSON.stringify(emojis) }] },
    ],
  });
  return (result.text ?? "").trim();
}

/** Translator Agent: routes a line to a target language (or ISL gloss). */
export async function runTranslatorAgent(
  line: string,
  target: string
): Promise<string> {
  const ai = client();
  const result = await ai.models.generateContent({
    model: FLASH_MODEL,
    config: { systemInstruction: translatorPrompt(target) },
    contents: [{ role: "user", parts: [{ text: line }] }],
  });
  return (result.text ?? "").trim();
}

const ISL_AUDIO_PROMPT = `You receive an audio chunk of live cricket commentary (any language).

Step 1: Transcribe what was said.
Step 2: Convert the meaning into a simplified Indian Sign Language gloss.

ISL gloss rules:
- ALL CAPS
- Subject-Object-Verb order
- Drop articles (a, an, the) and helping verbs (is, was, has)
- Keep cricket nouns (FOUR, SIX, WICKET, YORKER, BOWLER, BATTER, OUT, RUNS)
- Maximum 6 words per sentence

Output ONLY the gloss text. No JSON, no quotes, no transcription, no explanation.

If the audio contains no speech / only noise / cannot be understood, output exactly: SILENCE`;

/** Audio → ISL gloss in one Gemini call. */
export async function runAudioToISL(
  base64Audio: string,
  mimeType: string
): Promise<string> {
  const ai = client();
  const result = await ai.models.generateContent({
    model: FLASH_MODEL,
    config: { systemInstruction: ISL_AUDIO_PROMPT, temperature: 0.2 },
    contents: [
      {
        role: "user",
        parts: [{ inlineData: { mimeType, data: base64Audio } }],
      },
    ],
  });
  const text = (result.text ?? "").trim();
  if (!text || /^silence/i.test(text)) return "";
  return text;
}
