"use client";

import Link from "next/link";
import { useState } from "react";

export default function Landing() {
  const [room, setRoom] = useState("");
  const slug = room.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "");

  return (
    <main className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 font-mono">
      <div className="max-w-3xl w-full space-y-12 text-center">
        <div className="space-y-4">
          <p className="text-xs tracking-[0.4em] text-amber-400">AGENTIC PREMIER LEAGUE · DELHI · 03 MAY 2026</p>
          <h1 className="text-5xl md:text-7xl font-bold leading-none">
            AGENTIC<span className="text-amber-400">.LIVE</span>
          </h1>
          <p className="text-zinc-400 text-lg">
            The broadcast booth in a browser tab.<br />
            Five Gemini agents narrate any cricket screen, in any language, signed in ISL.
          </p>
        </div>

        <div className="border border-zinc-800 rounded-2xl p-8 bg-zinc-950 space-y-6">
          <div className="space-y-3">
            <p className="text-xs uppercase tracking-widest text-zinc-500">For the caster</p>
            <Link
              href="/caster"
              className="block w-full bg-amber-400 text-black font-bold py-4 rounded-xl hover:bg-amber-300 transition"
            >
              Open The Booth →
            </Link>
            <p className="text-xs text-zinc-600">Webcam → 5-agent commentary → spoken Hinglish + ISL avatar.</p>
          </div>

          <div className="border-t border-zinc-800 pt-6 space-y-3">
            <p className="text-xs uppercase tracking-widest text-zinc-500">For viewers in the watch party</p>
            <input
              type="text"
              value={room}
              onChange={(e) => setRoom(e.target.value)}
              placeholder="enter room code (e.g. mi-vs-csk)"
              className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-center"
            />
            <Link
              href={slug ? `/viewer/${slug}` : "#"}
              className={`block w-full font-bold py-4 rounded-xl transition ${
                slug ? "bg-white text-black hover:bg-zinc-200" : "bg-zinc-800 text-zinc-600 cursor-not-allowed"
              }`}
            >
              Join Room {slug && `→ ${slug}`}
            </Link>
          </div>
        </div>

        <p className="text-xs text-zinc-600">
          Built with Gemini Live · ADK · PartyKit · integrating{" "}
          <a href="https://vaani-gold.vercel.app" className="underline hover:text-amber-400" target="_blank" rel="noreferrer">
            Vaani
          </a>{" "}
          for ISL · solo by Arun AK
        </p>
      </div>
    </main>
  );
}
