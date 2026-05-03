// Browser SpeechSynthesis wrapper. Free, instant, runs entirely client-side.
// Voice selection is best-effort — different OSes ship different voice catalogs.

import type { Persona } from "../agents/prompts";

const VOICE_HINTS: Record<Persona, string[]> = {
  bhogle: ["Daniel", "Google UK English Male", "en-IN", "Aaron"],
  shastri: ["Rishi", "en-IN", "Daniel", "Google UK English Male"],
  sidhu: ["Rishi", "Lekha", "hi-IN", "en-IN"],
};

let cachedVoices: SpeechSynthesisVoice[] = [];
let primed = false;

// Notify subscribers (eg. dashboard 🔊 indicator) when speech is in progress
const listeners = new Set<(speaking: boolean) => void>();
export function onSpeechStateChange(cb: (speaking: boolean) => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function emit(speaking: boolean) {
  listeners.forEach((l) => {
    try {
      l(speaking);
    } catch {}
  });
}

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
    // Some browsers never fire onvoiceschanged — bail after 1.5s with whatever
    setTimeout(() => {
      if (cachedVoices.length === 0) {
        cachedVoices = window.speechSynthesis?.getVoices() ?? [];
        resolve(cachedVoices);
      }
    }, 1500);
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

/**
 * Must be called from a user gesture (button click) — primes iOS Safari
 * SpeechSynthesis with a silent utterance so subsequent .speak() calls work
 * even when fired from async callbacks.
 */
export async function primeTTS() {
  if (typeof window === "undefined" || primed) return;
  await loadVoices();
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    u.rate = 10;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    primed = true;
    console.info("TTS primed. Voices:", cachedVoices.length);
  } catch (e) {
    console.warn("TTS prime failed", e);
  }
}

export async function speak(text: string, persona: Persona = "bhogle") {
  if (typeof window === "undefined" || !text.trim()) return;
  if (cachedVoices.length === 0) await loadVoices();
  // Safari sometimes pauses the queue silently — resume() unsticks it.
  try {
    window.speechSynthesis.resume();
  } catch {}
  const utter = new SpeechSynthesisUtterance(text);
  const voice = pickVoice(persona);
  if (voice) utter.voice = voice;
  utter.rate = persona === "sidhu" ? 1.05 : persona === "shastri" ? 0.95 : 1.0;
  utter.pitch = persona === "shastri" ? 0.85 : 1.0;
  utter.volume = 1.0;
  utter.onstart = () => emit(true);
  utter.onend = () => emit(false);
  utter.onerror = (e) => {
    console.warn("TTS error", e);
    emit(false);
  };
  // Cancel any in-flight utterance so commentary stays current
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

export function stopSpeaking() {
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
  emit(false);
}
