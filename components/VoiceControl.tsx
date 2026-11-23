"use client";

import { useEffect, useRef, useState } from "react";
import type { VoiceChat } from "@/lib/client/use-voice-chat";
import {
  CloseIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  VolumeIcon,
} from "./icons";

interface VoiceControlProps {
  voice: VoiceChat;
}

function statusLabel(voice: VoiceChat): string {
  if (voice.status === "connected") {
    return voice.muted ? "Voice chat, muted" : "Voice chat, live";
  }
  if (voice.status === "connecting") return "Connecting voice chat";
  if (voice.status === "reconnecting") return "Voice chat reconnecting";
  if (voice.status === "error") return "Voice chat unavailable, open controls";
  return "Open voice chat";
}

export function VoiceControl({ voice }: VoiceControlProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const live =
    voice.status === "connected" || voice.status === "reconnecting";
  const connecting = voice.status === "connecting";
  const speaking = voice.participants.some((person) => person.speaking);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    const frame = window.requestAnimationFrame(() => closeRef.current?.focus());
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.cancelAnimationFrame(frame);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div className="voice-control">
      <button
        ref={triggerRef}
        type="button"
        className={[
          "voice-trigger",
          live ? "is-live" : "",
          speaking ? "is-speaking" : "",
          voice.status === "error" ? "is-error" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={() => setOpen((current) => !current)}
        aria-label={statusLabel(voice)}
        aria-expanded={open}
        aria-controls="voice-chat-panel"
        title={statusLabel(voice)}
      >
        <span className="voice-trigger__icon">
          {connecting ? (
            <span className="voice-spinner" aria-hidden />
          ) : voice.muted && live ? (
            <MicOffIcon />
          ) : (
            <MicIcon />
          )}
        </span>
        <span className="voice-trigger__label">Voice</span>
        {live && (
          <span className="voice-trigger__count" aria-hidden>
            {voice.participants.length || 1}
          </span>
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            className="voice-backdrop"
            aria-label="Close voice chat"
            onClick={close}
          />
          <div
            id="voice-chat-panel"
            className="voice-panel"
            role="dialog"
            aria-label="Voice chat"
          >
            <header className="voice-panel__header">
              <div>
                <p className="voice-panel__eyebrow">Room audio</p>
                <h2>Voice chat</h2>
              </div>
              <button
                ref={closeRef}
                type="button"
                className="icon-button voice-panel__close"
                onClick={close}
                aria-label="Close voice chat"
              >
                <CloseIcon />
              </button>
            </header>

            {connecting && (
              <div className="voice-connecting" role="status">
                <span className="voice-spinner" aria-hidden />
                <div>
                  <strong>Joining voice…</strong>
                  <p>Allow microphone access if your browser asks.</p>
                </div>
              </div>
            )}

            {live && (
              <>
                <div className="voice-live-line" aria-live="polite">
                  <span
                    className={`voice-live-dot${voice.status === "reconnecting" ? " is-pending" : ""}`}
                  />
                  <strong>
                    {voice.status === "reconnecting"
                      ? "Reconnecting…"
                      : `${voice.participants.length || 1} in voice`}
                  </strong>
                  <span className="voice-live-line__hint">Audio only</span>
                </div>

                {voice.audioBlocked && (
                  <div className="voice-audio-warning">
                    <VolumeIcon />
                    <p>Your browser paused the audio. Tap to hear the room.</p>
                    <button
                      type="button"
                      className="btn btn--primary btn--compact"
                      onClick={voice.resumeAudio}
                    >
                      Tap to hear
                    </button>
                  </div>
                )}

                {voice.error && (
                  <p className="voice-panel__error" role="alert">
                    {voice.error}
                  </p>
                )}

                {voice.outputSupported ? (
                  <div className="voice-output">
                    <label htmlFor="voice-output-select">Sound from</label>
                    <select
                      id="voice-output-select"
                      value={voice.audioOutputId}
                      onChange={(event) =>
                        voice.selectAudioOutput(event.target.value)
                      }
                      disabled={voice.status === "reconnecting"}
                    >
                      <option value="">Automatic (recommended)</option>
                      {voice.audioOutputs.map((output) => (
                        <option key={output.deviceId} value={output.deviceId}>
                          {output.label}
                        </option>
                      ))}
                    </select>
                    {voice.audioOutputs.length === 0 && (
                      <p className="voice-output__hint">
                        No separate speaker or earpiece output was found. Your
                        browser will use the connected device.
                      </p>
                    )}
                    {voice.outputError && (
                      <p className="voice-output__error" role="alert">
                        {voice.outputError}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="voice-panel__note voice-output__note">
                    Your browser chooses the output automatically. Use your
                    phone&apos;s sound settings or a connected Bluetooth device
                    to switch between speaker and earpiece.
                  </p>
                )}

                <ul className="voice-people" aria-label="People in voice chat">
                  {voice.participants.map((person) => (
                    <li
                      key={person.identity}
                      className={`voice-person${person.speaking ? " is-speaking" : ""}`}
                    >
                      <span className="voice-person__avatar" aria-hidden>
                        {(person.isLocal ? "Y" : person.name.slice(0, 1)).toUpperCase()}
                      </span>
                      <span className="voice-person__copy">
                        <strong>{person.isLocal ? "You" : person.name}</strong>
                        <small>
                          {person.speaking
                            ? "Speaking…"
                            : person.micEnabled
                              ? "Mic on"
                              : "Muted"}
                        </small>
                      </span>
                      <span className="voice-person__bars" aria-hidden>
                        <i />
                        <i />
                        <i />
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="voice-actions">
                  <button
                    type="button"
                    className={`btn ${voice.muted ? "btn--primary" : "btn--ghost"}`}
                    onClick={voice.toggleMute}
                    disabled={voice.status === "reconnecting"}
                  >
                    {voice.muted ? <MicIcon /> : <MicOffIcon />}
                    {voice.muted ? "Turn mic on" : "Mute"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost voice-leave"
                    onClick={voice.leave}
                  >
                    <PhoneOffIcon />
                    Leave voice
                  </button>
                </div>
                <p className="voice-panel__note">
                  Keep this open while you play. Closing it won&apos;t leave the call.
                </p>
              </>
            )}

            {!live && !connecting && (
              <>
                <p className="voice-panel__intro">
                  Talk with everyone in this room. Your microphone only starts
                  after you join.
                </p>
                {voice.error && (
                  <p className="voice-panel__error" role="alert">
                    {voice.error}
                  </p>
                )}
                <div className="voice-actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={voice.join}
                  >
                    <MicIcon />
                    {voice.status === "error" ? "Try again" : "Join voice chat"}
                  </button>
                </div>
                <p className="voice-panel__note">
                  Audio only. You can mute or leave whenever you want.
                </p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
