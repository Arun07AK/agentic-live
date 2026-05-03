// Browser SpeechSynthesis wrapper. Free, instant, runs entirely client-side.
// Voice selection is best-effort — different OSes ship different voice catalogs.

import type { Persona } from "../agents/prompts";

const VOICE_HINTS: Record<Persona, string[]> = {
  bhogle: ["Daniel", "Google UK English Male", "en-IN", "Aaron"],
  shastri: ["Rishi", "en-IN", "Daniel", "Google UK English Male"],
  sidhu: ["Rishi", "Lekha", "hi-IN", "en-IN"],
};

let cachedVoices: SpeechSynthesisVoice[] = [];

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve([]);
    const v = window.speechSynthesis?.getVoices() ?? [];
    if (v.length) {
      cachedVoices = v;
      return resolve(v);
    }
    window.speechSynthesis.onvoiceschanged = () => {
      cachedVoices = window.speechSynthesis.getVoices();
      resolve(cachedVoices);
    };
  });
}

function pickVoice(persona: Persona): SpeechSynthesisVoice | undefined {
  const hints = VOICE_HINTS[persona];
  for (const hint of hints) {
    const match = cachedVoices.find(
      (v) => v.name.includes(hint) || v.lang.startsWith(hint)
    );
    if (match) return match;
  }
  return cachedVoices[0];
}

export async function speak(text: string, persona: Persona = "bhogle") {
  if (typeof window === "undefined" || !text.trim()) return;
  if (cachedVoices.length === 0) await loadVoices();
  const utter = new SpeechSynthesisUtterance(text);
  const voice = pickVoice(persona);
  if (voice) utter.voice = voice;
  utter.rate = persona === "sidhu" ? 1.05 : persona === "shastri" ? 0.95 : 1.0;
  utter.pitch = persona === "shastri" ? 0.85 : 1.0;
  utter.volume = 1.0;
  // Cancel any in-flight utterance so commentary stays current
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

export function stopSpeaking() {
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}
