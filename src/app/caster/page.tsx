"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import usePartySocket from "partysocket/react";
import { QRCodeSVG } from "qrcode.react";
import { useCamera } from "@/hooks/use-camera";
import { useScreenCapture } from "@/hooks/use-screen-capture";
import { useVisionPoll } from "@/lib/gemini/use-vision-poll";
import {
  PERSONA_LABELS,
  MODE_LABELS,
  PRIMARY_BROADCAST_LANG,
  BROADCAST_LANGUAGES,
  CALLS_PER_MINUTE,
  type Persona,
  type Mode,
} from "@/lib/agents/prompts";
import {
  runStatAgent,
  runDirectorAgent,
  runCrowdAgent,
  runTranslatorAgent,
  runAudioToISL,
  requestsInLastMinute,
} from "@/lib/agents/client";
import type { StatJSON, DirectorJSON } from "@/lib/agents/sidecar";
import { useAudioCapture } from "@/hooks/use-audio-capture";
import { VAANI_EMBED_URL, signWithVaani, onVaaniReady, resetVaani } from "@/lib/vaani/bridge";
import { casterSecret } from "@/lib/caster-secret";
import { speak, stopSpeaking, primeTTS, onSpeechStateChange } from "@/lib/audio/tts";

const PARTY_HOST =
  process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? "127.0.0.1:1999";
const FRAME_INTERVAL_MS = 1000;
const STAT_INTERVAL_MS = 8000;

type AgentLog = {
  agent: string;
  ts: number;
  status: "ok" | "err" | "wait";
  output: string;
};

const AGENT_MODELS: Record<string, string> = {
  Vision: "live-2.5",
  Stat: "flash",
  Director: "flash",
  Crowd: "flash",
  Translator: "flash",
  "ISL Listener": "live-2.5",
};

/** Why the picture or the sound did not start, in words the person at the booth can act on. */
function startProblem(source: "camera" | "screen" | "microphone", e: unknown): string {
  const { name, message } = e instanceof Error ? e : { name: "", message: String(e) };
  if (source === "microphone") {
    const why =
      name === "NotAllowedError"
        ? "The microphone is blocked. Allow it for this site in your browser, then press Stop and Start again."
        : name === "NotFoundError"
          ? "No microphone was found."
          : `The microphone did not start: ${message}.`;
    return `${why} The commentary goes on, but the avatar cannot sign the match sound.`;
  }
  if (name === "NotAllowedError")
    return source === "camera"
      ? "The camera is blocked. Allow it for this site in your browser, then press Start again."
      : "Screen sharing was not allowed. Press Start again and pick a screen or tab.";
  if (name === "NotFoundError") return "No camera was found. Connect one, or set Src to Screen.";
  return `The ${source} did not start: ${message}`;
}

export default function CasterPage() {
  const [room, setRoom] = useState("ipl-room");
  const [persona, setPersona] = useState<Persona>("bhogle");
  const [mode, setMode] = useState<Mode>("screen");
  const [source, setSource] = useState<"camera" | "screen">("camera");
  const [agentLogs, setAgentLogs] = useState<Record<string, AgentLog>>({});
  const [reactions, setReactions] = useState<{ emoji: string; ts: number }[]>([]);
  const [scoreboard, setScoreboard] = useState<StatJSON | null>(null);
  const [vaaniReady, setVaaniReady] = useState(false);
  const vaaniReadyRef = useRef(false);
  const [shareToast, setShareToast] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [roomTaken, setRoomTaken] = useState(false);
  const [startError, setStartError] = useState("");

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
  const stopCount = useRef(0); // work that began before the latest Stop is dropped when it comes back

  const camera = useCamera();
  const screen = useScreenCapture();
  const audio = useAudioCapture();
  const stream = source === "camera" ? camera.stream : screen.stream;
  const [islListening, setIslListening] = useState(true);

  const log = useCallback((agent: string, status: AgentLog["status"], output: string) => {
    setAgentLogs((prev) => ({ ...prev, [agent]: { agent, ts: Date.now(), status, output } }));
  }, []);

  const socket = usePartySocket({
    host: PARTY_HOST,
    room,
    query: () => ({ caster: casterSecret() }),
    onOpen: () => setRoomTaken(false),
    onMessage(e) {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "booth") setRoomTaken(!msg.live);
        if (msg.type === "reaction") {
          setReactions((prev) => [...prev.slice(-50), { emoji: msg.emoji, ts: msg.ts }]);
        }
      } catch {}
    },
  });

  useEffect(() => {
    const off = onVaaniReady(() => {
      vaaniReadyRef.current = true;
      setVaaniReady(true);
    });
    return off;
  }, []);

  const onVisionTranscript = useCallback(
    async (text: string, turnComplete: boolean) => {
      visionDraftRef.current = text;
      if (!turnComplete) return;
      const draft = text.trim();
      if (!draft) return;
      log("Vision", "ok", draft);
      const startedAt = stopCount.current;
      const stopped = () => stopCount.current !== startedAt;

      const secondsSinceLast = (Date.now() - lastDirectorTs.current) / 1000;
      const recentEmojis = reactions
        .filter((r) => Date.now() - r.ts < 5000)
        .map((r) => r.emoji);

      const [crowd, _scorePromise] = await Promise.all([
        runCrowdAgent(recentEmojis).catch(() => ""),
        Promise.resolve(),
      ]);
      if (stopped()) return;
      if (crowd) log("Crowd", "ok", crowd);

      let director: DirectorJSON;
      try {
        director = await runDirectorAgent({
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

      if (stopped() || director.action === "HOLD") return;
      lastDirectorTs.current = Date.now();
      const finalLine = director.line || draft;

      speak(finalLine, persona);

      socket.send(
        JSON.stringify({
          type: "commentary",
          text: finalLine,
          lang: PRIMARY_BROADCAST_LANG,
          tag: director.tag,
          ts: Date.now(),
        })
      );

      BROADCAST_LANGUAGES.forEach((lang) => {
        runTranslatorAgent(finalLine, lang)
          .catch(() => "")
          .then((translated) => {
            if (stopped()) return;
            // Viewers only show their own language, so a failed translation sends the original.
            socket.send(
              JSON.stringify({ type: "commentary", text: translated || finalLine, lang, tag: director.tag, ts: Date.now() })
            );
          });
      });
      log("Translator", "ok", `${BROADCAST_LANGUAGES.length} langs broadcasting`);
    },
    [reactions, scoreboard, socket, vaaniReady, log, persona]
  );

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
    persona,
    mode,
    getFrame: captureFrame,
    onCommentary: (text) => onVisionTranscript(text, true),
    onError: (msg) => log("Vision", "err", msg.slice(0, 80)),
  });

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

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
        const stat = await runStatAgent(b64);
        setScoreboard(stat);
        log("Stat", "ok", stat.score ?? `confidence ${stat.confidence}`);
      } catch (e) {
        log("Stat", "err", String(e).slice(0, 60));
      }
    }, STAT_INTERVAL_MS);
    return () => clearInterval(tickStat);
  }, [stream, vision.state, captureFrame, log, mode]);

  const handleStart = async () => {
    setStartError("");
    await primeTTS();
    try {
      if (source === "camera") await camera.start("environment");
      else await screen.start();
    } catch (e) {
      setStartError(startProblem(source, e));
      return;
    }
    setTimeout(() => vision.start(), 500);
    if (islListening) {
      audio.start(async (b64, mime) => {
        if (!vaaniReadyRef.current) return;
        const now = Date.now();
        if (now - lastVaaniTs.current < 4000) return;
        lastVaaniTs.current = now;
        const startedAt = stopCount.current;
        log("ISL Listener", "wait", "transcribing audio...");
        try {
          const gloss = await runAudioToISL(b64, mime);
          if (gloss) {
            log("ISL Listener", "ok", gloss);
            if (stopCount.current === startedAt) signWithVaani(vaaniIframeRef.current, gloss);
          } else {
            log("ISL Listener", "ok", "(silence)");
          }
        } catch (e) {
          log("ISL Listener", "err", String(e).slice(0, 60));
        }
      });
    }
  };

  const { state: visionState, stop: stopVision } = vision;
  const { stop: stopAudio } = audio;
  const stopAgents = useCallback(() => {
    stopCount.current++;
    stopVision();
    stopAudio();
    stopSpeaking();
    resetVaani(vaaniIframeRef.current);
  }, [stopVision, stopAudio]);

  // The picture can end outside the app: the browser's "Stop sharing" button, or an unplugged camera.
  useEffect(() => {
    if (!stream && visionState === "running") stopAgents();
  }, [stream, visionState, stopAgents]);

  const handleStop = () => {
    stopAgents();
    camera.stop();
    screen.stop();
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
      } catch {}
    } else {
      await navigator.clipboard.writeText(viewerUrl);
      setShareToast(true);
      setTimeout(() => setShareToast(false), 1800);
    }
  };

  const switchPersona = async (p: Persona) => {
    setPersona(p);
  };

  const recentReactionCount = reactions.filter((r) => Date.now() - r.ts < 5000).length;
  const [recentApiCalls, setRecentApiCalls] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setRecentApiCalls(requestsInLastMinute()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [viewerUrl, setViewerUrl] = useState("");
  useEffect(() => {
    setViewerUrl(`${window.location.origin}/viewer/${room}`);
  }, [room]);

  const live = vision.state === "running";
  const fontDisplay = "'Inter Tight', system-ui, sans-serif";

  return (
    <main className="min-h-screen bg-black text-white" style={{ fontFamily: fontDisplay }}>
      {/* TOP CHROME */}
      <div className="border-b border-zinc-900 bg-black sticky top-0 z-10">
        <div className="flex items-center justify-between px-4 sm:px-5 py-2.5 gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <span className="font-bold tracking-tight text-base sm:text-lg" style={{ fontFamily: fontDisplay, fontStretch: "75%", letterSpacing: "-0.04em" }}>
              <span className="text-white">AGENTIC</span><span className="text-amber-400">.LIVE</span>
            </span>
            <span className="text-zinc-700 hidden sm:inline">/</span>
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500 hidden sm:inline">THE BOOTH</span>
            <span className="hidden md:inline-flex items-center gap-1.5 ml-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-600">CH</span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-amber-400">{room}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            <span className={`inline-flex items-center gap-1.5 font-mono font-bold uppercase tracking-[0.15em] text-[10px] px-1.5 py-0.5 rounded-sm ${live ? "bg-red-500 text-white" : "bg-zinc-800 text-zinc-500"}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${live ? "bg-white animate-pulse" : "bg-zinc-600"}`} />
              {live ? "LIVE" : "OFF"}
            </span>
            <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border font-mono text-[10px] uppercase tracking-[0.12em] font-semibold ${isSpeaking ? "bg-amber-400 border-amber-300 text-black animate-pulse" : "bg-zinc-900 border-zinc-800 text-zinc-500"}`}>
              {isSpeaking ? "● SPEAKING" : "○ SILENT"}
            </span>
            <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border font-mono text-[10px] uppercase tracking-[0.12em] font-semibold ${vaaniReady ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-300" : "bg-zinc-900 border-zinc-800 text-zinc-500"}`}>
              ISL {vaaniReady ? "READY" : "LOADING"}
            </span>
            {vision.error && (
              <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border font-mono text-[10px] uppercase tracking-[0.12em] font-semibold bg-red-500/15 border-red-500/40 text-red-300 max-w-[180px] truncate" title={vision.error}>
                ⚠ {vision.error.slice(0, 30)}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border font-mono text-[10px] uppercase tracking-[0.12em] font-semibold bg-cyan-400/10 border-cyan-400/30 text-cyan-300">
              {recentApiCalls}/MIN
            </span>
          </div>
        </div>

        {/* Sub-bar — controls */}
        <div className="flex items-center gap-2 px-4 sm:px-5 py-2 border-t border-zinc-900 bg-zinc-950/60 overflow-x-auto">
          {!stream ? (
            <button onClick={handleStart} className="bg-amber-400 hover:bg-amber-300 text-black font-bold text-xs uppercase tracking-wider px-4 py-2 rounded-sm flex items-center gap-2 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" />
              START THE BOOTH
            </button>
          ) : (
            <button onClick={handleStop} className="bg-red-600 hover:bg-red-500 text-white font-bold text-xs uppercase tracking-wider px-4 py-2 rounded-sm flex items-center gap-2 shrink-0">
              ■ STOP
            </button>
          )}

          <div className="h-6 w-px bg-zinc-800 mx-1 shrink-0" />

          {/* Source */}
          <Field label="Src">
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as "camera" | "screen")}
              disabled={!!stream}
              className="bg-transparent text-xs text-zinc-200 outline-none pr-1"
            >
              <option value="camera">📷 Camera</option>
              <option value="screen">🖥️ Screen</option>
            </select>
          </Field>

          {source === "camera" && stream && (
            <button onClick={() => camera.flip()} className="flex items-center gap-1.5 px-3 py-1.5 border border-zinc-800 rounded-sm bg-zinc-950 hover:bg-zinc-900 text-xs text-zinc-300 shrink-0" title="Flip camera">
              <span className="text-amber-400">↻</span>
              <span className="font-mono text-[10px] uppercase tracking-wider">{camera.facing === "environment" ? "BACK" : "FRONT"}</span>
            </button>
          )}

          <Field label="Mode">
            <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} className="bg-transparent text-xs text-zinc-200 outline-none pr-1" title="What is the camera looking at?">
              {Object.entries(MODE_LABELS).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Field>

          <Field label="Persona" accent>
            <select value={persona} onChange={(e) => switchPersona(e.target.value as Persona)} className="bg-transparent text-xs text-amber-300 outline-none pr-1">
              {Object.entries(PERSONA_LABELS).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
            </select>
          </Field>

          <div className="h-6 w-px bg-zinc-800 mx-1 shrink-0" />

          <div className="flex items-stretch border border-zinc-800 rounded-sm overflow-hidden bg-zinc-950 shrink-0">
            <span className="px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-wider text-zinc-500 bg-black border-r border-zinc-800 flex items-center">Room</span>
            <input value={room} onChange={(e) => setRoom(e.target.value)} className="px-2.5 py-1.5 bg-transparent text-xs font-mono text-amber-300 outline-none w-28" placeholder="room" />
          </div>

          <div className="ml-auto shrink-0 relative">
            <button onClick={handleShare} disabled={!viewerUrl} className="bg-white hover:bg-zinc-200 disabled:opacity-30 text-black font-bold text-xs uppercase tracking-[0.1em] px-4 py-2 rounded-sm flex items-center gap-2" title="Share the viewer URL">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v13" stroke="currentColor" strokeWidth="2" strokeLinecap="square" /></svg>
              SHARE INVITE
            </button>
            {shareToast && (
              <span className="absolute -top-8 right-0 bg-emerald-500 text-white text-[10px] uppercase tracking-wider font-mono font-bold px-2 py-1 rounded-sm whitespace-nowrap">
                Copied!
              </span>
            )}
          </div>
        </div>
      </div>

      {startError && <Warning>{startError}</Warning>}
      {audio.state === "error" && <Warning>{startProblem("microphone", audio.error)}</Warning>}
      {roomTaken && (
        <Warning>
          Another booth is live in the room “{room}”, so viewers do not get your lines. Type a different room name above.
        </Warning>
      )}

      {/* MAIN GRID */}
      <div className="grid grid-cols-12 gap-4 p-4">
        {/* LEFT */}
        <section className="col-span-12 lg:col-span-8 space-y-4">
          {/* Program monitor header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500">PROGRAM · PGM</span>
              <span className="h-px w-8 bg-zinc-800" />
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-amber-400">
                {source === "camera" ? `CAM · ${camera.facing === "environment" ? "BACK" : "FRONT"}` : "SCREEN"}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-500">
              <span>{live ? "STREAMING" : "STANDBY"}</span><span>·</span><span>1.0 FPS → VISION</span>
            </div>
          </div>

          {/* Video frame — corner brackets */}
          <div className="relative">
            <span className="absolute -top-px -left-px w-3 h-3 border-t-2 border-l-2 border-amber-400 z-10" />
            <span className="absolute -top-px -right-px w-3 h-3 border-t-2 border-r-2 border-amber-400 z-10" />
            <span className="absolute -bottom-px -left-px w-3 h-3 border-b-2 border-l-2 border-amber-400 z-10" />
            <span className="absolute -bottom-px -right-px w-3 h-3 border-b-2 border-r-2 border-amber-400 z-10" />
            <div className="relative aspect-video bg-zinc-950 rounded-md overflow-hidden border border-zinc-900">
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-contain" />
              <canvas ref={canvasRef} className="hidden" />

              {!stream && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-600">
                  <div className="w-10 h-10 rounded-full border border-zinc-800 flex items-center justify-center">
                    <span className="w-2 h-2 rounded-full bg-zinc-700" />
                  </div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.25em]">Standby · Press Start The Booth</p>
                </div>
              )}

              {/* LIVE chip */}
              {live && (
                <div className="absolute top-3 left-3 flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 bg-red-500 text-white font-mono font-bold uppercase tracking-[0.15em] text-[10px] px-1.5 py-0.5 rounded-sm">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    LIVE
                  </span>
                </div>
              )}

              {/* Persona chip */}
              <div className="absolute top-3 right-3">
                <span className="font-mono text-[10px] uppercase tracking-wider bg-black/70 backdrop-blur border border-amber-400/40 text-amber-300 px-2 py-1 rounded-sm">
                  VOICE · {PERSONA_LABELS[persona]}
                </span>
              </div>

              {/* Lower-third scoreboard */}
              {scoreboard?.score && (
                <div className="absolute bottom-3 left-3 right-3">
                  <div className="bg-black/85 backdrop-blur border-l-2 border-amber-400 flex items-stretch text-sm">
                    <div className="flex items-center gap-3 px-4 py-2 flex-1">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">SCORE</span>
                      <span className="font-mono text-amber-400">{scoreboard.score}</span>
                    </div>
                    {scoreboard.bowler && (
                      <div className="flex items-center gap-2 px-4 py-2 border-l border-zinc-800">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">BOWLER</span>
                        <span className="text-zinc-200 text-sm">{scoreboard.bowler}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Agent grid */}
          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-400">AGENT BUS</span>
              <span className="font-mono text-[10px] text-zinc-700">/ 6 channels</span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[10px] text-zinc-500">
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />OK</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />WAIT</span>
              <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-red-500" />ERR</span>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
            {["Vision", "Stat", "Director", "Crowd", "Translator", "ISL Listener"].map((a) => {
              const l = agentLogs[a];
              const stateBorder = l?.status === "ok" ? "border-emerald-500/40 bg-emerald-500/5"
                                : l?.status === "err" ? "border-red-500/50 bg-red-500/10"
                                : l?.status === "wait" ? "border-amber-400/40 bg-amber-400/5"
                                : "border-zinc-900 bg-zinc-950";
              const dotColor = l?.status === "ok" ? "bg-emerald-400"
                             : l?.status === "err" ? "bg-red-500"
                             : l?.status === "wait" ? "bg-amber-400 animate-pulse"
                             : "bg-zinc-700";
              return (
                <div key={a} className={`relative border rounded-md overflow-hidden ${stateBorder}`}>
                  <div className="flex items-center justify-between px-3 py-2 border-b border-white/5 bg-black/30">
                    <div className="flex items-center gap-2">
                      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                      <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-300 font-semibold">{a}</span>
                    </div>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">{AGENT_MODELS[a]}</span>
                  </div>
                  <div className="p-3 min-h-[78px]">
                    <p className="text-[12px] leading-snug text-zinc-200 line-clamp-3 break-words">
                      {l?.output ?? "—"}
                    </p>
                  </div>
                  <div className="px-3 py-1.5 border-t border-white/5 bg-black/30 flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-zinc-600">
                    <span>{l ? `${Math.round((Date.now() - l.ts) / 1000)}s ago` : "idle"}</span>
                    <span className={
                      l?.status === "ok" ? "text-emerald-400"
                      : l?.status === "err" ? "text-red-400"
                      : l?.status === "wait" ? "text-amber-400" : ""
                    }>
                      {l?.status?.toUpperCase() ?? "—"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Telemetry */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="border border-zinc-900 bg-zinc-950 rounded-md p-3">
              <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500 mb-1">Reactions / 5s</div>
              <div className="text-3xl font-black tracking-[-0.04em] leading-none text-cyan-400" style={{ fontFamily: fontDisplay, fontStretch: "75%" }}>
                {recentReactionCount}
              </div>
              <div className="mt-2.5 flex gap-0.5 text-base h-6 items-center overflow-hidden">
                {reactions.slice(-12).map((r, i) => (<span key={i}>{r.emoji}</span>))}
                {reactions.length === 0 && <span className="font-mono text-[10px] text-zinc-700 uppercase tracking-wider">no reactions yet</span>}
              </div>
            </div>
            <div className="border border-zinc-900 bg-zinc-950 rounded-md p-3">
              <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500 mb-1">Gemini Req / Min</div>
              <div className={`text-3xl font-black tracking-[-0.04em] leading-none ${recentApiCalls > CALLS_PER_MINUTE * 0.8 ? "text-amber-400" : "text-emerald-400"}`} style={{ fontFamily: fontDisplay, fontStretch: "75%" }}>
                {recentApiCalls}
              </div>
              <div className="mt-2.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                budget · {CALLS_PER_MINUTE}/min · paid tier
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT */}
        <aside className="col-span-12 lg:col-span-4 space-y-4">
          {/* ISL avatar */}
          <div className="relative rounded-xl border border-zinc-800/80 bg-zinc-950/80 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-900 bg-zinc-950">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">ISL AVATAR · VAANI</span>
              <span className={`font-mono text-[10px] ${vaaniReady ? "text-emerald-400" : "text-amber-400"}`}>
                {vaaniReady ? "READY" : "LOADING"}
              </span>
            </div>
            <iframe
              ref={vaaniIframeRef}
              src={VAANI_EMBED_URL}
              allow="autoplay"
              className="w-full aspect-[3/4] bg-black"
            />
          </div>

          {/* QR + Share — judges entry point */}
          <div className="relative bg-amber-400 text-black rounded-md p-5 overflow-hidden">
            <div className="absolute inset-0 opacity-10 pointer-events-none" style={{ backgroundImage: "repeating-linear-gradient(45deg, #000 0, #000 1px, transparent 1px, transparent 8px)" }} />
            <div className="relative">
              <div className="flex items-start justify-between mb-3">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.25em] font-bold">VIEWERS · SCAN</div>
                  <div className="text-2xl font-black tracking-[-0.03em] leading-none mt-1" style={{ fontFamily: fontDisplay, fontStretch: "75%" }}>
                    JOIN THE ROOM
                  </div>
                </div>
                <span className="font-mono text-[10px] font-bold bg-black text-amber-400 px-2 py-1 rounded-sm">
                  {recentReactionCount > 0 ? "● LIVE" : "STANDBY"}
                </span>
              </div>

              <div className="flex gap-4 items-center">
                <div className="bg-black p-2 rounded-sm shrink-0">
                  {viewerUrl && <QRCodeSVG value={viewerUrl} size={120} bgColor="#000000" fgColor="#fbbf24" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-mono text-[10px] uppercase tracking-wider opacity-70 mb-1">URL</div>
                  <div className="font-mono text-[11px] break-all leading-tight">{viewerUrl}</div>
                  <button onClick={handleShare} className="mt-3 bg-black text-amber-400 font-bold text-xs uppercase tracking-wider px-3 py-2 rounded-sm w-full flex items-center justify-center gap-2 hover:bg-zinc-900 transition">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v13" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" /></svg>
                    COPY LINK
                  </button>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mx-4 mt-4 px-4 py-3 rounded-md border border-red-500/40 bg-red-500/15 text-sm text-red-300">
      {children}
    </p>
  );
}

function Field({ label, accent, children }: { label: string; accent?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-stretch border border-zinc-800 rounded-sm overflow-hidden bg-zinc-950 shrink-0">
      <span className="px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-wider text-zinc-500 bg-black border-r border-zinc-800 flex items-center">{label}</span>
      <span className={`px-2.5 py-1.5 text-xs flex items-center ${accent ? "text-amber-300" : "text-zinc-200"}`}>
        {children}
      </span>
    </div>
  );
}
