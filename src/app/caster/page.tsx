"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import usePartySocket from "partysocket/react";
import { QRCodeSVG } from "qrcode.react";
import { useCamera } from "@/hooks/use-camera";
import { useScreenCapture } from "@/hooks/use-screen-capture";
import { useVisionPoll } from "@/lib/gemini/use-vision-poll";
import {
  visionPrompt,
  PERSONA_LABELS,
  MODE_LABELS,
  type Persona,
  type Mode,
} from "@/lib/agents/prompts";
import {
  runStatAgent,
  runDirectorAgent,
  runCrowdAgent,
  runTranslatorAgent,
  runAudioToISL,
  type StatJSON,
  type DirectorJSON,
} from "@/lib/agents/sidecar";
import { useAudioCapture } from "@/hooks/use-audio-capture";
import { VAANI_EMBED_URL, signWithVaani, onVaaniReady, resetVaani } from "@/lib/vaani/bridge";
import { speak, stopSpeaking, primeTTS, onSpeechStateChange } from "@/lib/audio/tts";

const PARTY_HOST =
  process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? "127.0.0.1:1999";
const FRAME_INTERVAL_MS = 1000; // 1 FPS to Gemini Live
// Paid Gemini tier: 2000 req/min. Tightened for liveness.
const STAT_INTERVAL_MS = 8000;
const PRIMARY_BROADCAST_LANG = "hinglish";
// Languages the caster pre-translates and broadcasts on the room channel.
// Viewers still translate on-demand for any language not in this list.
const BROADCAST_LANGUAGES = ["english", "hindi", "tamil"] as const;

type AgentLog = {
  agent: string;
  ts: number;
  status: "ok" | "err" | "wait";
  output: string;
};

export default function CasterPage() {
  const apiKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY ?? "";
  const [room, setRoom] = useState("ipl-room");
  const [persona, setPersona] = useState<Persona>("bhogle");
  const [mode, setMode] = useState<Mode>("screen");
  const [source, setSource] = useState<"camera" | "screen">("camera");
  const [agentLogs, setAgentLogs] = useState<Record<string, AgentLog>>({});
  const [reactions, setReactions] = useState<{ emoji: string; ts: number }[]>([]);
  const [scoreboard, setScoreboard] = useState<StatJSON | null>(null);
  const [vaaniReady, setVaaniReady] = useState(false);
  const [shareToast, setShareToast] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    const off = onSpeechStateChange(setIsSpeaking);
    return () => {
      off();
    };
  }, []);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vaaniIframeRef = useRef<HTMLIFrameElement>(null);
  const lastDirectorTs = useRef(Date.now());
  const lastVaaniTs = useRef(0);
  const visionDraftRef = useRef("");

  const camera = useCamera();
  const screen = useScreenCapture();
  const audio = useAudioCapture();
  const stream = source === "camera" ? camera.stream : screen.stream;
  const [islListening, setIslListening] = useState(true);

  const log = useCallback((agent: string, status: AgentLog["status"], output: string) => {
    setAgentLogs((prev) => ({ ...prev, [agent]: { agent, ts: Date.now(), status, output } }));
  }, []);

  // PartyKit room
  const socket = usePartySocket({
    host: PARTY_HOST,
    room,
    onMessage(e) {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "reaction") {
          setReactions((prev) => [...prev.slice(-50), { emoji: msg.emoji, ts: msg.ts }]);
        }
      } catch {}
    },
  });

  // Vaani ready listener
  useEffect(() => {
    const off = onVaaniReady(() => setVaaniReady(true));
    return off;
  }, []);

  // Director gate — when Vision produces a final transcript, run the director loop
  const onVisionTranscript = useCallback(
    async (text: string, turnComplete: boolean) => {
      visionDraftRef.current = text;
      if (!turnComplete) return;
      const draft = text.trim();
      if (!draft) return;
      log("Vision", "ok", draft);

      const secondsSinceLast = (Date.now() - lastDirectorTs.current) / 1000;
      const recentEmojis = reactions
        .filter((r) => Date.now() - r.ts < 5000)
        .map((r) => r.emoji);

      // Crowd + Director in parallel
      const [crowd, _scorePromise] = await Promise.all([
        runCrowdAgent(apiKey, recentEmojis).catch(() => ""),
        Promise.resolve(),
      ]);
      if (crowd) log("Crowd", "ok", crowd);

      let director: DirectorJSON;
      try {
        director = await runDirectorAgent(apiKey, {
          visionDraft: draft,
          stat: scoreboard,
          crowd,
          secondsSinceLast,
        });
        log("Director", "ok", `${director.action}: ${director.line}`);
      } catch {
        log("Director", "err", "fallback APPROVE");
        director = { action: "APPROVE", line: draft, tag: "NEUTRAL" };
      }

      if (director.action === "HOLD") return;
      lastDirectorTs.current = Date.now();
      const finalLine = director.line || draft;

      // Speak it via browser TTS (matches the persona)
      speak(finalLine, persona);

      // Broadcast original Hinglish line first — instant captions
      socket.send(
        JSON.stringify({
          type: "commentary",
          text: finalLine,
          lang: PRIMARY_BROADCAST_LANG,
          tag: director.tag,
          ts: Date.now(),
        })
      );

      // Pre-translate to broadcast languages in parallel — viewer phones
      // tuned to those langs get them with no per-viewer latency.
      BROADCAST_LANGUAGES.forEach((lang) => {
        runTranslatorAgent(apiKey, finalLine, lang)
          .then((translated) => {
            if (!translated) return;
            socket.send(
              JSON.stringify({ type: "commentary", text: translated, lang, ts: Date.now() })
            );
          })
          .catch(() => {
            /* viewer-side fallback handles failures */
          });
      });
      log("Translator", "ok", `${BROADCAST_LANGUAGES.length} langs broadcasting`);

      // Note: ISL is now driven by the audio→ISL pipeline (mic → Gemini),
      // not by piping our generated text. This makes Vaani independently
      // listen to the broadcast audio — a stronger demo story.
    },
    [apiKey, reactions, scoreboard, socket, vaaniReady, log, persona]
  );

  // Shared frame extractor used by both Vision poll and Stat agent
  const captureFrame = useCallback((): string | null => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.videoWidth === 0) return null;
    canvas.width = 640;
    canvas.height = (640 * video.videoHeight) / video.videoWidth || 360;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.7).split(",")[1];
  }, []);

  const vision = useVisionPoll({
    apiKey,
    systemInstruction: visionPrompt(persona, mode),
    getFrame: captureFrame,
    onCommentary: (text) => onVisionTranscript(text, true),
    onError: (msg) => log("Vision", "err", msg.slice(0, 80)),
  });

  // Attach stream to video element
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  // Stat OCR loop (skipped in stadium mode)
  useEffect(() => {
    if (!stream || vision.state !== "running") return;
    if (mode === "stadium") {
      log("Stat", "ok", "stadium mode — OCR off");
      return;
    }
    const tickStat = setInterval(async () => {
      const b64 = captureFrame();
      if (!b64) return;
      log("Stat", "wait", "OCR scoreboard...");
      try {
        const stat = await runStatAgent(apiKey, b64);
        setScoreboard(stat);
        log("Stat", "ok", stat.score ?? `confidence ${stat.confidence}`);
      } catch (e) {
        log("Stat", "err", String(e).slice(0, 60));
      }
    }, STAT_INTERVAL_MS);
    return () => clearInterval(tickStat);
  }, [stream, vision.state, captureFrame, apiKey, log, mode]);

  const handleStart = async () => {
    // Prime TTS from the user gesture — required for iOS Safari
    await primeTTS();
    if (source === "camera") await camera.start("environment");
    else await screen.start();
    // Wait one tick so video element receives the stream before we capture frames
    setTimeout(() => vision.start(), 500);
    // Start the audio→ISL pipeline (mic → Gemini → Vaani sign)
    if (islListening) {
      audio.start(async (b64, mime) => {
        if (!vaaniReady) return;
        const now = Date.now();
        if (now - lastVaaniTs.current < 4000) return;
        lastVaaniTs.current = now;
        log("ISL Listener", "wait", "transcribing audio...");
        try {
          const gloss = await runAudioToISL(apiKey, b64, mime);
          if (gloss) {
            log("ISL Listener", "ok", gloss);
            signWithVaani(vaaniIframeRef.current, gloss);
          } else {
            log("ISL Listener", "ok", "(silence)");
          }
        } catch (e) {
          log("ISL Listener", "err", String(e).slice(0, 60));
        }
      });
    }
  };

  const handleStop = () => {
    vision.stop();
    camera.stop();
    screen.stop();
    audio.stop();
    stopSpeaking();
    resetVaani(vaaniIframeRef.current);
  };

  const handleShare = async () => {
    if (!viewerUrl) return;
    const payload = {
      title: "AGENTIC.LIVE — join the booth",
      text: `Join my AI cricket commentary watch party — pick your language, react with emojis.`,
      url: viewerUrl,
    };
    if (navigator.share) {
      try {
        await navigator.share(payload);
      } catch {
        /* user cancelled */
      }
    } else {
      await navigator.clipboard.writeText(viewerUrl);
      setShareToast(true);
      setTimeout(() => setShareToast(false), 1800);
    }
  };

  const switchPersona = async (p: Persona) => {
    setPersona(p);
    // Vision poll picks up the new persona on next tick automatically (optsRef)
  };

  const recentReactionCount = reactions.filter((r) => Date.now() - r.ts < 5000).length;
  // Track Gemini call rate from agent logs — anything ok/err in last 60s
  const recentApiCalls = Object.values(agentLogs).filter(
    (l) => Date.now() - l.ts < 60_000 && l.status !== "wait"
  ).length;
  const [viewerUrl, setViewerUrl] = useState("");
  useEffect(() => {
    setViewerUrl(`${window.location.origin}/viewer/${room}`);
  }, [room]);

  return (
    <main className="min-h-screen bg-black text-white font-mono p-4 grid grid-cols-12 gap-4">
      {/* Left: Video + controls */}
      <section className="col-span-12 lg:col-span-7 space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold">
            AGENTIC<span className="text-amber-400">.LIVE</span> · The Booth
          </h1>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className={`px-2 py-1 rounded ${vision.state === "running" ? "bg-green-600" : "bg-zinc-800"}`}>
              Live: {vision.state === "running" ? "on" : "off"}
            </span>
            <span className={`px-2 py-1 rounded transition ${isSpeaking ? "bg-amber-400 text-black animate-pulse" : "bg-zinc-800"}`}>
              {isSpeaking ? "🔊 speaking" : "🔇 silent"}
            </span>
            {vision.error && (
              <span className="px-2 py-1 rounded bg-red-600 max-w-xs truncate" title={vision.error}>
                ⚠ {vision.error.slice(0, 40)}
              </span>
            )}
            <span className={`px-2 py-1 rounded ${vaaniReady ? "bg-green-600" : "bg-zinc-800"}`}>
              ISL: {vaaniReady ? "ready" : "loading"}
            </span>
          </div>
        </div>

        <div className="relative aspect-video bg-zinc-950 rounded-xl overflow-hidden border border-zinc-800">
          <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-contain" />
          <canvas ref={canvasRef} className="hidden" />
          {scoreboard?.score && (
            <div className="absolute bottom-3 left-3 right-3 bg-black/80 backdrop-blur px-3 py-2 rounded text-sm flex items-center justify-between">
              <span>{scoreboard.score}</span>
              <span className="text-amber-400 text-xs">{scoreboard.bowler}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {!stream ? (
            <button onClick={handleStart} className="bg-amber-400 text-black font-bold px-6 py-3 rounded-xl">
              Start The Booth
            </button>
          ) : (
            <button onClick={handleStop} className="bg-red-600 px-6 py-3 rounded-xl font-bold">
              Stop
            </button>
          )}
          {source === "camera" && stream && (
            <button
              onClick={() => camera.flip()}
              className="bg-zinc-800 px-3 py-2 rounded text-sm"
              title="Flip camera"
            >
              ↻ {camera.facing === "environment" ? "Back" : "Front"}
            </button>
          )}
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as "camera" | "screen")}
            disabled={!!stream}
            className="bg-zinc-900 border border-zinc-800 rounded px-3"
          >
            <option value="camera">📷 Camera (phone or laptop)</option>
            <option value="screen">🖥️ Screen capture</option>
          </select>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as Mode)}
            className="bg-zinc-900 border border-zinc-800 rounded px-3"
            title="What is the camera looking at?"
          >
            {Object.entries(MODE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <select
            value={persona}
            onChange={(e) => switchPersona(e.target.value as Persona)}
            className="bg-zinc-900 border border-zinc-800 rounded px-3"
          >
            {Object.entries(PERSONA_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <input
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 rounded px-3 py-2 text-sm w-32"
            placeholder="room"
          />
          <button
            onClick={handleShare}
            disabled={!viewerUrl}
            className="bg-white text-black font-bold px-4 py-2 rounded-xl disabled:opacity-30 relative"
            title="Share the viewer URL with friends"
          >
            🔗 Share invite
            {shareToast && (
              <span className="absolute -top-8 left-1/2 -translate-x-1/2 bg-green-600 text-white text-xs px-2 py-1 rounded whitespace-nowrap">
                Copied!
              </span>
            )}
          </button>
        </div>

        {/* Agent dashboard */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          {["Vision", "Stat", "Director", "Crowd", "Translator", "ISL Listener"].map((a) => {
            const log = agentLogs[a];
            return (
              <div
                key={a}
                className={`border rounded-lg p-3 text-xs ${
                  log?.status === "ok"
                    ? "border-green-700 bg-green-950/30"
                    : log?.status === "err"
                    ? "border-red-700 bg-red-950/30"
                    : "border-zinc-800 bg-zinc-950"
                }`}
              >
                <div className="font-bold text-amber-400">{a}</div>
                <div className="text-zinc-400 mt-1 line-clamp-3 break-words">
                  {log?.output ?? "—"}
                </div>
                {log && (
                  <div className="text-[10px] text-zinc-600 mt-1">
                    {Math.round((Date.now() - log.ts) / 1000)}s ago
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="border border-zinc-800 rounded-lg p-3 text-xs flex items-center justify-between gap-3">
          <div>
            <div className="text-zinc-500">Crowd reactions (last 5s)</div>
            <div className="text-2xl font-bold">{recentReactionCount}</div>
          </div>
          <div className="flex gap-1 text-2xl flex-1 overflow-hidden">
            {reactions.slice(-12).map((r, i) => (
              <span key={i}>{r.emoji}</span>
            ))}
          </div>
          <div className="text-right">
            <div className="text-zinc-500">Gemini req / min</div>
            <div className={`text-2xl font-bold ${recentApiCalls > 10 ? "text-amber-400" : "text-green-500"}`}>
              {recentApiCalls}
            </div>
          </div>
        </div>
      </section>

      {/* Right: Vaani avatar + QR */}
      <aside className="col-span-12 lg:col-span-5 space-y-3">
        <div className="border border-zinc-800 rounded-xl p-3 bg-zinc-950">
          <div className="text-xs text-zinc-500 mb-2">
            ISL avatar (signing live)
          </div>
          <iframe
            ref={vaaniIframeRef}
            src={VAANI_EMBED_URL}
            allow="autoplay"
            className="w-full aspect-[3/4] rounded bg-black"
          />
        </div>

        <div className="border border-zinc-800 rounded-xl p-4 bg-zinc-950 flex flex-col items-center">
          <div className="text-xs text-zinc-500 mb-2">VIEWERS · scan to join room</div>
          {viewerUrl && (
            <QRCodeSVG value={viewerUrl} size={160} bgColor="#000000" fgColor="#fbbf24" />
          )}
          <div className="text-[10px] text-zinc-600 mt-2 break-all text-center">{viewerUrl}</div>
        </div>
      </aside>
    </main>
  );
}
