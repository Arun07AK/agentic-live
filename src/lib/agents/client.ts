// What the pages use to reach the agents. The prompts and the Gemini key stay on the server.

import type { Mode, Persona } from "./prompts";
import type { DirectorJSON, StatJSON } from "./sidecar";

let sent: number[] = []; // when each recent request was sent

export function requestsInLastMinute(): number {
  const minuteAgo = Date.now() - 60_000;
  sent = sent.filter((time) => time > minuteAgo);
  return sent.length;
}

async function ask<T>(job: string, input: object): Promise<T> {
  sent.push(Date.now());
  const res = await fetch(`/api/agents/${job}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const answer = await res.json().catch(() => null);
  if (!res.ok || !answer) throw new Error(answer?.error ?? `Server error ${res.status}`);
  return answer.result;
}

export const runVisionAgent = (persona: Persona, mode: Mode, frame: string) =>
  ask<string>("vision", { persona, mode, frame });

export const runStatAgent = (frame: string) => ask<StatJSON>("stat", { frame });

export const runDirectorAgent = (args: {
  visionDraft: string;
  stat: StatJSON | null;
  crowd: string;
  secondsSinceLast: number;
}) => ask<DirectorJSON>("director", args);

export const runCrowdAgent = async (emojis: string[]) =>
  emojis.length ? ask<string>("crowd", { emojis }) : "";

export const runTranslatorAgent = (line: string, target: string) =>
  ask<string>("translate", { line, target });

export const runAudioToISL = (audio: string, mimeType: string) =>
  ask<string>("isl", { audio, mimeType });
