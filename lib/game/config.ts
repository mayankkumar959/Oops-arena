import type {
  BoardConfig,
  Card,
  ColorId,
  GamePlayer,
  PawnLocation,
} from "./types";

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const PAWNS_PER_PLAYER = 3;
export const HOME_LANE_LENGTH = 5;
export const SLIDE_LENGTH = 4;
export const AUTO_PASS_MS = 2800;
export const TURN_TIMEOUT_MS = 90_000;
export const PRESENCE_ONLINE_MS = 60_000;
export const PRESENCE_TOUCH_MS = 10_000;
export const HOST_IDLE_MS = 45_000;
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_EVENTS = 30;
export const NAME_MIN = 1;
export const NAME_MAX = 16;

export interface ColorDef {
  id: ColorId;
  label: string;
  hex: string;
  deep: string;
  soft: string;
  glow: string;
}

export const COLORS: Record<ColorId, ColorDef> = {
  coral: {
    id: "coral",
    label: "Coral",
    hex: "#ff514f",
    deep: "#a92f45",
    soft: "#ffb3b3",
    glow: "rgba(255, 107, 107, 0.45)",
  },
  yellow: {
    id: "yellow",
    label: "Yellow",
    hex: "#ffca24",
    deep: "#9a7100",
    soft: "#ffe98a",
    glow: "rgba(255, 212, 59, 0.4)",
  },
  blue: {
    id: "blue",
    label: "Blue",
    hex: "#00b9ee",
    deep: "#16628f",
    soft: "#a5d8ff",
    glow: "rgba(77, 171, 247, 0.4)",
  },
  green: {
    id: "green",
    label: "Green",
    hex: "#62d044",
    deep: "#237c36",
    soft: "#a9f0b6",
    glow: "rgba(81, 207, 102, 0.4)",
  },
  violet: {
    id: "violet",
    label: "Violet",
    hex: "#a778ff",
    deep: "#5f3dc4",
    soft: "#d8ccff",
    glow: "rgba(177, 151, 252, 0.4)",
  },
  orange: {
    id: "orange",
    label: "Orange",
    hex: "#ff942e",
    deep: "#a94f00",
    soft: "#ffd8a8",
    glow: "rgba(255, 169, 77, 0.4)",
  },
};

export const SEAT_COLORS: ColorId[] = [
  "coral",
  "yellow",
  "blue",
  "green",
  "violet",
  "orange",
];

/**
 * The outer ring has to divide evenly by the player count so every seat gets
 * an equally spaced start. These values keep the ring readable on phones while
 * still giving six players a fair board.
 */
export const TRACK_LENGTH_BY_PLAYERS: Record<number, number> = {
  2: 36,
  3: 42,
  4: 48,
  5: 50,
  6: 48,
};

export function trackLengthFor(playerCount: number): number {
  const length = TRACK_LENGTH_BY_PLAYERS[playerCount];
  if (!length) {
    throw new Error(`Unsupported player count: ${playerCount}`);
  }
  return length;
}

export function buildBoardConfig(playerCount: number): BoardConfig {
  const trackLength = trackLengthFor(playerCount);
  const starts = Array.from({ length: playerCount }, (_, seat) =>
    Math.round((seat * trackLength) / playerCount),
  );
  return {
    trackLength,
    laneLength: HOME_LANE_LENGTH,
    slideLength: SLIDE_LENGTH,
    starts,
  };
}

export function colorForSeat(seat: number): ColorId {
  return SEAT_COLORS[seat] ?? "violet";
}

export function playerOrder(players: GamePlayer[]): GamePlayer[] {
  return [...players].sort((a, b) => a.seat - b.seat);
}

export function entryCell(board: BoardConfig, seat: number): number {
  return mod(board.starts[seat] - 1, board.trackLength);
}

export function slideStartCell(board: BoardConfig, seat: number): number {
  return mod(board.starts[seat] - board.slideLength, board.trackLength);
}

export function slideEndCell(board: BoardConfig, seat: number): number {
  // The slide finishes on the seat's start dot, one cell past the home gate.
  return board.starts[seat];
}

/** Cells strictly between a slide's start and end, excluding the start. */
export function slideTrailCells(board: BoardConfig, seat: number): number[] {
  // Includes the start dot as the final cell of the slide.
  return Array.from({ length: board.slideLength }, (_, index) =>
    mod(slideStartCell(board, seat) + index + 1, board.trackLength),
  );
}

export function slideAtCell(
  board: BoardConfig,
  cell: number,
): { seat: number; start: number; end: number; cells: number[] } | null {
  for (let seat = 0; seat < board.starts.length; seat++) {
    if (slideStartCell(board, seat) === cell) {
      return {
        seat,
        start: cell,
        end: slideEndCell(board, seat),
        cells: [
          cell,
          ...slideTrailCells(board, seat),
        ],
      };
    }
  }
  return null;
}

export function mod(value: number, length: number): number {
  return ((value % length) + length) % length;
}

/**
 * Deck composition. BOMB and SWAP are intentionally kept rare so normal move
 * cards dominate: two copies each means 4 power cards in a 32-card deck.
 */
export const POWER_CARD_COPIES = 2;

export const DECK_SPEC: Array<
  | { kind: "move"; value: number; count: number }
  | { kind: "bomb"; count: number }
  | { kind: "swap"; count: number }
> = [
  ...Array.from({ length: 12 }, (_, index) => ({
    kind: "move" as const,
    value: index + 1,
    count: 2,
  })),
  { kind: "move", value: -4, count: 4 },
  { kind: "bomb", count: POWER_CARD_COPIES },
  { kind: "swap", count: POWER_CARD_COPIES },
];

export function cardLabel(card: Card): string {
  if (card.kind === "move") {
    return card.value > 0 ? `+${card.value}` : `${card.value}`;
  }
  return card.kind === "bomb" ? "BOMB" : "SWAP";
}

export function cardTitle(card: Card): string {
  if (card.kind === "move") {
    return card.value > 0 ? `Move ${card.value} steps` : `Move back 4 steps`;
  }
  return card.kind === "bomb" ? "Bomb a rival" : "Swap two pawns";
}

export function pawnKey(playerId: string, pawnIndex: number): string {
  return `${playerId}:${pawnIndex}`;
}

export function locationEquals(a: PawnLocation, b: PawnLocation): boolean {
  if (a.zone !== b.zone) return false;
  if (a.zone === "track" && b.zone === "track") return a.cell === b.cell;
  if (a.zone === "lane" && b.zone === "lane") return a.step === b.step;
  return true;
}

export function locationLabel(location: PawnLocation): string {
  switch (location.zone) {
    case "reserve":
      return "reserve";
    case "track":
      return `track ${location.cell}`;
    case "lane":
      return `home lane ${location.step + 1}`;
    case "home":
      return "home";
  }
}
