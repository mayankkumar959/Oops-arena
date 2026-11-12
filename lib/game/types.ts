export type ColorId =
  | "coral"
  | "yellow"
  | "blue"
  | "green"
  | "violet"
  | "orange";

export type RoomStatus = "lobby" | "playing" | "finished";

export type GamePhase =
  | "awaitingDraw"
  | "awaitingMove"
  | "awaitingPass"
  | "finished";

export interface GamePlayer {
  id: string;
  name: string;
  seat: number;
  color: ColorId;
  isHost: boolean;
}

export interface BoardConfig {
  /** Number of cells on the shared outer ring. */
  trackLength: number;
  /** Number of cells in each player's private home lane. */
  laneLength: number;
  /** Distance in ring cells from a slide's bottom cell to its start dot. */
  slideLength: number;
  /** Ring cell where each seat's pawn enters from reserve, indexed by seat. */
  starts: number[];
}

export type PawnLocation =
  | { zone: "reserve" }
  | { zone: "track"; cell: number }
  | { zone: "lane"; step: number }
  | { zone: "home" };

export type Card =
  | { id: string; kind: "move"; value: number }
  | { id: string; kind: "bomb" }
  | { id: string; kind: "swap" };

export type EventType =
  | "start"
  | "reveal"
  | "unusable"
  | "move"
  | "capture"
  | "slide"
  | "bomb"
  | "swap"
  | "finish"
  | "win"
  | "turn"
  | "pass";

export interface GameEvent {
  id: number;
  at: number;
  type: EventType;
  text: string;
  playerId?: string;
  card?: Card;
}

export interface GameState {
  players: GamePlayer[];
  board: BoardConfig;
  /** Pawn locations keyed by player id, always exactly three entries. */
  pawns: Record<string, PawnLocation[]>;
  turnSeat: number;
  phase: GamePhase;
  card: Card | null;
  /** Server-only. Never send the contents or order of this array to clients. */
  deck: Card[];
  /** Server-only order is unimportant, but the array is stripped from public views. */
  discard: Card[];
  turnNumber: number;
  phaseStartedAt: number;
  /** When the current player's whole turn began (used for the AFK timeout). */
  turnStartedAt: number;
  startedAt: number;
  eventSeq: number;
  events: GameEvent[];
  winner: {
    playerId: string;
    name: string;
    color: ColorId;
    reason?: "home" | "abandoned";
  } | null;
}

export interface CapturedPawn {
  playerId: string;
  pawnIndex: number;
}

export interface NumberMove {
  kind: "number";
  pawnIndex: number;
  to: PawnLocation;
  path: PawnLocation[];
  captures: CapturedPawn[];
  slide?: {
    start: number;
    end: number;
    cells: number[];
    blocked: boolean;
  };
  finishes: boolean;
}

export interface BombMove {
  kind: "bomb";
  pawnIndex: number;
  target: CapturedPawn;
}

export interface SwapMove {
  kind: "swap";
  pawnIndex: number;
  target: CapturedPawn;
}

export type LegalMove = NumberMove | BombMove | SwapMove;

export interface GameActionInput {
  type: "move" | "bomb" | "swap";
  pawnIndex: number;
  targetPlayerId?: string;
  targetPawnIndex?: number;
}
