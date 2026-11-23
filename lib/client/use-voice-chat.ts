"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Participant, Room as LiveKitRoom } from "livekit-client";
import { ApiError, voiceTokenRequest, type Session } from "./api";
import { createVoicePlayback } from "./voice-playback";

export type VoiceStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface VoiceParticipant {
  identity: string;
  name: string;
  isLocal: boolean;
  micEnabled: boolean;
  speaking: boolean;
}

export interface VoiceAudioOutput {
  deviceId: string;
  label: string;
}

export interface VoiceChat {
  status: VoiceStatus;
  muted: boolean;
  participants: VoiceParticipant[];
  audioBlocked: boolean;
  error: string | null;
  audioOutputs: VoiceAudioOutput[];
  audioOutputId: string;
  outputSupported: boolean;
  outputError: string | null;
  join: () => void;
  leave: () => void;
  toggleMute: () => void;
  resumeAudio: () => void;
  selectAudioOutput: (deviceId: string) => void;
  refreshAudioOutputs: () => void;
}

interface UseVoiceChatOptions {
  code: string;
  session: Session | null;
}

function participantName(participant: Participant): string {
  const name = participant.name?.trim();
  return name || "Player";
}

function snapshot(room: LiveKitRoom): VoiceParticipant[] {
  const peers = [
    room.localParticipant,
    ...Array.from(room.remoteParticipants.values()),
  ];
  return peers.map((participant) => ({
    identity: participant.identity,
    name: participantName(participant),
    isLocal: participant === room.localParticipant,
    micEnabled: participant.isMicrophoneEnabled,
    speaking: participant.isSpeaking,
  }));
}

function errorName(cause: unknown): string {
  if (typeof cause === "object" && cause !== null && "name" in cause) {
    return String((cause as { name?: unknown }).name ?? "");
  }
  return "";
}

function microphoneError(cause: unknown): string {
  const name = errorName(cause);
  if (
    name === "NotAllowedError" ||
    name === "PermissionDeniedError" ||
    name === "SecurityError"
  ) {
    return "Microphone access is blocked. Allow mic permission in your browser, then try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. You can still listen to the room.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your microphone is busy in another app. Close it and try again.";
  }
  if (cause instanceof Error && cause.message) {
    return cause.message;
  }
  return "The microphone could not start. You can still listen to the room.";
}

/** Chromium can route media elements to a chosen output; Safari lets the OS decide. */
function outputRoutingSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.enumerateDevices === "function" &&
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype
  );
}

function connectionError(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 503 || cause.code === "voice_unavailable") {
      return "Voice chat isn't configured on this server yet.";
    }
    if (cause.status === 401 || cause.status === 404) {
      return "Your room session has expired. Rejoin the room to use voice.";
    }
    return cause.message;
  }
  if (cause instanceof Error && cause.message) {
    return `Couldn't connect to voice chat. ${cause.message}`;
  }
  return "Couldn't connect to voice chat. Check your connection and try again.";
}

export function useVoiceChat({
  code,
  session,
}: UseVoiceChatOptions): VoiceChat {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [muted, setMuted] = useState(true);
  const [participants, setParticipants] = useState<VoiceParticipant[]>([]);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioOutputs, setAudioOutputs] = useState<VoiceAudioOutput[]>([]);
  const [audioOutputId, setAudioOutputId] = useState("");
  const [outputSupported, setOutputSupported] = useState(false);
  const [outputError, setOutputError] = useState<string | null>(null);

  const roomRef = useRef<LiveKitRoom | null>(null);
  const statusRef = useRef<VoiceStatus>("idle");
  const attemptRef = useRef(0);
  const joiningRef = useRef(false);
  const muteBusyRef = useRef(false);
  const connectedRef = useRef(false);
  const mountedRef = useRef(true);
  const playbackCleanupRef = useRef<(() => void) | null>(null);

  const setVoiceStatus = useCallback((next: VoiceStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const resetState = useCallback(() => {
    if (!mountedRef.current) return;
    setVoiceStatus("idle");
    setMuted(true);
    setParticipants([]);
    setAudioBlocked(false);
    setError(null);
    setAudioOutputId("");
    setOutputError(null);
  }, [setVoiceStatus]);

  const refreshAudioOutputs = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    void navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (!mountedRef.current) return;
        setAudioOutputs(
          devices
            .filter(
              (device) =>
                device.kind === "audiooutput" &&
                device.deviceId.length > 0 &&
                device.deviceId !== "default",
            )
            .map((device, index) => ({
              deviceId: device.deviceId,
              label: device.label.trim() || `Audio output ${index + 1}`,
            })),
        );
      })
      .catch(() => {
        // Labels stay hidden until the user grants microphone permission.
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const supported = outputRoutingSupported();
    setOutputSupported(supported);
    if (!supported) return;
    refreshAudioOutputs();
    const media = navigator.mediaDevices;
    const onChange = () => refreshAudioOutputs();
    media.addEventListener("devicechange", onChange);
    return () => media.removeEventListener("devicechange", onChange);
  }, [refreshAudioOutputs]);

  useEffect(() => {
    const disconnect = () => {
      attemptRef.current += 1;
      joiningRef.current = false;
      connectedRef.current = false;
      const room = roomRef.current;
      roomRef.current = null;
      playbackCleanupRef.current?.();
      playbackCleanupRef.current = null;
      if (room) {
        room.removeAllListeners();
        void room.disconnect().catch(() => {
          // The socket is already gone.
        });
      }
    };

    // A new session/room always starts with a fresh voice connection.
    disconnect();
    resetState();
    return disconnect;
  }, [code, session?.playerId, resetState]);

  const join = useCallback(() => {
    if (
      !session ||
      joiningRef.current ||
      roomRef.current ||
      statusRef.current === "connected" ||
      statusRef.current === "reconnecting"
    ) {
      return;
    }

    joiningRef.current = true;
    const attempt = ++attemptRef.current;
    setVoiceStatus("connecting");
    setError(null);

    void (async () => {
      let room: LiveKitRoom | null = null;
      try {
        const credentials = await voiceTokenRequest(code, session);
        if (attempt !== attemptRef.current || !mountedRef.current) return;

        const { Room, RoomEvent } = await import("livekit-client");
        if (attempt !== attemptRef.current || !mountedRef.current) return;

        const activeRoom = new Room({
          adaptiveStream: false,
          dynacast: false,
          disconnectOnPageLeave: true,
          audioCaptureDefaults: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        room = activeRoom;
        roomRef.current = activeRoom;
        const playback = createVoicePlayback();
        playbackCleanupRef.current = playback.clear;

        const sync = () => {
          if (!mountedRef.current || roomRef.current !== activeRoom) return;
          setParticipants(snapshot(activeRoom));
          setMuted(!activeRoom.localParticipant.isMicrophoneEnabled);
        };

        activeRoom.on(RoomEvent.Connected, () => {
          if (roomRef.current !== activeRoom) return;
          connectedRef.current = true;
          setVoiceStatus("connected");
          sync();
          void activeRoom.startAudio().catch(() => {
            if (mountedRef.current && roomRef.current === activeRoom) {
              setAudioBlocked(true);
            }
          });
        });

        activeRoom.on(RoomEvent.Disconnected, () => {
          playback.clear();
          if (roomRef.current !== activeRoom) return;
          roomRef.current = null;
          connectedRef.current = false;
          if (attempt !== attemptRef.current) return;
          setVoiceStatus("error");
          setMuted(true);
          setParticipants([]);
          setError("Voice chat disconnected. Tap voice to rejoin.");
        });

        activeRoom.on(RoomEvent.Reconnecting, () => {
          if (roomRef.current !== activeRoom) return;
          connectedRef.current = false;
          setVoiceStatus("reconnecting");
        });

        activeRoom.on(RoomEvent.Reconnected, () => {
          if (roomRef.current !== activeRoom) return;
          connectedRef.current = true;
          setVoiceStatus("connected");
          sync();
        });

        activeRoom.on(RoomEvent.ActiveDeviceChanged, (kind, deviceId) => {
          if (kind !== "audiooutput" || roomRef.current !== activeRoom) return;
          setAudioOutputId(deviceId === "default" ? "" : deviceId);
        });

        activeRoom.on(RoomEvent.ParticipantConnected, sync);
        activeRoom.on(RoomEvent.ParticipantDisconnected, sync);
        activeRoom.on(RoomEvent.TrackSubscribed, (track) => {
          if (roomRef.current !== activeRoom) return;
          playback.attach(track);
          sync();
        });
        activeRoom.on(RoomEvent.TrackUnsubscribed, (track) => {
          playback.detach(track);
          sync();
        });
        activeRoom.on(RoomEvent.TrackMuted, sync);
        activeRoom.on(RoomEvent.TrackUnmuted, sync);
        activeRoom.on(RoomEvent.LocalTrackPublished, sync);
        activeRoom.on(RoomEvent.LocalTrackUnpublished, sync);
        activeRoom.on(RoomEvent.ActiveSpeakersChanged, sync);
        activeRoom.on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (!mountedRef.current || roomRef.current !== activeRoom) return;
          setAudioBlocked(!activeRoom.canPlaybackAudio);
        });
        activeRoom.on(RoomEvent.MediaDevicesError, (cause) => {
          if (!mountedRef.current || roomRef.current !== activeRoom) return;
          setError(microphoneError(cause));
        });

        await activeRoom.connect(credentials.url, credentials.token);
        if (
          attempt !== attemptRef.current ||
          roomRef.current !== activeRoom ||
          !mountedRef.current
        ) {
          activeRoom.removeAllListeners();
          void activeRoom.disconnect().catch(() => {});
          return;
        }

        connectedRef.current = true;
        setVoiceStatus("connected");
        sync();
        if (audioOutputId && outputRoutingSupported()) {
          try {
            await activeRoom.switchActiveDevice("audiooutput", audioOutputId);
          } catch {
            if (mountedRef.current && roomRef.current === activeRoom) {
              setAudioOutputId("");
              setOutputError("Couldn't keep the previous audio output. Using the default.");
            }
          }
        }
        try {
          await activeRoom.startAudio();
        } catch {
          if (mountedRef.current && roomRef.current === activeRoom) {
            setAudioBlocked(true);
          }
        }
        if (mountedRef.current && roomRef.current === activeRoom) {
          setAudioBlocked(!activeRoom.canPlaybackAudio);
        }

        try {
          await activeRoom.localParticipant.setMicrophoneEnabled(true);
          if (mountedRef.current && roomRef.current === activeRoom) {
            setMuted(!activeRoom.localParticipant.isMicrophoneEnabled);
            setError(null);
            sync();
            // Device labels become available once mic permission is granted.
            refreshAudioOutputs();
          }
        } catch (cause) {
          if (mountedRef.current && roomRef.current === activeRoom) {
            setMuted(true);
            setError(microphoneError(cause));
          }
        }
      } catch (cause) {
        if (roomRef.current === room) {
          playbackCleanupRef.current?.();
          playbackCleanupRef.current = null;
          roomRef.current = null;
          connectedRef.current = false;
        }
        if (room) {
          room.removeAllListeners();
          void room.disconnect().catch(() => {});
        }
        if (attempt !== attemptRef.current || !mountedRef.current) return;
        setVoiceStatus("error");
        setMuted(true);
        setParticipants([]);
        setError(connectionError(cause));
      } finally {
        joiningRef.current = false;
      }
    })();
  }, [audioOutputId, code, refreshAudioOutputs, session, setVoiceStatus]);

  const leave = useCallback(() => {
    attemptRef.current += 1;
    joiningRef.current = false;
    connectedRef.current = false;
    const room = roomRef.current;
    roomRef.current = null;
    playbackCleanupRef.current?.();
    playbackCleanupRef.current = null;
    if (room) {
      room.removeAllListeners();
      void room.disconnect().catch(() => {
        // The connection may already be closed.
      });
    }
    resetState();
  }, [resetState]);

  const toggleMute = useCallback(() => {
    const room = roomRef.current;
    if (!room || !connectedRef.current || muteBusyRef.current) return;
    muteBusyRef.current = true;
    const enable = !room.localParticipant.isMicrophoneEnabled;
    void room.localParticipant
      .setMicrophoneEnabled(enable)
      .then(() => {
        if (!mountedRef.current || roomRef.current !== room) return;
        setMuted(!room.localParticipant.isMicrophoneEnabled);
        setParticipants(snapshot(room));
        setError(null);
      })
      .catch((cause) => {
        if (!mountedRef.current || roomRef.current !== room) return;
        setMuted(true);
        setError(microphoneError(cause));
      })
      .finally(() => {
        muteBusyRef.current = false;
      });
  }, []);

  const resumeAudio = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    void room
      .startAudio()
      .then(() => {
        if (mountedRef.current && roomRef.current === room) {
          setAudioBlocked(!room.canPlaybackAudio);
        }
      })
      .catch(() => {
        if (mountedRef.current && roomRef.current === room) {
          setAudioBlocked(true);
        }
      });
  }, []);

  const selectAudioOutput = useCallback((deviceId: string) => {
    setAudioOutputId(deviceId);
    setOutputError(null);
    const room = roomRef.current;
    if (!room || !connectedRef.current) return;
    if (!outputRoutingSupported()) {
      setOutputError("This browser doesn't let the app choose the audio output.");
      return;
    }
    void room
      .switchActiveDevice("audiooutput", deviceId)
      .then((switched) => {
        if (!mountedRef.current || roomRef.current !== room) return;
        if (!switched) {
          setOutputError("Couldn't switch to that output. Try another option.");
        }
      })
      .catch(() => {
        if (!mountedRef.current || roomRef.current !== room) return;
        setOutputError("Couldn't switch audio output. Check your phone's sound settings.");
      });
  }, []);

  return useMemo(
    () => ({
      status,
      muted,
      participants,
      audioBlocked,
      error,
      audioOutputs,
      audioOutputId,
      outputSupported,
      outputError,
      join,
      leave,
      toggleMute,
      resumeAudio,
      selectAudioOutput,
      refreshAudioOutputs,
    }),
    [
      status,
      muted,
      participants,
      audioBlocked,
      error,
      audioOutputs,
      audioOutputId,
      outputSupported,
      outputError,
      join,
      leave,
      toggleMute,
      resumeAudio,
      selectAudioOutput,
      refreshAudioOutputs,
    ],
  );
}
