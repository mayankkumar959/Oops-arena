"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { COLORS, pawnKey } from "@/lib/game/config";
import type {
  BombMove,
  EventType,
  NumberMove,
  SwapMove,
} from "@/lib/game/types";
import type { RoomView } from "@/lib/game/view";
import type { ActionPayload } from "@/lib/client/api";
import type { VoiceChat } from "@/lib/client/use-voice-chat";
import { Board } from "./Board";
import { CardFace, DeckBack } from "./CardFace";
import { ArrowRightIcon, CloseIcon, SparkIcon } from "./icons";
import { usePawnSound } from "@/lib/client/use-pawn-sound";
import { VoiceControl } from "./VoiceControl";

interface GameScreenProps {
  view: RoomView;
  busy: boolean;
  error: string | null;
  stale: boolean;
  voice: VoiceChat;
  onReveal: () => void;
  onAction: (action: ActionPayload) => void;
  onRematch: () => void;
  onExit: () => void;
}

interface ToastState {
  id: number;
  title: string;
  text: string;
  tone: string;
}

const TOAST_META: Partial<
  Record<EventType, { title: string; tone: string }>
> = {
  capture: { title: "Oops!", tone: "coral" },
  bomb: { title: "BOOM!", tone: "orange" },
  swap: { title: "SWAPPING", tone: "violet" },
  finish: { title: "HOME!", tone: "green" },
  slide: { title: "SLIDE!", tone: "blue" },
  unusable: { title: "You can't use this card!", tone: "muted" },
  pass: { title: "Turn passed", tone: "muted" },
};

const TOAST_PRIORITY: EventType[] = [
  "swap",
  "bomb",
  "capture",
  "finish",
  "slide",
  "unusable",
  "pass",
];

const CONFETTI = Array.from({ length: 28 }, (_, index) => ({
  left: `${(index * 37) % 100}%`,
  delay: `${(index % 9) * 0.12}s`,
  duration: `${1.8 + (index % 5) * 0.35}s`,
  color: ["#ff6b6b", "#ffd43b", "#4dabf7", "#51cf66", "#b197fc", "#ffa94d"][
    index % 6
  ],
  rotate: `${(index * 53) % 360}deg`,
}));

function clockLabel(seconds: number): string {
  if (seconds <= 0) return "skipping…";
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return `${minutes}:${rest}`;
}

function TurnClock({ deadline }: { deadline: number }) {
  const [clock, setClock] = useState<number | null>(null);
  useEffect(() => {
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  if (clock === null) return null;
  const seconds = Math.max(0, Math.ceil((deadline - clock) / 1000));
  return <p className={`action-panel__clock${seconds <= 15 ? " is-low" : ""}`} aria-live="off">
    {seconds <= 0 ? "Time up — skipping turn…" : `Auto-skip in ${clockLabel(seconds)}`}
  </p>;
}

export function GameScreen({
  view,
  busy,
  error,
  stale,
  voice,
  onReveal,
  onAction,
  onRematch,
  onExit,
}: GameScreenProps) {
  const game = view.game;
  usePawnSound(game);
  const me = view.me;
  const [selectedPawn, setSelectedPawn] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [turnFlash, setTurnFlash] = useState(false);
  const lastEventId = useRef<number | null>(null);

  const isMyTurn = Boolean(
    game && game.turnPlayerId === me.id && game.phase !== "finished",
  );
  const turnPlayer = game
    ? view.players.find((player) => player.id === game.turnPlayerId)
    : null;
  const card = game?.card ?? null;
  const activeColor = turnPlayer ? COLORS[turnPlayer.color] : COLORS.coral;

  const signature = game
    ? `${game.turnNumber}:${game.phase}:${game.card?.id ?? "none"}`
    : "none";

  useEffect(() => {
    setSelectedPawn(null);
  }, [signature]);

  useEffect(() => {
    if (!isMyTurn) return;
    setTurnFlash(true);
    const timer = window.setTimeout(() => setTurnFlash(false), 1700);
    return () => window.clearTimeout(timer);
  }, [game?.turnNumber, isMyTurn]);


  useEffect(() => {
    // A rematch reuses this component, but event ids restart at 1.
    lastEventId.current = null;
    setToast(null);
    setSelectedPawn(null);
  }, [game?.startedAt]);

  useEffect(() => {
    if (!game) return;
    const latest = game.events.at(-1)?.id ?? 0;
    if (lastEventId.current === null) {
      lastEventId.current = latest;
      return;
    }
    const previous = lastEventId.current;
    lastEventId.current = latest;
    const fresh = game.events.filter((event) => event.id > previous);
    let picked = null;
    for (const type of TOAST_PRIORITY) {
      const match = [...fresh].reverse().find((event) => event.type === type);
      if (match) {
        picked = match;
        break;
      }
    }
    if (!picked) return;
    const meta = TOAST_META[picked.type];
    if (!meta) return;
    setToast({
      id: picked.id,
      title: meta.title,
      text: picked.text,
      tone: meta.tone,
    });
  }, [game]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const numberMoves = useMemo(
    () =>
      (game?.legalMoves ?? []).filter(
        (move): move is NumberMove => move.kind === "number",
      ),
    [game],
  );

  const selectableOwn = useMemo(() => {
    if (!game || !isMyTurn || game.phase !== "awaitingMove" || !card) {
      return [];
    }
    if (card.kind === "move") {
      return [...new Set(numberMoves.map((move) => move.pawnIndex))];
    }
    return [
      ...new Set(
        game.legalMoves.map((move) => move.pawnIndex),
      ),
    ];
  }, [game, isMyTurn, card, numberMoves]);

  const targetKeys = useMemo(() => {
    if (
      !game ||
      !isMyTurn ||
      selectedPawn === null ||
      (card?.kind !== "bomb" && card?.kind !== "swap")
    ) {
      return [];
    }
    return game.legalMoves
      .filter(
        (move): move is BombMove | SwapMove =>
          (move.kind === "bomb" || move.kind === "swap") &&
          move.pawnIndex === selectedPawn,
      )
      .map((move) =>
        pawnKey(move.target.playerId, move.target.pawnIndex),
      );
  }, [game, isMyTurn, selectedPawn, card]);

  const destination = useMemo(() => {
    if (!card || card.kind !== "move" || selectedPawn === null) return null;
    return (
      numberMoves.find((move) => move.pawnIndex === selectedPawn) ?? null
    );
  }, [card, selectedPawn, numberMoves]);

  if (!game) return null;


  const handlePawnTap = (playerId: string, pawnIndex: number) => {
    if (busy || !isMyTurn) return;
    if (playerId === me.id) {
      if (!selectableOwn.includes(pawnIndex)) return;
      if (card?.kind === "move") {
        setSelectedPawn((current) =>
          current === pawnIndex ? null : pawnIndex,
        );
      } else {
        setSelectedPawn(pawnIndex);
      }
      return;
    }
    if (
      (card?.kind === "bomb" || card?.kind === "swap") &&
      selectedPawn !== null &&
      targetKeys.includes(pawnKey(playerId, pawnIndex))
    ) {
      onAction({
        type: card.kind,
        pawnIndex: selectedPawn,
        targetPlayerId: playerId,
        targetPawnIndex: pawnIndex,
      });
    }
  };

  const handleDestinationTap = () => {
    if (!destination || busy) return;
    onAction({ type: "move", pawnIndex: destination.pawnIndex });
  };

  let title = "";
  let hint = "";
  if (game.phase === "finished") {
    title = game.winner ? `${game.winner.name} wins!` : "Match finished";
    hint =
      game.winner?.reason === "abandoned"
        ? "Last player standing."
        : game.winner
          ? "All three pawns are home."
          : "This room is closed.";
  } else if (game.phase === "awaitingDraw") {
    title = isMyTurn ? "Your turn" : `${turnPlayer?.name ?? "Player"}'s turn`;
    hint = isMyTurn
      ? "Draw a card to see what you can do."
      : "Waiting for them to draw…";
  } else if (game.phase === "awaitingPass") {
    title = isMyTurn ? "You can't use this card!" : "No move possible";
    hint = isMyTurn
      ? "The turn will pass automatically."
      : `${turnPlayer?.name ?? "Player"} can't use this card. Turn passing…`;
  } else if (game.phase === "awaitingMove" && card) {
    if (!isMyTurn) {
      title = `${turnPlayer?.name ?? "Player"} is moving`;
      hint = "Watch the board — you're up next.";
    } else if (card.kind === "move") {
      title = selectedPawn === null ? "Pick a pawn" : "Tap the destination";
      hint =
        selectedPawn === null
          ? "Only the glowing pawns can move."
          : "Glowing spot shows where this pawn will land.";
    } else if (card.kind === "bomb") {
      title =
        selectedPawn === null ? "Pick your pawn" : "Pick a rival pawn";
      hint =
        selectedPawn === null
          ? "Bombs can't reach home lanes."
          : "The chosen rival will be sent back to reserve.";
    } else {
      title =
        selectedPawn === null ? "Pick your pawn" : "Pick a rival pawn";
      hint =
        selectedPawn === null
          ? "Pawns in home lanes are protected."
          : "The two pawns will swap places.";
    }
  }

  const center = game.card ? (
    <div className="board-center-card" key={game.card.id}>
      <CardFace card={game.card} size="sm" />
    </div>
  ) : isMyTurn && game.phase === "awaitingDraw" ? (
    <button
      type="button"
      className="board-deck-btn"
      onClick={onReveal}
      disabled={busy}
      aria-label="Draw a card"
    >
      <DeckBack count={game.deckCount} size="sm" label="DRAW" />
    </button>
  ) : (
    <DeckBack count={game.deckCount} size="sm" />
  );

  const winner = game.winner;
  const showWinner = game.phase === "finished" && winner;

  return (
    <div
      className={`game-screen${view.players.length > 4 ? " game-screen--many" : ""}`}
      style={{ "--turn-color": activeColor.hex, "--turn-soft": activeColor.soft } as CSSProperties}
    >
      <header className="room-header">
        <button
          type="button"
          className="icon-button"
          onClick={onExit}
          aria-label="Leave room"
          title="Leave room"
        >
          <CloseIcon />
        </button>
        <VoiceControl voice={voice} />
        <div className="room-brand">
          <span className="room-brand__mark">O</span>
          <span>Oops!</span>
        </div>
        <div className="room-header__right">
          <span className="room-code" title="Room code">
            {view.code}
          </span>
          <span className={`live-dot${stale ? " is-stale" : ""}`}>
            {stale ? "Reconnecting" : "Live"}
          </span>
        </div>
      </header>

      <details className="game-info"><summary aria-label="Room and players">•••</summary>
      <p className="game-info__room">Room {view.code} · {stale ? 'Reconnecting' : 'Online'}</p>
      <div className="players-bar" aria-label="Players">
        {view.players.map((player) => {
          const color = COLORS[player.color];
          const isTurn = player.seat === game.turnSeat;
          return (
            <div
              key={player.id}
              className={[
                "player-chip",
                isTurn ? "is-turn" : "",
                player.isYou ? "is-you" : "",
                player.online ? "" : "is-offline",
              ]
                .filter(Boolean)
                .join(" ")}
              style={
                {
                  "--chip-color": color.hex,
                  "--chip-deep": color.deep,
                } as CSSProperties
              }
              title={`${player.name}${player.isYou ? " (you)" : ""}${player.online ? "" : " (offline)"} — ${player.pawnsHome}/3 home`}
            >
              <span className="player-chip__avatar">
                {player.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="player-chip__name">
                {player.isYou ? "You" : player.name}
              </span>
              <span className="player-chip__home" aria-label={`${player.pawnsHome} of 3 home`}>
                {[0, 1, 2].map((index) => (
                  <i
                    key={index}
                    className={index < player.pawnsHome ? "is-filled" : ""}
                  />
                ))}
              </span>
            </div>
          );
        })}
      </div>
      </details>

      <div className="game-board-wrap">
        <Board
          game={game}
          players={view.players}
          selectedPawn={selectedPawn}
          selectableOwn={selectableOwn}
          targetKeys={targetKeys}
          destination={destination}
          busy={busy}
          center={center}
          onPawnTap={handlePawnTap}
          onDestinationTap={handleDestinationTap}
        />
      </div>

      <section className="action-panel" aria-live="polite">
        <div className="action-panel__card">
          {game.card ? (
            <CardFace card={game.card} size="lg" />
          ) : (
            <DeckBack count={game.deckCount} size="lg" />
          )}
        </div>
        <div className="action-panel__copy">
          <p className="action-panel__eyebrow">
            {game.phase === "awaitingMove" && game.card
              ? game.card.kind === "move"
                ? `Card ${game.card.value > 0 ? `+${game.card.value}` : game.card.value}`
                : game.card.kind === "bomb"
                  ? "Bomb card"
                  : "Swap card"
              : `Turn ${game.turnNumber}`}
          </p>
          <h2 className="action-panel__title">{title}</h2>
          <p className="action-panel__hint">{hint}</p>
          {game.phase !== "finished" && game.turnDeadline !== null && <TurnClock deadline={game.turnDeadline} />}
          {game.phase === "awaitingPass" && (
            <div className="autopass-bar" key={game.phaseStartedAt}>
              <span />
            </div>
          )}
          {error && <p className="inline-error">{error}</p>}
        </div>
        <div className="action-panel__buttons">
          {isMyTurn && game.phase === "awaitingDraw" && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={onReveal}
              disabled={busy}
            >
              <SparkIcon />
              Draw card
            </button>
          )}
          {selectedPawn !== null && isMyTurn && (
            <>
            {destination && (
              <button type="button" className="btn btn--primary" disabled={busy} onClick={handleDestinationTap}>
                Move pawn
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setSelectedPawn(null)}
              disabled={busy}
            >
              Cancel
            </button>
            </>
          )}
          {!isMyTurn && game.phase !== "finished" && (
            <button
              type="button"
              className="btn btn--quiet"
              onClick={onExit}
            >
              Leave
            </button>
          )}
        </div>
      </section>

      {toast && (
        <div
          className={`game-toast game-toast--${toast.tone}`}
          key={toast.id}
          role="status"
        >
          <strong>{toast.title}</strong>
          <span>{toast.text}</span>
        </div>
      )}

      {turnFlash && isMyTurn && (
        <div className="turn-flash" aria-hidden>
          <span>Your turn!</span>
        </div>
      )}

      {showWinner && (
        <div className="winner-overlay" role="dialog" aria-modal="true" aria-label="Match result">
          <div className="confetti" aria-hidden>
            {CONFETTI.map((piece, index) => (
              <i
                key={index}
                style={
                  {
                    left: piece.left,
                    animationDelay: piece.delay,
                    animationDuration: piece.duration,
                    background: piece.color,
                    transform: `rotate(${piece.rotate})`,
                  } as CSSProperties
                }
              />
            ))}
          </div>
          <div
            className="winner-card"
            style={
              {
                "--winner-color": COLORS[winner.color].hex,
                "--winner-glow": COLORS[winner.color].glow,
              } as CSSProperties
            }
          >
            <span className="winner-card__crown" aria-hidden>
              <SparkIcon />
            </span>
            <p className="winner-card__eyebrow">
              {winner.playerId === me.id ? "That's you!" : "Match over"}
            </p>
            <h2>
              {winner.playerId === me.id ? "You win!" : `${winner.name} wins!`}
            </h2>
            <p>
              {winner.reason === "abandoned"
                ? "Everyone else left the match."
                : "All three pawns made it home."}
            </p>
            <div className="winner-card__pips" aria-hidden>
              {[0, 1, 2].map((index) => (
                <span key={index} />
              ))}
            </div>
            <div className="winner-card__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={onRematch}
                disabled={busy || view.players.length < 2}
              >
                <SparkIcon />
                Rematch
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={onExit}
                disabled={busy}
              >
                Leave room
                <ArrowRightIcon />
              </button>
            </div>
            {view.players.length < 2 && (
              <p className="winner-card__note">
                A rematch needs at least 2 players in the room.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
