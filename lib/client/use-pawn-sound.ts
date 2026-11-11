"use client";

import { useEffect, useRef } from "react";
import type { PublicGame } from "@/lib/game/view";

/** A short, low wooden knock. No audio files, music, or interface sounds. */
function makeKnock(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.085), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate;
    const attack = Math.min(1, t / 0.0015);
    const body = Math.sin(2 * Math.PI * 145 * t) * Math.exp(-t * 65);
    const overtone = Math.sin(2 * Math.PI * 310 * t) * Math.exp(-t * 105) * 0.22;
    const tap = (Math.random() * 2 - 1) * Math.exp(-t * 240) * 0.12;
    data[i] = (body + overtone + tap) * attack * 0.42;
  }
  return buffer;
}

export function usePawnSound(game: PublicGame | null) {
  const previous = useRef<PublicGame | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const knock = useRef<AudioBuffer | null>(null);
  const sources = useRef<AudioBufferSourceNode[]>([]);

  useEffect(() => {
    // Mobile browsers require an actual gesture before allowing audio.
    // Unlock silently; a click or card reveal never emits a sound.
    const unlock = () => {
      try {
        if (!audio.current) {
          audio.current = new AudioContext();
          knock.current = makeKnock(audio.current);
        }
        if (audio.current.state === "suspended") void audio.current.resume().catch(() => {});
      } catch { /* Audio unavailable: gameplay remains usable. */ }
    };
    const stop = () => {
      for (const source of sources.current) {
        try { source.stop(); } catch { /* Already ended. */ }
      }
      sources.current = [];
    };
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener("pointerdown", unlock, { passive: true });
    document.addEventListener("keydown", unlock);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
      if (audio.current) void audio.current.close().catch(() => {});
      audio.current = null;
      knock.current = null;
    };
  }, []);

  useEffect(() => {
    const old = previous.current;
    previous.current = game;
    if (!old || !game || old.startedAt !== game.startedAt) return;
    const lastId = old.events.at(-1)?.id ?? 0;
    const move = game.events.findLast(e => e.id > lastId && e.type === "move");
    // Never replay a backlog when opening/rejoining a room or resuming a tab.
    if (!move || Date.now() - move.at > 2500 || document.hidden) return;
    const context = audio.current;
    if (!context || context.state !== "running" || !knock.current) return;
    const before = old.pawns[move.playerId ?? ""];
    const after = game.pawns[move.playerId ?? ""];
    const index = before?.findIndex((p, i) => JSON.stringify(p) !== JSON.stringify(after?.[i])) ?? -1;
    if (index < 0) return;
    const legalMove = old.legalMoves.find(m => m.kind === "number" && m.pawnIndex === index);
    const steps = before[index].zone === "reserve" ? 1
      : legalMove?.kind === "number" ? legalMove.path.length + (legalMove.finishes ? 1 : 0)
      : Math.abs(move.card?.kind === "move" ? move.card.value : 1);
    for (const source of sources.current) { try { source.stop(); } catch {} }
    sources.current = [];
    for (let i = 0; i < Math.min(16, Math.max(1, steps)); i++) {
      const source = context.createBufferSource();
      source.buffer = knock.current;
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 850;
      source.connect(filter).connect(context.destination);
      sources.current.push(source);
      source.onended = () => { source.disconnect(); filter.disconnect(); sources.current = sources.current.filter(s => s !== source); };
      source.start(context.currentTime + i * 0.11);
    }
  }, [game]);
}
