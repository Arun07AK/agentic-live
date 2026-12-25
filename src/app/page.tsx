"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function Landing() {
  const [room, setRoom] = useState("");
  const slug = room.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "");
  const [time, setTime] = useState("");
  useEffect(() => {
    const tick = () =>
      setTime(new Date().toLocaleTimeString("en-IN", { hour12: false, timeZone: "Asia/Kolkata" }) + " IST");
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  const tickerItems = [
    "MI 184/4 (18.2)  R.SHARMA 67* (42)  S.YADAV 41* (22)  RR 9.78  REQ 11.50",
    "WINNING PROBABILITY  MI 71%  CSK 29%",
    "VISION AGENT — gemini-2.5-flash-native-audio · 1 FPS",
    "DIRECTOR — APPROVE 84% · REWRITE 11% · HOLD 5%",
    "ROOM ipl-room · 4 viewers · 17 reactions/min",
  ];
  const tickerText = tickerItems.join("   ◆   ");

  return (
    <main
      className="relative min-h-screen bg-black text-white overflow-x-hidden"
      style={{ fontFamily: "'Inter Tight', system-ui, sans-serif" }}
    >
      {/* Subtle grid */}
      <div
        className="absolute inset-0 opacity-[0.07] pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)",
          backgroundSize: "64px 64px",
        }}
      />

      {/* Top bar */}
      <div className="relative border-b border-zinc-900 bg-black/95 backdrop-blur">
        <div className="flex items-center justify-between px-6 py-3">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5 bg-red-500 text-white font-mono font-bold uppercase tracking-[0.15em] text-[10px] px-1.5 py-0.5 rounded-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              ON AIR
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500 hidden sm:inline">
              Build With AI · Agentic Premier League · Delhi
            </span>
          </div>
          <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">
            <span className="hidden md:inline">Channel</span>
            <span className="text-amber-400">AGL-01</span>
            <span className="text-zinc-700">/</span>
            <span suppressHydrationWarning>{time}</span>
          </div>
        </div>
      </div>

      {/* Hero */}
      <section className="relative px-6 md:px-12 lg:px-20 pt-16 pb-20">
        <div className="max-w-[1280px] mx-auto">
          <div className="flex items-center gap-3 mb-10">
            <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-amber-400">
              EP. 01
            </span>
            <span className="h-px flex-1 max-w-24 bg-amber-400/40" />
            <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-zinc-500">
              The broadcast booth, in a browser tab
            </span>
          </div>

          <h1
            className="leading-[0.85] tracking-[-0.05em] font-black"
            style={{
              fontFamily: "'Inter Tight', system-ui, sans-serif",
              fontStretch: "75%",
            }}
          >
            <span className="block text-[clamp(64px,12vw,180px)] text-white">
              FIVE&nbsp;AGENTS.
            </span>
            <span className="block text-[clamp(64px,12vw,180px)] text-white">
              ONE&nbsp;BOOTH.
            </span>
            <span className="block text-[clamp(64px,12vw,180px)] text-amber-400">
              EVERY&nbsp;MATCH.
            </span>
          </h1>

          <div className="mt-10 grid grid-cols-12 gap-6 max-w-5xl">
            <div className="col-span-12 md:col-span-7">
              <p
                className="text-zinc-300 text-xl md:text-2xl leading-tight tracking-tight"
                style={{ textWrap: "balance" }}
              >
                Point your camera at any cricket screen. Vision, Stat, Director,
                Crowd and Translator spin up a live booth — narrating in your
                persona&apos;s voice, signed in ISL, captioned in five languages.
              </p>
            </div>
            <div className="col-span-12 md:col-span-5 md:border-l md:border-zinc-900 md:pl-6 space-y-2 font-mono text-xs text-zinc-500">
              <div className="flex justify-between">
                <span>Latency</span>
                <span className="text-zinc-300">~1.2s</span>
              </div>
              <div className="flex justify-between">
                <span>Languages</span>
                <span className="text-zinc-300">5 + ISL</span>
              </div>
              <div className="flex justify-between">
                <span>Voice</span>
                <span className="text-zinc-300">3 personas</span>
              </div>
              <div className="flex justify-between">
                <span>Devices</span>
                <span className="text-zinc-300">phone · laptop</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Ticker */}
      <div className="relative overflow-hidden border-y border-zinc-800 bg-black">
        <div
          className="flex whitespace-nowrap font-mono text-xs uppercase tracking-[0.2em] text-zinc-400 py-2"
          style={{ animation: "agl-ticker 45s linear infinite" }}
        >
          <span className="px-6">{tickerText}</span>
          <span className="px-6">{tickerText}</span>
          <span className="px-6">{tickerText}</span>
        </div>
        <style>{`@keyframes agl-ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }`}</style>
      </div>

      {/* CTA */}
      <section className="relative px-6 md:px-12 lg:px-20 py-16">
        <div className="max-w-[1280px] mx-auto">
          <div className="flex items-center gap-3 mb-8">
            <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-zinc-500">
              02 · Pick a seat
            </span>
            <span className="h-px flex-1 bg-zinc-900" />
          </div>

          <div className="grid grid-cols-12 gap-px bg-zinc-900 border border-zinc-900 rounded-lg overflow-hidden">
            {/* Caster CTA */}
            <div className="col-span-12 md:col-span-7 bg-black p-8 md:p-10 hover:bg-zinc-950 transition relative">
              <div className="flex items-start justify-between mb-8">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-amber-400">
                    01 · Caster
                  </span>
                  <h2
                    className="mt-2 text-4xl md:text-5xl font-black leading-[0.9] tracking-[-0.03em]"
                    style={{
                      fontFamily: "'Inter Tight', system-ui, sans-serif",
                      fontStretch: "75%",
                    }}
                  >
                    Open The Booth
                  </h2>
                </div>
                <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-600 hidden sm:block">
                  Webcam → 5 agents
                </span>
              </div>

              <p className="text-zinc-400 max-w-md mb-10 leading-snug">
                Webcam or screen capture. Five Gemini agents narrate in spoken
                Hinglish, stream ISL on the avatar, and fan out per-viewer
                captions.
              </p>

              <Link
                href="/caster"
                className="inline-flex items-center gap-3 bg-amber-400 hover:bg-amber-300 text-black font-bold px-6 py-4 rounded-md transition group/cta"
              >
                <span
                  className="font-black tracking-tight text-lg"
                  style={{
                    fontFamily: "'Inter Tight', system-ui, sans-serif",
                    fontStretch: "75%",
                  }}
                >
                  OPEN THE BOOTH
                </span>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  className="group-hover/cta:translate-x-1 transition"
                >
                  <path
                    d="M5 12h14M13 6l6 6-6 6"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="square"
                  />
                </svg>
              </Link>

              <div className="mt-10 grid grid-cols-3 gap-4 font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-600 border-t border-zinc-900 pt-5">
                <div>
                  <span className="block text-zinc-300 text-sm font-sans normal-case font-medium tracking-tight mb-0.5">
                    Vision · Stat
                  </span>
                  narrate + OCR
                </div>
                <div>
                  <span className="block text-zinc-300 text-sm font-sans normal-case font-medium tracking-tight mb-0.5">
                    Director · Crowd
                  </span>
                  gate + read room
                </div>
                <div>
                  <span className="block text-zinc-300 text-sm font-sans normal-case font-medium tracking-tight mb-0.5">
                    Translator · ISL
                  </span>
                  fan-out
                </div>
              </div>
            </div>

            {/* Viewer CTA */}
            <div className="col-span-12 md:col-span-5 bg-black p-8 md:p-10 relative">
              <div className="flex items-start justify-between mb-8">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-cyan-400">
                    02 · Viewer
                  </span>
                  <h2
                    className="mt-2 text-4xl md:text-5xl font-black leading-[0.9] tracking-[-0.03em]"
                    style={{
                      fontFamily: "'Inter Tight', system-ui, sans-serif",
                      fontStretch: "75%",
                    }}
                  >
                    Join Room
                  </h2>
                </div>
              </div>

              <p className="text-zinc-400 mb-6 leading-snug">
                Captions in your language, react with emoji. Same line, five
                tongues, one room.
              </p>

              <div className="space-y-3">
                <label className="block">
                  <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500 block mb-2">
                    Room code
                  </span>
                  <input
                    type="text"
                    value={room}
                    onChange={(e) => setRoom(e.target.value)}
                    placeholder="mi-vs-csk"
                    className="w-full bg-black border border-zinc-800 focus:border-amber-400 outline-none rounded-md px-4 py-3 font-mono text-base text-white placeholder:text-zinc-700 transition"
                  />
                </label>

                <Link
                  href={slug ? `/viewer/${slug}` : "#"}
                  className={`flex items-center justify-center gap-3 w-full font-bold py-4 rounded-md transition ${
                    slug
                      ? "bg-white text-black hover:bg-zinc-200"
                      : "bg-zinc-900 text-zinc-700 cursor-not-allowed border border-zinc-900 pointer-events-none"
                  }`}
                >
                  <span
                    className="font-black tracking-tight"
                    style={{
                      fontFamily: "'Inter Tight', system-ui, sans-serif",
                      fontStretch: "75%",
                    }}
                  >
                    JOIN ROOM
                  </span>
                  {slug && <span className="font-mono text-xs">/ {slug}</span>}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-zinc-900 px-6 md:px-12 lg:px-20 py-8">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-4 font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-600">
          <div className="flex items-center gap-3">
            <span
              className="font-bold tracking-tight text-base"
              style={{
                fontFamily: "'Inter Tight', system-ui, sans-serif",
                fontStretch: "75%",
                letterSpacing: "-0.04em",
              }}
            >
              <span className="text-zinc-300">AGENTIC</span>
              <span className="text-amber-400">.LIVE</span>
            </span>
            <span className="text-zinc-700">·</span>
            <span>solo by Arun AK</span>
          </div>
          <div className="flex items-center gap-4">
            <span>Gemini Live</span>
            <span className="text-zinc-800">/</span>
            <span>PartyKit</span>
            <span className="text-zinc-800">/</span>
            <span>Vaani ISL</span>
          </div>
          <div>#BWAI-APL-DELHI</div>
        </div>
      </footer>
    </main>
  );
}
