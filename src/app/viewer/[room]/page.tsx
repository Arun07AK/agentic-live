"use client";

import { useEffect, useState, use, useRef } from "react";
import usePartySocket from "partysocket/react";
import { LANGUAGES, captionAction, type Language } from "@/lib/agents/prompts";

const PARTY_HOST = process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? "127.0.0.1:1999";
const REACTIONS = ["🔥", "😱", "👏", "💀", "🤡", "🇮🇳"];

type Caption = { text: string; lang: string; ts: number; tag?: string };

export default function ViewerPage({ params }: { params: Promise<{ room: string }> }) {
  const { room } = use(params);
  const apiKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY ?? "";
  const [lang, setLang] = useState<Language>("english");
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [translating, setTranslating] = useState(false);
  const [tappedIdx, setTappedIdx] = useState<number | null>(null);
  const [floatEmojis, setFloatEmojis] = useState<{ id: number; emoji: string; left: number }[]>([]);
  const [reactionCounts, setReactionCounts] = useState<Record<string, number>>({});
  const langRef = useRef(lang);
  useEffect(() => { langRef.current = lang; }, [lang]);

  async function processLine(raw: Caption) {
    const target = langRef.current;
    const action = captionAction(raw.lang, target);
    if (action === "ignore") return;
    if (action === "show" || !apiKey) {
      setCaptions((prev) => [...prev.slice(-30), raw]);
      return;
    }
    setTranslating(true);
    try {
      // Loaded on first use: only languages the caster does not send need the Gemini SDK.
      const { runTranslatorAgent } = await import("@/lib/agents/sidecar");
      const translated = await runTranslatorAgent(apiKey, raw.text, LANGUAGES[target]);
      setCaptions((prev) => [...prev.slice(-30), { ...raw, text: translated, lang: target }]);
    } catch {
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
        if (msg.type === "commentary") { processLine(msg); }
      } catch {}
    },
  });

  const sendReaction = (emoji: string, idx: number) => {
    socket.send(JSON.stringify({ type: "reaction", emoji, ts: Date.now() }));
    setTappedIdx(idx);
    setTimeout(() => setTappedIdx(null), 200);
    setReactionCounts((c) => ({ ...c, [emoji]: (c[emoji] || 0) + 1 }));
    const id = Math.random();
    const left = 20 + Math.random() * 60;
    setFloatEmojis((arr) => [...arr, { id, emoji, left }]);
    setTimeout(() => setFloatEmojis((arr) => arr.filter((e) => e.id !== id)), 1400);
  };

  const latest = captions[captions.length - 1];
  const earlier = captions.slice(0, -1);
  const fontDisplay = "'Inter Tight', system-ui, sans-serif";

  const langLabel: Record<string, string> = {
    english: "English", hinglish: "Hinglish", hindi: "हिंदी", tamil: "தமிழ்", bengali: "বাংলা",
  };

  return (
    <main className="relative min-h-screen bg-black text-white flex flex-col overflow-hidden" style={{ fontFamily: fontDisplay }}>
      {/* HEADER */}
      <header className="border-b border-zinc-900 px-4 pt-3 pb-3 bg-black/95 backdrop-blur sticky top-0 z-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 bg-red-500 text-white font-mono font-bold uppercase tracking-[0.15em] text-[10px] px-1.5 py-0.5 rounded-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              LIVE
            </span>
            <div>
              <div className="font-mono text-[9px] uppercase tracking-[0.25em] text-zinc-500 leading-tight">ROOM</div>
              <div className="font-bold text-amber-400 text-sm leading-tight tracking-tight">{room}</div>
            </div>
          </div>

          <label className="ml-2 flex items-center gap-1.5 bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-1.5">
            <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-500">LANG</span>
            <select value={lang} onChange={(e) => setLang(e.target.value as Language)} className="bg-transparent text-sm font-medium text-amber-400 outline-none pr-1">
              {Object.entries(LANGUAGES).filter(([k]) => k !== "ISL").map(([k, v]) => (
                <option key={k} value={k}>{langLabel[k] ?? v}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {/* HERO CAPTION */}
      <section className="relative px-4 pt-5 pb-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
          <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-amber-400">ON AIR · NOW</span>
          {latest?.tag && latest.tag !== "NEUTRAL" && (
            <span className="ml-auto font-mono text-[9px] uppercase tracking-wider bg-amber-400/15 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-sm">
              {latest.tag}
            </span>
          )}
        </div>

        {latest ? (
          <p className="text-[26px] sm:text-3xl leading-[1.1] tracking-[-0.02em] font-semibold text-white" style={{ textWrap: "balance", textShadow: "0 2px 8px rgba(0,0,0,0.8)" }}>
            {latest.text}
          </p>
        ) : (
          <p className="text-zinc-600 text-lg leading-snug">
            Waiting for the booth to start…
          </p>
        )}

        {translating && (
          <div className="mt-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.25em] text-amber-400">
            <span className="flex gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" style={{ animationDelay: "0.2s" }} />
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" style={{ animationDelay: "0.4s" }} />
            </span>
            translating · {langLabel[lang] ?? lang}
          </div>
        )}

        {captions.length > 1 && (
          <div className="mt-4 flex items-center gap-2">
            <span className="h-px flex-1 bg-zinc-900" />
            <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-zinc-600">EARLIER ↑</span>
            <span className="h-px flex-1 bg-zinc-900" />
          </div>
        )}
      </section>

      {/* HISTORY */}
      <section className="flex-1 px-4 pb-4 overflow-y-auto">
        <div className="space-y-3 flex flex-col-reverse">
          {earlier.map((c, i) => (
            <div key={`${c.ts}-${i}`} className={`border-l-2 pl-3 py-1 ${c.tag === "BIG_MOMENT" ? "border-amber-400/50" : "border-zinc-800"}`}>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">−{earlier.length - i}</span>
                {c.tag === "BIG_MOMENT" && (
                  <span className="font-mono text-[9px] uppercase tracking-wider text-amber-400/70">BIG</span>
                )}
              </div>
              <p className={`text-base leading-snug ${i === earlier.length - 1 ? "text-zinc-200" : "text-zinc-500"}`}>
                {c.text}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* REACTION BAR */}
      <section className="border-t border-zinc-900 bg-black/95 backdrop-blur sticky bottom-0">
        <div className="absolute inset-x-0 -top-24 pointer-events-none h-24 overflow-hidden">
          {floatEmojis.map((f) => (
            <span key={f.id} className="absolute bottom-0 text-3xl" style={{ left: `${f.left}%`, animation: "agl-float 1.4s ease-out forwards" }}>
              {f.emoji}
            </span>
          ))}
        </div>

        <div className="px-3 pt-2.5 pb-3">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-zinc-500">REACT</span>
            <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">
              {Object.values(reactionCounts).reduce((a, b) => a + b, 0)} sent
            </span>
          </div>

          <div className="grid grid-cols-6 gap-1.5">
            {REACTIONS.map((e, i) => (
              <button
                key={e}
                onClick={() => sendReaction(e, i)}
                className={`relative aspect-square bg-zinc-950 border border-zinc-800 rounded-md transition-all hover:bg-zinc-900 hover:border-amber-400/40 active:scale-90 ${tappedIdx === i ? "scale-90 bg-amber-400/15 border-amber-400/60" : ""}`}
              >
                <span className="absolute inset-0 flex items-center justify-center text-2xl">{e}</span>
                {(reactionCounts[e] ?? 0) > 0 && (
                  <span className="absolute -top-1 -right-1 bg-amber-400 text-black font-mono text-[9px] font-bold px-1 rounded-sm tabular-nums">
                    {reactionCounts[e]}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-zinc-900 px-4 py-1.5 flex items-center justify-between">
          <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-zinc-700">
            <span className="font-bold text-zinc-500">AGENTIC.LIVE</span>
            <span className="ml-2">#BWAI-APL-DELHI</span>
          </span>
          <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-700">{lang.toUpperCase()}</span>
        </div>
      </section>

      <style>{`@keyframes agl-float { 0% { transform: translateY(0) scale(1); opacity: 1; } 50% { transform: translateY(-50px) scale(1.3); opacity: 1; } 100% { transform: translateY(-110px) scale(1); opacity: 0; } }`}</style>
    </main>
  );
}
