"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { COLORS } from "@/lib/game/config";
import type { RoomView } from "@/lib/game/view";
import { inviteUrl } from "@/lib/client/session";
import type { VoiceChat } from "@/lib/client/use-voice-chat";
import {
  CloseIcon,
  CopyIcon,
  ShareIcon,
  SparkIcon,
  UsersIcon,
} from "./icons";
import { VoiceControl } from "./VoiceControl";

interface LobbyProps {
  view: RoomView;
  busy: boolean;
  error: string | null;
  stale: boolean;
  voice: VoiceChat;
  onStart: () => void;
  onLeave: () => void;
}

export function Lobby({
  view,
  busy,
  error,
  stale,
  voice,
  onStart,
  onLeave,
}: LobbyProps) {
  const [link, setLink] = useState(`/room/${view.code}`);
  const [copied, setCopied] = useState(false);
  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    setLink(inviteUrl(view.code));
  }, [view.code]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const area = document.createElement("textarea");
      area.value = link;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
  };

  const shareLink = async () => {
    try {
      await navigator.share({
        title: "Join my Oops! room",
        text: `Join my Oops! room ${view.code}`,
        url: link,
      });
    } catch {
      // The user closed the share sheet; copying is still available.
    }
  };

  const enoughPlayers = view.players.length >= 2;
  const isFull = view.players.length >= view.capacity;

  return (
    <div className="lobby-screen">
      <header className="room-header">
        <button
          type="button"
          className="icon-button"
          onClick={onLeave}
          aria-label="Leave room"
          title="Leave room"
        >
          <CloseIcon />
        </button>
        <div className="room-brand">
          <span className="room-brand__mark">O</span>
          <span>Oops!</span>
        </div>
        <div className="room-header__right">
          <VoiceControl voice={voice} />
          <span className="room-code">{view.code}</span>
          <span className={`live-dot${stale ? " is-stale" : ""}`}>
            {stale ? "Reconnecting" : "Lobby"}
          </span>
        </div>
      </header>

      <main className="lobby">
        <section className="lobby-hero">
          <p className="lobby-hero__eyebrow">
            <SparkIcon /> Room ready
          </p>
          <h1>Room for your friends.</h1>
          <p>
            Share the invite link. Everyone joins on their own phone — no app,
            no dice, just cards.
          </p>
        </section>

        <section className="invite-card">
          <div className="invite-card__top">
            <span className="invite-card__label">Invite link</span>
            <span className="invite-card__code">{view.code}</span>
          </div>
          <div className="invite-card__link">
            <input
              value={link}
              readOnly
              aria-label="Invite link"
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              className="btn btn--primary btn--compact"
              onClick={copyLink}
            >
              <CopyIcon />
              {copied ? "Copied!" : "Copy"}
            </button>
          </div>
          {canShare && (
            <button type="button" className="share-button" onClick={shareLink}>
              <ShareIcon />
              Share via…
            </button>
          )}
        </section>

        <section className="lobby-players">
          <div className="section-heading">
            <div>
              <p className="section-heading__eyebrow">
                <UsersIcon /> Players
              </p>
              <h2>
                {view.players.length} / {view.capacity} joined
              </h2>
            </div>
            <span className={`slot-pill${isFull ? " is-full" : ""}`}>
              {isFull ? "Room full" : `${view.capacity - view.players.length} slots open`}
            </span>
          </div>

          <div className="player-grid">
            {Array.from({ length: view.capacity }, (_, seat) => {
              const player = view.players.find((entry) => entry.seat === seat);
              if (!player) {
                return (
                  <div className="player-slot player-slot--empty" key={seat}>
                    <span className="player-slot__plus">+</span>
                    <span>Open slot</span>
                  </div>
                );
              }
              const color = COLORS[player.color];
              return (
                <div
                  className={`player-slot${player.isYou ? " is-you" : ""}${player.online ? "" : " is-offline"}`}
                  key={player.id}
                  title={player.online ? undefined : `${player.name} is offline`}
                  style={
                    {
                      "--slot-color": color.hex,
                      "--slot-deep": color.deep,
                    } as CSSProperties
                  }
                >
                  <span className="player-slot__avatar">
                    {player.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="player-slot__copy">
                    <strong title={player.name}>{player.name}</strong>
                    <span>
                      {player.isHost ? "Host" : "Player"}
                      {player.isYou ? " · you" : ""}
                      {player.online ? "" : " · offline"}
                    </span>
                  </span>
                  <span className="player-slot__dot" aria-hidden />
                </div>
              );
            })}
          </div>
        </section>

        <section className="lobby-foot">
          {view.me.isHost ? (
            <>
              <button
                type="button"
                className="btn btn--primary btn--wide"
                onClick={onStart}
                disabled={!enoughPlayers || busy}
              >
                <SparkIcon />
                {enoughPlayers ? "Start match" : "Need at least 2 players"}
              </button>
              <p className="lobby-foot__hint">
                {isFull
                  ? "Six players in. Start whenever you're ready."
                  : "You can start with 2 players, or wait for up to 6."}
              </p>
            </>
          ) : (
            <div className="waiting-card">
              <UsersIcon />
              <div>
                <strong>Waiting for the host</strong>
                <span>The match starts as soon as they tap start.</span>
              </div>
            </div>
          )}
          {error && <p className="inline-error">{error}</p>}
        </section>

        <section className="lobby-rules">
          <p>
            <strong>Quick rules:</strong> draw one card, move one pawn, get all
            three pawns home. Captures never give a bonus turn.
          </p>
          <p className="lobby-rules__fine">
            Lost connection? Reopen this invite link on the same phone to rejoin.
          </p>
        </section>
      </main>
    </div>
  );
}
