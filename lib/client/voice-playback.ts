import type { RemoteTrack } from "livekit-client";

/** Own the playback elements independently of the voice control panel. */
export function createVoicePlayback() {
  const elements = new Map<RemoteTrack, HTMLMediaElement>();

  const detach = (track: RemoteTrack) => {
    const element = elements.get(track);
    if (!element) return;
    track.detach(element);
    element.remove();
    elements.delete(track);
  };

  return {
    attach(track: RemoteTrack) {
      if (track.kind !== "audio" || elements.has(track)) return;
      const element = track.attach();
      element.dataset.voiceAudio = "true";
      element.setAttribute("playsinline", "");
      elements.set(track, element);
      document.body.appendChild(element);
    },
    detach,
    clear() {
      for (const track of elements.keys()) detach(track);
    },
  };
}
