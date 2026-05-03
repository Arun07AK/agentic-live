"use client";

import { useEffect, useState, use, useRef } from "react";
import usePartySocket from "partysocket/react";
import { LANGUAGES, type Language } from "@/lib/agents/prompts";
import { runTranslatorAgent } from "@/lib/agents/sidecar";

const PARTY_HOST = process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? "127.0.0.1:1999";
const REACTIONS = ["🔥", "😱", "👏", "💀", "🤡", "🇮🇳"];

type Caption = { text: string; lang: string; ts: number; tag?: string };

export default function ViewerPage({ params }: { params: Promise<{ room: string }> }) {
  const { room } = use(params);
  const apiKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY ?? "";
  const [lang, setLang] = useState<Language>("english");
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [translating, setTranslating] = useState(false);
  const langRef = useRef(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  // Translate a raw line into the viewer's chosen language (no-op if Hinglish/English)
  async function processLine(raw: Caption) {
    const target = langRef.current;
    // Source is hinglish; if viewer wants the same or English, show raw
    if (target === "hinglish" || target === "english" || !apiKey) {
      setCaptions((prev) => [...prev.slice(-30), raw]);
      return;
    }
    setTranslating(true);
    try {
      const translated = await runTranslatorAgent(apiKey, raw.text, LANGUAGES[target]);
      setCaptions((prev) => [...prev.slice(-30), { ...raw, text: translated, lang: target }]);
    } catch {
      // On rate-limit or failure, fall back to raw text
      setCaptions((prev) => [...prev.slice(-30), raw]);
    } finally {
      setTranslating(false);
    }
  }

  const socket = usePartySocket({
    host: PARTY_HOST,
    room,
    onMessage(e) {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "commentary") {
          processLine(msg);
        }
      } catch {}
    },
  });

  const sendReaction = (emoji: string) => {
    socket.send(JSON.stringify({ type: "reaction", emoji, ts: Date.now() }));
  };

  const latest = captions[captions.length - 1];

  return (
    <main className="min-h-screen bg-black text-white font-mono flex flex-col">
      <header className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
        <div>
          <div className="text-xs text-zinc-500 uppercase tracking-widest">Room</div>
          <div className="font-bold text-amber-400">{room}</div>
        </div>
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value as Language)}
          className="bg-zinc-900 border border-zinc-800 rounded px-3 py-2"
        >
          {Object.entries(LANGUAGES).filter(([k]) => k !== "ISL").map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </header>

      <div className="flex-1 flex flex-col p-4 gap-4 overflow-hidden">
        <div className="flex-1 min-h-0 bg-zinc-950 border border-zinc-800 rounded-2xl p-6 overflow-y-auto flex flex-col-reverse">
          {[...captions].reverse().map((c, i) => (
            <div
              key={`${c.ts}-${i}`}
              className={`mb-3 ${i === 0 ? "text-2xl text-amber-400 font-bold" : "text-base text-zinc-400"}`}
            >
              {c.text}
            </div>
          ))}
          {captions.length === 0 && (
            <div className="text-zinc-700 text-center my-auto">
              Waiting for the booth to start...
            </div>
          )}
          {translating && (
            <div className="text-zinc-600 text-xs italic mb-2">translating…</div>
          )}
        </div>

        {latest && (
          <div
            className="bg-amber-400 text-black p-4 rounded-xl text-2xl font-bold text-center"
            style={{ textShadow: "2px 2px 0 rgba(0,0,0,0.1)" }}
          >
            {latest.text}
          </div>
        )}

        <div className="grid grid-cols-6 gap-2">
          {REACTIONS.map((e) => (
            <button
              key={e}
              onClick={() => sendReaction(e)}
              className="text-3xl py-3 bg-zinc-900 hover:bg-zinc-800 active:scale-95 rounded-xl transition border border-zinc-800"
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <footer className="text-center text-xs text-zinc-700 py-2">
        AGENTIC.LIVE · #BWAI-APL-DELHI
      </footer>
    </main>
  );
}
