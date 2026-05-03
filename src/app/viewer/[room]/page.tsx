"use client";

import { useEffect, useState, use } from "react";
import usePartySocket from "partysocket/react";
import { LANGUAGES, type Language } from "@/lib/agents/prompts";

const PARTY_HOST = process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? "127.0.0.1:1999";
const REACTIONS = ["🔥", "😱", "👏", "💀", "🤡", "🇮🇳"];

type Caption = { text: string; lang: string; ts: number; tag?: string };

export default function ViewerPage({ params }: { params: Promise<{ room: string }> }) {
  const { room } = use(params);
  const [lang, setLang] = useState<Language>("english");
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [scoreboard, setScoreboard] = useState<Record<string, unknown> | null>(null);

  const socket = usePartySocket({
    host: PARTY_HOST,
    room,
    onMessage(e) {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "commentary" && msg.lang === lang) {
          setCaptions((prev) => [...prev.slice(-30), msg]);
        }
        if (msg.type === "scoreboard") setScoreboard(msg.data);
      } catch {}
    },
  });

  useEffect(() => {
    socket.send(JSON.stringify({ type: "lang", lang }));
  }, [lang, socket]);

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
            <div className="text-zinc-700 text-center my-auto">Waiting for the booth to start...</div>
          )}
        </div>

        {latest && (
          <div className="bg-amber-400 text-black p-4 rounded-xl text-2xl font-bold text-center" style={{ textShadow: "2px 2px 0 rgba(0,0,0,0.1)" }}>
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
