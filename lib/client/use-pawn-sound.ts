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

/** Air sliding along the arrow: filtered noise with a soft falling pitch. */
function makeSlide(context: AudioContext): AudioBuffer {
  const duration = 0.55;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
  const data = buffer.getChannelData(0);
  let low = 0;
  let phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate;
    const progress = t / duration;
    const noise = Math.random() * 2 - 1;
    const cutoff = 260 + 1300 * (1 - progress) ** 2;
    low += (1 - Math.exp((-2 * Math.PI * cutoff) / context.sampleRate)) * (noise - low);
    phase += (2 * Math.PI * (760 - 380 * progress)) / context.sampleRate;
    const envelope = Math.min(1, t / 0.025) * (1 - progress) ** 1.35;
    data[i] = (low * 0.95 + Math.sin(phase) * 0.1) * envelope * 0.5;
  }
  return buffer;
}

/** Deep boom with a short crack, for the bomb card. */
function makeBomb(context: AudioContext): AudioBuffer {
  const duration = 0.7;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
  const data = buffer.getChannelData(0);
  let low = 0;
  let phase = 0;
  let subPhase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate;
    const progress = t / duration;
    const noise = Math.random() * 2 - 1;
    low += 0.08 * (noise - low);
    phase += (2 * Math.PI * (105 - 55 * progress)) / context.sampleRate;
    subPhase += (2 * Math.PI * (52 - 18 * progress)) / context.sampleRate;
    const attack = Math.min(1, t / 0.006);
    const boom = Math.sin(phase) * Math.exp(-t * 6);
    const sub = Math.sin(subPhase) * Math.exp(-t * 3.5) * 0.7;
    const crack = low * Math.exp(-t * 18) * 1.6;
    data[i] = (boom * 0.75 + sub + crack) * attack * 0.55;
  }
  return buffer;
}

/** Two crossing chirps: the two swapped pawns briefly trading places. */
function makeSwap(context: AudioContext): AudioBuffer {
  const duration = 0.42;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
  const data = buffer.getChannelData(0);
  let upPhase = 0;
  let downPhase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate;
    const progress = t / duration;
    upPhase += (2 * Math.PI * (480 + 560 * progress)) / context.sampleRate;
    downPhase += (2 * Math.PI * (1040 - 560 * progress)) / context.sampleRate;
    const attack = Math.min(1, t / 0.008);
    const envelope = attack * Math.exp(-t * 6);
    const tick = (Math.random() * 2 - 1) * Math.exp(-t * 120) * 0.15;
    data[i] = (Math.sin(upPhase) * 0.32 + Math.sin(downPhase) * 0.27) * envelope + tick;
  }
  return buffer;
}

/** Warm rising three-note chime when a pawn reaches home. */
function makeHomeChime(context: AudioContext): AudioBuffer {
  const duration = 1.05;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
  const data = buffer.getChannelData(0);
  const notes = [
    { start: 0, frequency: 523.25, length: 0.62, gain: 0.26 },
    { start: 0.14, frequency: 659.25, length: 0.7, gain: 0.26 },
    { start: 0.28, frequency: 783.99, length: 0.77, gain: 0.32 },
  ];
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate;
    let sample = 0;
    for (const note of notes) {
      const local = t - note.start;
      if (local < 0 || local > note.length) continue;
      const envelope = Math.min(1, local / 0.012) * Math.exp(-local * 4.2);
      const tone =
        Math.sin(2 * Math.PI * note.frequency * local) +
        Math.sin(2 * Math.PI * note.frequency * 2.01 * local) * 0.18 +
        Math.sin(2 * Math.PI * note.frequency * 3.01 * local) * 0.06;
      sample += tone * envelope * note.gain;
    }
    data[i] = Math.tanh(sample * 1.1) * 0.8;
  }
  return buffer;
}

export function usePawnSound(game: PublicGame | null) {
  const previous = useRef<PublicGame | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const knock = useRef<AudioBuffer | null>(null);
  const slide = useRef<AudioBuffer | null>(null);
  const bomb = useRef<AudioBuffer | null>(null);
  const swap = useRef<AudioBuffer | null>(null);
  const homeChime = useRef<AudioBuffer | null>(null);
  const sources = useRef<AudioBufferSourceNode[]>([]);

  useEffect(() => {
    // Mobile browsers require an actual gesture before allowing audio.
    // Unlock silently; a click or card reveal never emits a sound.
    const unlock = () => {
      try {
        if (!audio.current) {
          audio.current = new AudioContext();
          knock.current = makeKnock(audio.current);
          slide.current = makeSlide(audio.current);
          bomb.current = makeBomb(audio.current);
          swap.current = makeSwap(audio.current);
          homeChime.current = makeHomeChime(audio.current);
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
      slide.current = null;
      bomb.current = null;
      swap.current = null;
      homeChime.current = null;
    };
  }, []);

  useEffect(() => {
    const old = previous.current;
    previous.current = game;
    if (!old || !game || old.startedAt !== game.startedAt) return;
    if (document.hidden) return;
    const lastId = old.events.at(-1)?.id ?? 0;
    const fresh = game.events.filter(
      (event) => event.id > lastId && Date.now() - event.at <= 2500,
    );
    if (fresh.length === 0) return;

    const play = (
      buffer: AudioBuffer | null,
      delay = 0,
      lowpass = 0,
    ) => {
      const context = audio.current;
      if (!context || context.state !== "running" || !buffer) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      sources.current.push(source);
      if (lowpass > 0) {
        const filter = context.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = lowpass;
        source.connect(filter).connect(context.destination);
        source.onended = () => {
          source.disconnect();
          filter.disconnect();
          sources.current = sources.current.filter((entry) => entry !== source);
        };
      } else {
        source.connect(context.destination);
        source.onended = () => {
          source.disconnect();
          sources.current = sources.current.filter((entry) => entry !== source);
        };
      }
      source.start(context.currentTime + delay);
    };

    if (fresh.some((event) => event.type === "bomb")) play(bomb.current);
    if (fresh.some((event) => event.type === "swap")) play(swap.current);

    const move = fresh.findLast((event) => event.type === "move");
    if (!move) return;
    // Never replay a backlog when opening/rejoining a room or resuming a tab.
    const before = old.pawns[move.playerId ?? ""];
    const after = game.pawns[move.playerId ?? ""];
    const index = before?.findIndex((p, i) => JSON.stringify(p) !== JSON.stringify(after?.[i])) ?? -1;
    if (index < 0) return;
    const legalMove = old.legalMoves.find(m => m.kind === "number" && m.pawnIndex === index);
    const steps = legalMove?.kind === "number" ? legalMove.path.length + (legalMove.finishes ? 1 : 0)
      : Math.abs(move.card?.kind === "move" ? move.card.value : 1);
    for (const source of sources.current) {
      if (source.buffer === knock.current) {
        try { source.stop(); } catch {}
      }
    }
    sources.current = sources.current.filter(source => source.buffer !== knock.current);
    for (let i = 0; i < Math.min(16, Math.max(1, steps)); i++) {
      play(knock.current, i * 0.11, 850);
    }

    if (fresh.some((event) => event.type === "slide") &&
        legalMove?.kind === "number" && legalMove.slide && !legalMove.slide.blocked) {
      // The pawn reaches the arrow bottom after its walking steps; start the
      // whoosh at that point so it lines up with the visible slide.
      const landing = legalMove.path.findIndex(
        (location) => location.zone === "track" && location.cell === legalMove.slide!.start,
      );
      play(slide.current, 0.07 + Math.max(0, landing) * 0.11);
    }

    if (fresh.some((event) => event.type === "finish") &&
        legalMove?.kind === "number" && legalMove.finishes) {
      // The last walking step is the pawn's arrival on its home marker.
      play(homeChime.current, 0.07 + legalMove.path.length * 0.11 + 0.02);
    }
  }, [game]);
}
