import { afterEach, expect, it, vi } from "vitest";
import type { RemoteTrack } from "livekit-client";
import { createVoicePlayback } from "@/lib/client/voice-playback";

afterEach(() => vi.unstubAllGlobals());

it("plays each remote audio track once and removes playback on unsubscribe or leave", () => {
  const appendChild = vi.fn();
  vi.stubGlobal("document", { body: { appendChild } });
  const makeTrack = () => {
    const element = { dataset: {}, setAttribute: vi.fn(), remove: vi.fn() };
    const track = { kind: "audio", attach: vi.fn(() => element), detach: vi.fn() };
    return { element, track, remote: track as unknown as RemoteTrack };
  };
  const first = makeTrack();
  const second = makeTrack();
  const playback = createVoicePlayback();
  playback.attach(first.remote);
  playback.attach(first.remote);
  playback.attach(second.remote);
  expect(first.track.attach).toHaveBeenCalledTimes(1);
  expect(appendChild).toHaveBeenCalledWith(first.element);
  expect(appendChild).toHaveBeenCalledTimes(2);
  playback.detach(first.remote);
  expect(first.track.detach).toHaveBeenCalledWith(first.element);
  expect(first.element.remove).toHaveBeenCalledTimes(1);
  playback.clear();
  playback.clear();
  expect(second.track.detach).toHaveBeenCalledWith(second.element);
  expect(second.element.remove).toHaveBeenCalledTimes(1);
  expect(first.element.remove).toHaveBeenCalledTimes(1);
});

it("does not attach video tracks to voice playback", () => {
  const track = { kind: "video", attach: vi.fn() };
  createVoicePlayback().attach(track as unknown as RemoteTrack);
  expect(track.attach).not.toHaveBeenCalled();
});
