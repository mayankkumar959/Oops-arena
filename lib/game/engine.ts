import {
  buildBoardConfig,
  cardLabel,
  DECK_SPEC,
  entryCell,
  MAX_PLAYERS,
  MAX_EVENTS,
  MIN_PLAYERS,
  mod,
  PAWNS_PER_PLAYER,
  pawnKey,
  playerOrder,
  slideAtCell,
} from "./config";
import { mulberry32, shuffle } from "./rng";
import type {
  BombMove,
  CapturedPawn,
  Card,
  GameEvent,
  GamePlayer,
  GameState,
  LegalMove,
  NumberMove,
  PawnLocation,
  SwapMove,
} from "./types";

export interface CreateMatchOptions {
  seed?: number;
  firstSeat?: number;
  now?: number;
}

export function createMatch(
  inputPlayers: GamePlayer[],
  options: CreateMatchOptions = {},
): GameState {
  const players = playerOrder(inputPlayers);
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new Error(
      `A match needs between ${MIN_PLAYERS} and ${MAX_PLAYERS} players.`,
    );
  }
  const seats = new Set(players.map((player) => player.seat));
  if (seats.size !== players.length) {
    throw new Error("Every player needs a unique seat.");
  }

  const now = options.now ?? Date.now();
  const seed = options.seed ?? Math.floor(Math.random() * 0xffffffff);
  const board = buildBoardConfig(players.length);
  const first =
    players.find((player) => player.seat === options.firstSeat) ?? players[0];
  const pawns: Record<string, PawnLocation[]> = {};
  for (const player of players) {
    pawns[player.id] = Array.from({ length: PAWNS_PER_PLAYER }, () => ({
      zone: "reserve" as const,
    }));
  }

  const state: GameState = {
    players,
    board,
    pawns,
    turnSeat: first.seat,
    phase: "awaitingDraw",
    card: null,
    deck: shuffle(buildDeck(), mulberry32(seed)),
    discard: [],
    turnNumber: 1,
    phaseStartedAt: now,
    turnStartedAt: now,
    startedAt: now,
    eventSeq: 0,
    events: [],
    winner: null,
  };

  addEvent(
    state,
    "start",
    `${first.name} goes first. Order: ${players.map((player) => player.name).join(" -> ")}.`,
    now,
    { playerId: first.id },
  );
  return state;
}

export function buildDeck(): Card[] {
  const cards: Card[] = [];
  let id = 0;
  for (const spec of DECK_SPEC) {
    for (let copy = 0; copy < spec.count; copy++) {
      if (spec.kind === "move") {
        cards.push({ id: `c${id++}`, kind: "move", value: spec.value });
      } else {
        cards.push({ id: `c${id++}`, kind: spec.kind });
      }
    }
  }
  return cards;
}

export function currentPlayer(state: GameState): GamePlayer {
  const player = state.players.find(
    (candidate) => candidate.seat === state.turnSeat,
  );
  if (!player) throw new Error("Current turn references an unknown seat.");
  return player;
}

export function homeCount(state: GameState, playerId: string): number {
  return (state.pawns[playerId] ?? []).filter(
    (location) => location.zone === "home",
  ).length;
}

export function getLegalMoves(state: GameState): LegalMove[] {
  if (state.phase !== "awaitingMove" || !state.card) return [];
  const player = currentPlayer(state);
  if (state.card.kind === "move") {
    const moves: NumberMove[] = [];
    const pawns = state.pawns[player.id] ?? [];
    for (let pawnIndex = 0; pawnIndex < pawns.length; pawnIndex++) {
      const move = resolveNumberMove(
        state,
        player,
        pawnIndex,
        state.card.value,
      );
      if (move) moves.push(move);
    }
    return moves;
  }

  if (state.card.kind === "bomb") return getBombMoves(state, player);
  return getSwapMoves(state, player);
}

function getBombMoves(state: GameState, player: GamePlayer): BombMove[] {
  const moves: BombMove[] = [];
  state.pawns[player.id].forEach((source, pawnIndex) => {
    if (source.zone !== "track") return;
    for (const opponent of state.players) {
      if (opponent.id === player.id) continue;
      state.pawns[opponent.id].forEach((target, targetPawnIndex) => {
        if (target.zone !== "track") return;
        if (
          ownPawnAtTrack(
            state,
            player.id,
            target.cell,
            pawnIndex,
          ) !== null
        ) {
          return;
        }
        moves.push({
          kind: "bomb",
          pawnIndex,
          target: {
            playerId: opponent.id,
            pawnIndex: targetPawnIndex,
          },
        });
      });
    }
  });
  return moves;
}

function getSwapMoves(state: GameState, player: GamePlayer): SwapMove[] {
  const moves: SwapMove[] = [];
  state.pawns[player.id].forEach((source, pawnIndex) => {
    if (source.zone !== "track") return;
    for (const opponent of state.players) {
      if (opponent.id === player.id) continue;
      state.pawns[opponent.id].forEach((target, targetPawnIndex) => {
        if (target.zone !== "track") return;
        if (target.cell === source.cell) return;
        moves.push({
          kind: "swap",
          pawnIndex,
          target: {
            playerId: opponent.id,
            pawnIndex: targetPawnIndex,
          },
        });
      });
    }
  });
  return moves;
}

function resolveNumberMove(
  state: GameState,
  player: GamePlayer,
  pawnIndex: number,
  steps: number,
): NumberMove | null {
  const pawns = state.pawns[player.id] ?? [];
  const from = pawns[pawnIndex];
  if (!from || from.zone === "home") return null;

  if (from.zone === "reserve") {
    if (steps <= 0) return null;
    const start = state.board.starts[player.seat];
    // Exiting reserve does not consume the card: move its full value from start.
    const path: PawnLocation[] = Array.from({ length: steps + 1 }, (_, offset) => ({
      zone: "track",
      cell: mod(start + offset, state.board.trackLength),
    }));
    return landOnTrack(
      state,
      player,
      pawnIndex,
      mod(start + steps, state.board.trackLength),
      path,
      true,
    );
  }

  if (from.zone === "track") {
    if (steps < 0) {
      let cell = from.cell;
      const path: PawnLocation[] = [];
      for (let step = 0; step < Math.abs(steps); step++) {
        cell = mod(cell - 1, state.board.trackLength);
        path.push({ zone: "track", cell });
      }
      return landOnTrack(state, player, pawnIndex, cell, path, false);
    }

    let cell = from.cell;
    let remaining = steps;
    let laneStep: number | null = null;
    const path: PawnLocation[] = [];
    const entry = entryCell(state.board, player.seat);

    while (remaining > 0) {
      if (laneStep === null) {
        if (cell === entry) {
          laneStep = 0;
        } else {
          cell = mod(cell + 1, state.board.trackLength);
          path.push({ zone: "track", cell });
        }
      } else {
        laneStep += 1;
      }
      remaining -= 1;

      if (laneStep !== null) {
        if (laneStep < state.board.laneLength) {
          path.push({ zone: "lane", step: laneStep });
        } else {
          return {
            kind: "number",
            pawnIndex,
            to: { zone: "home" },
            path,
            captures: [],
            finishes: true,
          };
        }
      }
    }

    if (laneStep === null) {
      return landOnTrack(state, player, pawnIndex, cell, path, true);
    }
    return landOnLane(state, player, pawnIndex, laneStep, path);
  }

  // Pawn is already in its private home lane.
  if (steps > 0) {
    const target = from.step + steps;
    if (target >= state.board.laneLength) {
      const path: PawnLocation[] = [];
      for (
        let step = from.step + 1;
        step < state.board.laneLength;
        step++
      ) {
        path.push({ zone: "lane", step });
      }
      return {
        kind: "number",
        pawnIndex,
        to: { zone: "home" },
        path,
        captures: [],
        finishes: true,
      };
    }

    const path: PawnLocation[] = [];
    for (let step = from.step + 1; step <= target; step++) {
      path.push({ zone: "lane", step });
    }
    return landOnLane(state, player, pawnIndex, target, path);
  }

  const target = from.step + steps;
  if (target < 0) {
    // Provisional: a backward card that leaves the lane drops the pawn on its
    // home gate. The README marks backward-in-lane behaviour as pending.
    const entry = entryCell(state.board, player.seat);
    return landOnTrack(
      state,
      player,
      pawnIndex,
      entry,
      [{ zone: "track", cell: entry }],
      false,
    );
  }

  const path: PawnLocation[] = [];
  for (let step = from.step - 1; step >= target; step--) {
    path.push({ zone: "lane", step });
  }
  return landOnLane(state, player, pawnIndex, target, path);
}

function landOnLane(
  state: GameState,
  player: GamePlayer,
  pawnIndex: number,
  step: number,
  path: PawnLocation[],
): NumberMove | null {
  if (step < 0 || step >= state.board.laneLength) return null;
  if (ownPawnAtLane(state, player.id, step, pawnIndex) !== null) return null;
  return {
    kind: "number",
    pawnIndex,
    to: { zone: "lane", step },
    path,
    captures: [],
    finishes: false,
  };
}

function landOnTrack(
  state: GameState,
  player: GamePlayer,
  pawnIndex: number,
  cell: number,
  path: PawnLocation[],
  allowSlide: boolean,
): NumberMove | null {
  if (ownPawnAtTrack(state, player.id, cell, pawnIndex) !== null) return null;

  const captures = occupantsAtTrack(state, cell).filter(
    (occupant) => occupant.playerId !== player.id,
  );
  let finalCell = cell;
  let slide: NumberMove["slide"];
  let finalPath = path;

  if (allowSlide) {
    const found = slideAtCell(state.board, cell);
    // A pawn's own arrow sits just before its home gate and points back to
    // its start dot. Sliding there would undo the lap, so the owner passes
    // over it and continues home; every rival-coloured arrow still slides.
    if (found && found.seat !== player.seat) {
      const trail = found.cells.filter((candidate) => candidate !== cell);
      const blocked = trail.some(
        (candidate) =>
          ownPawnAtTrack(state, player.id, candidate, pawnIndex) !== null,
      );
      slide = {
        start: found.start,
        end: found.end,
        cells: found.cells,
        blocked,
      };
      if (!blocked) {
        for (const trailCell of trail) {
          for (const occupant of occupantsAtTrack(state, trailCell)) {
            if (occupant.playerId !== player.id) captures.push(occupant);
          }
        }
        finalCell = found.end;
        finalPath = [
          ...path,
          ...trail.map<PawnLocation>((trailCell) => ({
            zone: "track",
            cell: trailCell,
          })),
        ];
      } else {
        finalPath = [...path];
      }
    }
  }

  return {
    kind: "number",
    pawnIndex,
    to: { zone: "track", cell: finalCell },
    path: finalPath,
    captures: uniqueCaptures(captures),
    slide,
    finishes: false,
  };
}

function ownPawnAtTrack(
  state: GameState,
  playerId: string,
  cell: number,
  ignoreIndex: number,
): number | null {
  const pawns = state.pawns[playerId] ?? [];
  for (let index = 0; index < pawns.length; index++) {
    if (index === ignoreIndex) continue;
    const pawn = pawns[index];
    if (pawn.zone === "track" && pawn.cell === cell) return index;
  }
  return null;
}

function ownPawnAtLane(
  state: GameState,
  playerId: string,
  step: number,
  ignoreIndex: number,
): number | null {
  const pawns = state.pawns[playerId] ?? [];
  for (let index = 0; index < pawns.length; index++) {
    if (index === ignoreIndex) continue;
    const pawn = pawns[index];
    if (pawn.zone === "lane" && pawn.step === step) return index;
  }
  return null;
}

function occupantsAtTrack(state: GameState, cell: number): CapturedPawn[] {
  const occupants: CapturedPawn[] = [];
  for (const player of state.players) {
    const pawns = state.pawns[player.id] ?? [];
    for (let pawnIndex = 0; pawnIndex < pawns.length; pawnIndex++) {
      const pawn = pawns[pawnIndex];
      if (pawn.zone === "track" && pawn.cell === cell) {
        occupants.push({ playerId: player.id, pawnIndex });
      }
    }
  }
  return occupants;
}

function uniqueCaptures(captures: CapturedPawn[]): CapturedPawn[] {
  const seen = new Set<string>();
  return captures.filter((capture) => {
    const key = pawnKey(capture.playerId, capture.pawnIndex);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function revealCurrentCard(state: GameState, now = Date.now()): GameState {
  if (state.phase !== "awaitingDraw") {
    throw new Error("A card can only be drawn at the start of a turn.");
  }
  const next = cloneState(state);
  const player = currentPlayer(next);

  if (next.deck.length === 0) {
    const seed = (now ^ next.turnNumber ^ next.eventSeq) >>> 0;
    const source =
      next.discard.length > 0 ? next.discard : buildDeck();
    next.deck = shuffle(source, mulberry32(seed));
    next.discard = [];
  }

  const card = next.deck[next.deck.length - 1];
  next.deck = next.deck.slice(0, -1);
  next.card = card;
  next.phase = "awaitingMove";
  next.phaseStartedAt = now;

  addEvent(
    next,
    "reveal",
    `${player.name} drew ${cardLabel(card)}.`,
    now,
    { playerId: player.id, card },
  );

  const moves = getLegalMoves(next);
  if (moves.length === 0) {
    next.phase = "awaitingPass";
    addEvent(
      next,
      "unusable",
      `${player.name} can't use ${cardLabel(card)}.`,
      now,
      { playerId: player.id, card },
    );
  }
  return next;
}

export function passTurn(state: GameState, now = Date.now()): GameState {
  if (state.phase !== "awaitingPass") {
    throw new Error("The turn can only pass after an unusable card.");
  }
  const next = cloneState(state);
  const player = currentPlayer(next);
  if (next.card) next.discard.push(next.card);
  next.card = null;
  addEvent(
    next,
    "pass",
    `${player.name} couldn't use the card. Turn passed.`,
    now,
    { playerId: player.id },
  );
  advanceTurn(next, now);
  return next;
}

/**
 * Room policy: an AFK player's whole turn is skipped after TURN_TIMEOUT_MS.
 * The caller is responsible for checking the deadline; this helper always skips.
 */
export function skipTimedOutTurn(
  state: GameState,
  now = Date.now(),
): GameState {
  if (state.phase === "finished") {
    throw new Error("A finished match cannot time out.");
  }
  const next = cloneState(state);
  const player = currentPlayer(next);
  if (next.card) next.discard.push(next.card);
  next.card = null;
  addEvent(
    next,
    "pass",
    `${player.name} ran out of time. Turn skipped.`,
    now,
    { playerId: player.id },
  );
  advanceTurn(next, now);
  return next;
}

/**
 * Removes a player from a live match. Their pawns disappear, the turn moves on
 * if it was theirs, and the last remaining player wins by default.
 */
export function removePlayerFromMatch(
  state: GameState,
  playerId: string,
  now = Date.now(),
): GameState {
  const removed = state.players.find((player) => player.id === playerId);
  const next = cloneState(state);
  if (!removed) return next;

  next.players = next.players.filter((player) => player.id !== playerId);
  delete next.pawns[playerId];
  addEvent(next, "pass", `${removed.name} left the match.`, now, {
    playerId,
  });

  if (next.players.length === 0) {
    next.phase = "finished";
    next.card = null;
    next.winner = null;
    return next;
  }

  if (next.players.length === 1) {
    const last = next.players[0];
    next.phase = "finished";
    next.card = null;
    next.winner = {
      playerId: last.id,
      name: last.name,
      color: last.color,
      reason: "abandoned",
    };
    addEvent(
      next,
      "win",
      `${last.name} wins - all other players left the match.`,
      now,
      { playerId: last.id },
    );
    return next;
  }

  const currentStillHere = next.players.some(
    (player) => player.seat === next.turnSeat,
  );
  if (!currentStillHere) {
    if (next.card) next.discard.push(next.card);
    next.card = null;
    next.phase = "awaitingDraw";
    next.turnSeat = nextSeatAfter(next.players, removed.seat);
    next.turnNumber += 1;
    next.phaseStartedAt = now;
    next.turnStartedAt = now;
    const nextPlayer = currentPlayer(next);
    addEvent(next, "turn", `${nextPlayer.name}'s turn.`, now, {
      playerId: nextPlayer.id,
    });
  }

  return next;
}

export function applyLegalMove(
  state: GameState,
  move: LegalMove,
  now = Date.now(),
): GameState {
  if (state.phase !== "awaitingMove" || !state.card) {
    throw new Error("There is no card waiting for a move.");
  }
  const next = cloneState(state);
  const player = currentPlayer(next);
  const card = next.card!;

  if (move.kind === "number") {
    next.pawns[player.id][move.pawnIndex] = move.to;
    addEvent(
      next,
      "move",
      `${player.name} moved a pawn with ${cardLabel(card)}.`,
      now,
      { playerId: player.id, card },
    );

    for (const capture of move.captures) {
      next.pawns[capture.playerId][capture.pawnIndex] = {
        zone: "reserve",
      };
      const victim = next.players.find(
        (candidate) => candidate.id === capture.playerId,
      );
      addEvent(
        next,
        "capture",
        `Oops! ${player.name} sent ${victim?.name ?? "a rival"}'s pawn back to reserve.`,
        now,
        { playerId: player.id },
      );
    }

    if (move.slide) {
      addEvent(
        next,
        "slide",
        move.slide.blocked
          ? `${player.name}'s slide was blocked by their own pawn.`
          : `${player.name} shot down the arrow slide!`,
        now,
        { playerId: player.id },
      );
    }

    if (move.finishes) {
      addEvent(
        next,
        "finish",
        `${player.name} brought a pawn home (${homeCount(next, player.id)}/${PAWNS_PER_PLAYER}).`,
        now,
        { playerId: player.id },
      );
    }
  } else if (move.kind === "bomb") {
    const target = state.pawns[move.target.playerId]?.[
      move.target.pawnIndex
    ];
    if (!target || target.zone !== "track") {
      throw new Error("Bomb target is no longer on the track.");
    }
    next.pawns[player.id][move.pawnIndex] = {
      zone: "track",
      cell: target.cell,
    };
    next.pawns[move.target.playerId][move.target.pawnIndex] = {
      zone: "reserve",
    };
    const victim = next.players.find(
      (candidate) => candidate.id === move.target.playerId,
    );
    addEvent(
      next,
      "bomb",
      `Boom! ${player.name} bombed ${victim?.name ?? "a rival"}'s pawn back to reserve.`,
      now,
      { playerId: player.id, card },
    );
  } else {
    const target = state.pawns[move.target.playerId]?.[
      move.target.pawnIndex
    ];
    const source = state.pawns[player.id]?.[move.pawnIndex];
    if (!target || target.zone !== "track" || !source || source.zone !== "track") {
      throw new Error("Swap targets are no longer valid.");
    }
    next.pawns[player.id][move.pawnIndex] = {
      zone: "track",
      cell: target.cell,
    };
    next.pawns[move.target.playerId][move.target.pawnIndex] = {
      zone: "track",
      cell: source.cell,
    };
    const victim = next.players.find(
      (candidate) => candidate.id === move.target.playerId,
    );
    addEvent(
      next,
      "swap",
      `SWAP! ${player.name} and ${victim?.name ?? "a rival"} exchanged pawns.`,
      now,
      { playerId: player.id, card },
    );
  }

  next.discard.push(card);
  next.card = null;
  next.phaseStartedAt = now;

  const won = next.pawns[player.id].every(
    (location) => location.zone === "home",
  );
  if (won) {
    next.phase = "finished";
    next.winner = {
      playerId: player.id,
      name: player.name,
      color: player.color,
      reason: "home",
    };
    addEvent(
      next,
      "win",
      `${player.name} wins with all ${PAWNS_PER_PLAYER} pawns home!`,
      now,
      { playerId: player.id },
    );
    return next;
  }

  advanceTurn(next, now);
  return next;
}

function advanceTurn(state: GameState, now: number): void {
  state.turnSeat = nextSeatAfter(state.players, state.turnSeat);
  state.turnNumber += 1;
  state.phase = "awaitingDraw";
  state.phaseStartedAt = now;
  state.turnStartedAt = now;
  const nextPlayer = currentPlayer(state);
  addEvent(state, "turn", `${nextPlayer.name}'s turn.`, now, {
    playerId: nextPlayer.id,
  });
}

/** Works with non-contiguous seats left behind when a player leaves mid-match. */
function nextSeatAfter(players: GamePlayer[], seat: number): number {
  const seats = [...new Set(players.map((player) => player.seat))].sort(
    (a, b) => a - b,
  );
  return seats.find((candidate) => candidate > seat) ?? seats[0];
}

function addEvent(
  state: GameState,
  type: GameEvent["type"],
  text: string,
  at: number,
  extra: Partial<Pick<GameEvent, "playerId" | "card">> = {},
): void {
  state.eventSeq += 1;
  state.events.push({
    id: state.eventSeq,
    at,
    type,
    text,
    ...extra,
  });
  if (state.events.length > MAX_EVENTS) {
    state.events = state.events.slice(-MAX_EVENTS);
  }
}

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}
