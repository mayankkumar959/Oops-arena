import {
  AUTO_PASS_MS,
  MAX_PLAYERS,
  PRESENCE_ONLINE_MS,
  TURN_TIMEOUT_MS,
} from "./config";
import { getLegalMoves } from "./engine";
import type {
  BoardConfig,
  Card,
  ColorId,
  GameEvent,
  GamePhase,
  LegalMove,
  PawnLocation,
  RoomStatus,
} from "./types";
import type { RoomData } from "@/lib/server/store";

export interface PublicPlayer {
  id: string;
  name: string;
  seat: number;
  color: ColorId;
  isHost: boolean;
  isYou: boolean;
  online: boolean;
  pawnsHome: number;
}

export interface PublicGame {
  board: BoardConfig;
  turnPlayerId: string;
  turnSeat: number;
  turnNumber: number;
  phase: GamePhase;
  card: Card | null;
  deckCount: number;
  discardCount: number;
  pawns: Record<string, PawnLocation[]>;
  legalMoves: LegalMove[];
  winner: {
    playerId: string;
    name: string;
    color: ColorId;
    reason?: "home" | "abandoned";
  } | null;
  events: GameEvent[];
  phaseStartedAt: number;
  startedAt: number;
  autoPassAt: number | null;
  turnDeadline: number | null;
}

export interface RoomView {
  code: string;
  status: RoomStatus;
  version: number;
  capacity: number;
  createdAt: number;
  players: PublicPlayer[];
  me: PublicPlayer;
  game: PublicGame | null;
}

export interface RoomPeek {
  code: string;
  status: RoomStatus;
  playerCount: number;
  capacity: number;
  hostName: string | null;
}

export function toRoomView(
  room: RoomData,
  viewerId: string,
  now = Date.now(),
): RoomView {
  const game = room.game;
  const sortedPlayers = [...room.players].sort((a, b) => a.seat - b.seat);
  const players: PublicPlayer[] = sortedPlayers.map((player) => ({
    id: player.id,
    name: player.name,
    seat: player.seat,
    color: player.color,
    isHost: player.isHost,
    isYou: player.id === viewerId,
    online:
      player.id === viewerId ||
      now - player.lastSeenAt <= PRESENCE_ONLINE_MS,
    pawnsHome: game
      ? (game.pawns[player.id] ?? []).filter((pawn) => pawn.zone === "home")
          .length
      : 0,
  }));
  const me = players.find((player) => player.id === viewerId);
  if (!me) throw new Error("Viewer is not part of this room.");

  let publicGame: PublicGame | null = null;
  if (game) {
    const turnPlayer =
      game.players.find((player) => player.seat === game.turnSeat) ??
      game.players[0];
    const legalMoves =
      game.phase === "awaitingMove" ? getLegalMoves(game) : [];
    publicGame = {
      board: game.board,
      turnPlayerId: turnPlayer.id,
      turnSeat: game.turnSeat,
      turnNumber: game.turnNumber,
      phase: game.phase,
      card: game.card,
      deckCount: game.deck.length,
      discardCount: game.discard.length,
      pawns: game.pawns,
      legalMoves,
      winner: game.winner,
      events: game.events.slice(-12),
      phaseStartedAt: game.phaseStartedAt,
      startedAt: game.startedAt,
      autoPassAt:
        game.phase === "awaitingPass"
          ? game.phaseStartedAt + AUTO_PASS_MS
          : null,
      turnDeadline:
        game.phase === "finished"
          ? null
          : (game.turnStartedAt ?? game.phaseStartedAt) + TURN_TIMEOUT_MS,
    };
  }

  return {
    code: room.code,
    status: room.status,
    version: room.version,
    capacity: MAX_PLAYERS,
    createdAt: room.createdAt,
    players,
    me,
    game: publicGame,
  };
}

export function toRoomPeek(room: RoomData): RoomPeek {
  const host = room.players.find((player) => player.isHost);
  return {
    code: room.code,
    status: room.status,
    playerCount: room.players.length,
    capacity: MAX_PLAYERS,
    hostName: host?.name ?? null,
  };
}
