import { describe, expect, it } from "vitest";
import {
  applyLegalMove,
  buildDeck,
  createMatch,
  getLegalMoves,
  homeCount,
  passTurn,
  removePlayerFromMatch,
  revealCurrentCard,
  skipTimedOutTurn,
} from "@/lib/game/engine";
import {
  buildBoardConfig,
  colorForSeat,
  entryCell,
  PAWNS_PER_PLAYER,
  slideStartCell,
} from "@/lib/game/config";
import type {
  Card,
  GamePlayer,
  GameState,
  LegalMove,
  NumberMove,
  PawnLocation,
} from "@/lib/game/types";

function makePlayers(count: number): GamePlayer[] {
  return Array.from({ length: count }, (_, seat) => ({
    id: `p${seat}`,
    name: `Player ${seat + 1}`,
    seat,
    color: colorForSeat(seat),
    isHost: seat === 0,
  }));
}

function makeState(count = 4, seed = 42): GameState {
  return createMatch(makePlayers(count), { seed, now: 1000 });
}

function playable(
  state: GameState,
  card: Card,
  seat = state.turnSeat,
): GameState {
  const next = structuredClone(state);
  next.turnSeat = seat;
  next.phase = "awaitingMove";
  next.card = card;
  next.phaseStartedAt = 1000;
  return next;
}

function withPawns(
  state: GameState,
  overrides: Record<string, PawnLocation[]>,
): GameState {
  const next = structuredClone(state);
  for (const [playerId, pawns] of Object.entries(overrides)) {
    next.pawns[playerId] = pawns;
  }
  return next;
}

function numberMove(
  state: GameState,
  pawnIndex: number,
): NumberMove {
  const move = getLegalMoves(state).find(
    (candidate): candidate is NumberMove =>
      candidate.kind === "number" && candidate.pawnIndex === pawnIndex,
  );
  if (!move) throw new Error(`No number move for pawn ${pawnIndex}`);
  return move;
}

function moveCard(value: number): Card {
  return { id: `test-${value}`, kind: "move", value };
}

describe("board configuration", () => {
  it.each([2, 3, 4, 5, 6])(
    "creates a fair, non-overlapping ring for %i players",
    (count) => {
      const board = buildBoardConfig(count);
      expect(board.starts).toHaveLength(count);
      expect(board.trackLength % count).toBe(0);
      const spacing = board.trackLength / count;
      board.starts.forEach((start, seat) => {
        expect(start).toBe(seat * spacing);
        expect(start).not.toBe(entryCell(board, seat));
        expect(start).not.toBe(slideStartCell(board, seat));
      });

      const slideCells = new Set<number>();
      for (let seat = 0; seat < count; seat++) {
        for (let offset = 0; offset < board.slideLength; offset++) {
          const cell =
            (slideStartCell(board, seat) + offset) % board.trackLength;
          expect(slideCells.has(cell)).toBe(false);
          slideCells.add(cell);
        }
      }
    },
  );

  it("builds the 36-card deck with four bombs and four swaps", () => {
    const deck = buildDeck();
    expect(deck).toHaveLength(36);
    const values = deck
      .filter((card): card is Extract<Card, { kind: "move" }> =>
        card.kind === "move",
      )
      .map((card) => card.value);
    expect(Math.max(...values)).toBe(12);
    expect(values).toContain(-4);
    expect(deck.filter((card) => card.kind === "bomb")).toHaveLength(4);
    expect(deck.filter((card) => card.kind === "swap")).toHaveLength(4);
    expect(deck.filter((card) => card.kind === "move" && card.value === -4)).toHaveLength(4);
  });
});

describe("starting reserve", () => {
  it("releases a pawn with any positive card and immediately passes the turn", () => {
    const state = makeState();
    const card = moveCard(3);
    const ready = playable(state, card);
    const move = numberMove(ready, 0);

    expect(move.to).toEqual({ zone: "track", cell: 3 });
    expect(move.path).toEqual([0, 1, 2, 3].map(cell => ({ zone: "track", cell })));
    expect(move.finishes).toBe(false);

    const after = applyLegalMove(ready, move, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 3 });
    expect(after.card).toBeNull();
    expect(after.discard).toContainEqual(card);
    expect(after.turnSeat).toBe(1);
    expect(after.phase).toBe("awaitingDraw");
    expect(after.events.at(-1)?.type).toBe("turn");
  });

  it("does not allow -4 to release a pawn", () => {
    const state = makeState();
    const ready = playable(state, moveCard(-4));
    expect(getLegalMoves(ready)).toHaveLength(0);
  });

  it("releases the second and third pawns after the first pawn is out", () => {
    let state = makeState();
    for (const [pawnIndex, value] of [3, 5, 7].entries()) {
      const ready = playable(state, moveCard(value), 0);
      const move = numberMove(ready, pawnIndex);
      state = applyLegalMove(ready, move);
      expect(state.pawns.p0[pawnIndex]).toEqual({ zone: "track", cell: value });
      expect(state.turnSeat).toBe(1);
    }
    expect(state.pawns.p0.every(pawn => pawn.zone === "track")).toBe(true);
  });

  it("blocks a release onto an own pawn at the final destination", () => {
    let state = makeState();
    state = withPawns(state, {
      p0: [
        { zone: "track", cell: 2 },
        { zone: "reserve" },
        { zone: "reserve" },
      ],
    });
    const ready = playable(state, moveCard(2));
    const releaseMoves = getLegalMoves(ready).filter(
      (move): move is NumberMove =>
        move.kind === "number" && move.pawnIndex !== 0,
    );
    expect(releaseMoves).toHaveLength(0);
  });

  it.each([2, 3, 4, 5, 6])("uses the full positive card from reserve for every seat on a %i-player board", count => {
    const state = makeState(count);
    for (const player of state.players) {
      for (let value = 1; value <= 12; value++) {
        const start = state.board.starts[player.seat];
        const ready = playable(state, moveCard(value), player.seat);
        const move = numberMove(ready, 0);
        const walkingPath = Array.from({ length: value + 1 }, (_, offset) => ({ zone: "track", cell: (start + offset) % state.board.trackLength }));
        expect(move.path.slice(0, value + 1)).toEqual(walkingPath);
        expect(move.to).toEqual({ zone: "track", cell: move.slide?.end ?? (start + value) % state.board.trackLength });
      }
    }
  });

  it("passes an occupied start and captures only at the numbered destination", () => {
    const state = withPawns(makeState(), {
      p0: [{ zone: "reserve" }, { zone: "track", cell: 0 }, { zone: "reserve" }],
      p1: [{ zone: "track", cell: 3 }, { zone: "reserve" }, { zone: "reserve" }],
    });
    const ready = playable(state, moveCard(3));
    const move = numberMove(ready, 0);
    expect(move.captures).toEqual([{ playerId: "p1", pawnIndex: 0 }]);
    const after = applyLegalMove(ready, move);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 3 });
    expect(after.pawns.p0[1]).toEqual({ zone: "track", cell: 0 });
    expect(after.pawns.p1[0]).toEqual({ zone: "reserve" });
    expect(after.turnSeat).toBe(1);
  });
});

describe("forward, backward and home", () => {
  it("takes the backward shortcut into the home lane and overshoots home", () => {
    let state = makeState(4);
    state = withPawns(state, {
      p0: [{ zone: "track", cell: 0 }, { zone: "reserve" }, { zone: "reserve" }],
    });

    const backReady = playable(state, moveCard(-4));
    const backMove = numberMove(backReady, 0);
    expect(backMove.to).toEqual({ zone: "track", cell: 44 });
    const afterBack = applyLegalMove(backReady, backMove, 2000);
    expect(afterBack.pawns.p0[0]).toEqual({ zone: "track", cell: 44 });

    const shortcut = withPawns(afterBack, {
      p0: [{ zone: "track", cell: 44 }, { zone: "reserve" }, { zone: "reserve" }],
    });
    const forwardReady = playable(shortcut, moveCard(12), 0);
    const forwardMove = numberMove(forwardReady, 0);
    expect(forwardMove.finishes).toBe(true);
    expect(forwardMove.to).toEqual({ zone: "home" });

    const after = applyLegalMove(forwardReady, forwardMove, 3000);
    expect(after.pawns.p0[0]).toEqual({ zone: "home" });
    expect(homeCount(after, "p0")).toBe(1);
    expect(after.turnSeat).toBe(1);
    expect(after.events.some((event) => event.type === "finish")).toBe(true);
  });

  it("finishes from the last lane cell with an overshooting positive card", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "lane", step: 3 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
      }),
      moveCard(5),
      0,
    );
    const move = numberMove(ready, 0);
    expect(move.finishes).toBe(true);
    const after = applyLegalMove(ready, move, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "home" });
  });

  it("does not stack two own pawns on a destination cell", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 0 },
          { zone: "track", cell: 3 },
          { zone: "reserve" },
        ],
      }),
      moveCard(3),
      0,
    );
    const candidate = getLegalMoves(ready).find(
      (move) => move.kind === "number" && move.pawnIndex === 0,
    );
    expect(candidate).toBeUndefined();
  });

  it("allows all three pawns to finish", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "home" },
          { zone: "home" },
          { zone: "lane", step: 4 },
        ],
      }),
      moveCard(1),
      0,
    );
    const after = applyLegalMove(ready, numberMove(ready, 2), 2000);
    expect(after.phase).toBe("finished");
    expect(after.winner).toMatchObject({
      playerId: "p0",
      name: "Player 1",
      reason: "home",
    });
    expect(after.turnSeat).toBe(0);
    expect(after.events.at(-1)?.type).toBe("win");
  });
});

describe("capture and slides", () => {
  it.each([false, true])("does not capture pawns passed during a normal move (reserve exit: %s)", reserve => {
    const state = withPawns(makeState(), {
      p0: [reserve ? { zone: "reserve" } : { zone: "track", cell: 0 }, { zone: "reserve" }, { zone: "reserve" }],
      p1: [{ zone: "track", cell: 1 }, { zone: "track", cell: 3 }, { zone: "track", cell: 5 }],
    });
    const ready = playable(state, moveCard(5));
    const move = numberMove(ready, 0);
    expect(move.captures).toEqual([{ playerId: "p1", pawnIndex: 2 }]);
    const after = applyLegalMove(ready, move);
    expect(after.pawns.p1).toEqual([{ zone: "track", cell: 1 }, { zone: "track", cell: 3 }, { zone: "reserve" }]);
  });

  it("does not slide or capture the strip when only passing its bottom", () => {
    const state = withPawns(makeState(), {
      p0: [{ zone: "track", cell: 41 }, { zone: "reserve" }, { zone: "reserve" }],
      p1: [{ zone: "track", cell: 44 }, { zone: "track", cell: 46 }, { zone: "reserve" }],
    });
    const ready = playable(state, moveCard(4));
    const move = numberMove(ready, 0);
    expect(move.to).toEqual({ zone: "track", cell: 45 });
    expect(move.slide).toBeUndefined();
    expect(move.captures).toEqual([]);
    expect(applyLegalMove(ready, move).pawns.p1).toEqual(state.pawns.p1);
  });

  it("sweeps only a rival colour's arrow strip when landing on its bottom", () => {
    const state = withPawns(makeState(), {
      p0: [{ zone: "track", cell: 5 }, { zone: "reserve" }, { zone: "reserve" }],
      p1: [{ zone: "track", cell: 9 }, { zone: "track", cell: 10 }, { zone: "track", cell: 20 }],
    });
    const ready = playable(state, moveCard(3));
    const move = numberMove(ready, 0);
    expect(move.slide?.start).toBe(8);
    expect(move.to).toEqual({ zone: "track", cell: 12 });
    expect(move.captures).toEqual([{ playerId: "p1", pawnIndex: 0 }, { playerId: "p1", pawnIndex: 1 }]);
    expect(applyLegalMove(ready, move).pawns.p1[2]).toEqual({ zone: "track", cell: 20 });
  });

  it("captures on a normal landing without granting a bonus turn", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 0 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "track", cell: 5 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
      }),
      moveCard(5),
      0,
    );
    const move = numberMove(ready, 0);
    expect(move.captures).toEqual([{ playerId: "p1", pawnIndex: 0 }]);
    const after = applyLegalMove(ready, move, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 5 });
    expect(after.pawns.p1[0]).toEqual({ zone: "reserve" });
    expect(after.turnSeat).toBe(1);
    expect(after.events.some((event) => event.type === "capture")).toBe(true);
  });

  it.each([0, 1, 2, 3])(
    "slides a seat %i pawn on another colour's arrow",
    (seat) => {
      const state = makeState(4);
      const targetSeat = (seat + 1) % 4;
      const arrow = slideStartCell(state.board, targetSeat);
      const from = (arrow - 1 + state.board.trackLength) % state.board.trackLength;
      const targetPlayerId = `p${targetSeat}`;
      const ready = playable(
        withPawns(state, {
          [`p${seat}`]: [
            { zone: "track", cell: from },
            { zone: "reserve" },
            { zone: "reserve" },
          ],
          [targetPlayerId]: [
            { zone: "track", cell: (arrow + 1) % state.board.trackLength },
            { zone: "reserve" },
            { zone: "reserve" },
          ],
        }),
        moveCard(1),
        seat,
      );

      const move = numberMove(ready, 0);
      expect(move.slide).toMatchObject({
        blocked: false,
        start: arrow,
        end: state.board.starts[targetSeat],
      });
      expect(move.to).toEqual({
        zone: "track",
        cell: state.board.starts[targetSeat],
      });
      expect(move.captures).toContainEqual({
        playerId: targetPlayerId,
        pawnIndex: 0,
      });

      const after = applyLegalMove(ready, move, 2000);
      expect(after.pawns[`p${seat}`][0]).toEqual({
        zone: "track",
        cell: state.board.starts[targetSeat],
      });
      expect(after.pawns[targetPlayerId][0]).toEqual({ zone: "reserve" });
    },
  );

  it.each([0, 1, 2, 3])(
    "does not slide a seat %i pawn on its own arrow and continues toward home",
    (seat) => {
      const state = makeState(4);
      const arrow = slideStartCell(state.board, seat);
      const from = (arrow - 1 + state.board.trackLength) % state.board.trackLength;
      const rivalSeat = (seat + 1) % 4;
      const rivalId = `p${rivalSeat}`;
      const ready = playable(
        withPawns(state, {
          [`p${seat}`]: [
            { zone: "track", cell: from },
            { zone: "reserve" },
            { zone: "reserve" },
          ],
          [rivalId]: [
            { zone: "track", cell: (arrow + 1) % state.board.trackLength },
            { zone: "reserve" },
            { zone: "reserve" },
          ],
        }),
        moveCard(1),
        seat,
      );

      const move = numberMove(ready, 0);
      expect(move.slide).toBeUndefined();
      expect(move.to).toEqual({ zone: "track", cell: arrow });
      expect(move.captures).toEqual([]);

      const after = applyLegalMove(ready, move, 2000);
      expect(after.pawns[`p${seat}`][0]).toEqual({ zone: "track", cell: arrow });
      expect(after.pawns[rivalId][0]).toEqual({
        zone: "track",
        cell: (arrow + 1) % state.board.trackLength,
      });

      // From its own arrow the pawn can continue to its home lane.
      const homeReady = playable(after, moveCard(4), seat);
      const homeMove = numberMove(homeReady, 0);
      expect(homeMove.slide).toBeUndefined();
      expect(homeMove.to).toEqual({ zone: "lane", step: 0 });
    },
  );

  it("slides onto a rival colour's start dot and captures a pawn standing on it", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 7 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "track", cell: 12 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
      }),
      moveCard(1),
      0,
    );
    const move = numberMove(ready, 0);
    expect(move.slide).toMatchObject({ blocked: false, start: 8, end: 12 });
    expect(move.to).toEqual({ zone: "track", cell: 12 });
    expect(move.captures).toEqual([{ playerId: "p1", pawnIndex: 0 }]);

    const after = applyLegalMove(ready, move, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 12 });
    expect(after.pawns.p1[0]).toEqual({ zone: "reserve" });
  });

  it("blocks a rival-colour slide when the player's own pawn sits on its start dot", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 7 },
          { zone: "track", cell: 12 },
          { zone: "reserve" },
        ],
      }),
      moveCard(1),
      0,
    );
    const move = numberMove(ready, 0);
    expect(move.slide).toMatchObject({ blocked: true, start: 8, end: 12 });
    expect(move.to).toEqual({ zone: "track", cell: 8 });
    expect(move.captures).toHaveLength(0);
  });

  it("blocks a rival-colour slide when one of the player's own pawns is on the strip", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 7 },
          { zone: "track", cell: 10 },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "reserve" },
          { zone: "track", cell: 9 },
          { zone: "reserve" },
        ],
      }),
      moveCard(1),
      0,
    );
    const move = numberMove(ready, 0);
    expect(move.slide).toMatchObject({ blocked: true, start: 8, end: 12 });
    expect(move.to).toEqual({ zone: "track", cell: 8 });
    expect(move.captures).toHaveLength(0);

    const after = applyLegalMove(ready, move, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 8 });
    expect(after.pawns.p1[1]).toEqual({ zone: "track", cell: 9 });
  });

  it("does not trigger a slide after a backward move", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 8 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
      }),
      moveCard(-4),
      0,
    );
    const move = numberMove(ready, 0);
    expect(move.slide).toBeUndefined();
    expect(move.to).toEqual({ zone: "track", cell: 4 });
  });
});

describe("bomb and swap", () => {
  it("bombs an opponent on the track, replaces it, and passes the turn", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 1 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "reserve" },
          { zone: "track", cell: 10 },
          { zone: "reserve" },
        ],
      }),
      { id: "bomb-test", kind: "bomb" },
      0,
    );
    const move = getLegalMoves(ready).find(
      (candidate) =>
        candidate.kind === "bomb" &&
        candidate.pawnIndex === 0 &&
        candidate.target.playerId === "p1" &&
        candidate.target.pawnIndex === 1,
    );
    expect(move).toBeDefined();
    const after = applyLegalMove(ready, move!, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 10 });
    expect(after.pawns.p1[1]).toEqual({ zone: "reserve" });
    expect(after.turnSeat).toBe(1);
    expect(after.events.some((event) => event.type === "bomb")).toBe(true);
  });

  it("protects pawns in home lanes and at home from bombs and swaps", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 1 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "lane", step: 1 },
          { zone: "home" },
          { zone: "reserve" },
        ],
      }),
      { id: "bomb-test", kind: "bomb" },
      0,
    );
    expect(getLegalMoves(ready)).toHaveLength(0);

    const swapReady = playable(
      withPawns(ready, {
        p1: [
          { zone: "lane", step: 1 },
          { zone: "home" },
          { zone: "reserve" },
        ],
      }),
      { id: "swap-test", kind: "swap" },
      0,
    );
    expect(getLegalMoves(swapReady)).toHaveLength(0);
  });

  it("swaps track positions with an opponent without a bonus turn", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "track", cell: 3 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "track", cell: 20 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
      }),
      { id: "swap-test", kind: "swap" },
      0,
    );
    const moves = getLegalMoves(ready);
    expect(moves).toHaveLength(1);
    const move = moves[0];
    expect(move.kind).toBe("swap");
    const after = applyLegalMove(ready, move, 2000);
    expect(after.pawns.p0[0]).toEqual({ zone: "track", cell: 20 });
    expect(after.pawns.p1[0]).toEqual({ zone: "track", cell: 3 });
    expect(after.turnSeat).toBe(1);
  });

  it("does not allow a reserve pawn as a bomb source", () => {
    const state = makeState();
    const ready = playable(
      withPawns(state, {
        p0: [
          { zone: "reserve" },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
        p1: [
          { zone: "track", cell: 10 },
          { zone: "reserve" },
          { zone: "reserve" },
        ],
      }),
      { id: "bomb-test", kind: "bomb" },
      0,
    );
    expect(getLegalMoves(ready)).toHaveLength(0);
  });
});

describe("turn flow and deck", () => {
  it("marks an unusable card and auto-passable, with no bonus turn", () => {
    const card: Card = { id: "minus", kind: "move", value: -4 };
    const state = makeState();
    const ready = structuredClone(state);
    ready.deck = [card];
    ready.phase = "awaitingDraw";
    ready.turnSeat = 0;

    const revealed = revealCurrentCard(ready, 2000);
    expect(revealed.phase).toBe("awaitingPass");
    expect(revealed.card).toEqual(card);
    expect(getLegalMoves(revealed)).toHaveLength(0);

    const after = passTurn(revealed, 3000);
    expect(after.turnSeat).toBe(1);
    expect(after.card).toBeNull();
    expect(after.discard).toContainEqual(card);
    expect(after.phase).toBe("awaitingDraw");
  });

  it("reshuffles the discard pile when the deck runs out", () => {
    const state = makeState();
    const ready = structuredClone(state);
    ready.phase = "awaitingDraw";
    ready.deck = [];
    ready.discard = [moveCard(2), moveCard(12)];
    ready.events = [];
    const revealed = revealCurrentCard(ready, 2000);
    expect(revealed.deck).toHaveLength(1);
    expect(revealed.card).not.toBeNull();
    expect(revealed.discard).toHaveLength(0);
  });

  it("sets up 2-6 players with three reserve pawns each", () => {
    for (const count of [2, 3, 4, 5, 6]) {
      const state = makeState(count);
      expect(state.players).toHaveLength(count);
      expect(state.board.starts).toHaveLength(count);
      for (const player of state.players) {
        expect(state.pawns[player.id]).toHaveLength(PAWNS_PER_PLAYER);
        expect(
          state.pawns[player.id].every((pawn) => pawn.zone === "reserve"),
        ).toBe(true);
      }
    }
  });
});

describe("room lifecycle rules", () => {
  it("skips a timed-out turn and discards the drawn card", () => {
    const state = makeState(4);
    const ready = structuredClone(state);
    ready.turnSeat = 1;
    ready.phase = "awaitingMove";
    ready.card = moveCard(7);

    const after = skipTimedOutTurn(ready, 5000);
    expect(after.turnSeat).toBe(2);
    expect(after.phase).toBe("awaitingDraw");
    expect(after.card).toBeNull();
    expect(after.discard).toContainEqual(moveCard(7));
    expect(after.turnStartedAt).toBe(5000);
  });

  it("advances to the next remaining seat when the current player leaves", () => {
    const state = makeState(4);
    const ready = structuredClone(state);
    ready.turnSeat = 1;
    ready.phase = "awaitingMove";
    ready.card = moveCard(4);

    const after = removePlayerFromMatch(ready, "p1", 6000);
    expect(after.players.map((player) => player.id)).toEqual([
      "p0",
      "p2",
      "p3",
    ]);
    expect(after.turnSeat).toBe(2);
    expect(after.phase).toBe("awaitingDraw");
    expect(after.card).toBeNull();
    expect(after.pawns.p1).toBeUndefined();
    expect(after.discard).toContainEqual(moveCard(4));

    // Seats 0, 2, 3 are no longer contiguous; turn order must still work.
    const next = skipTimedOutTurn(after, 7000);
    expect(next.turnSeat).toBe(3);
    const wrapped = skipTimedOutTurn(next, 8000);
    expect(wrapped.turnSeat).toBe(0);
  });

  it("keeps the current turn when a different player leaves", () => {
    const state = makeState(4);
    const ready = structuredClone(state);
    ready.turnSeat = 0;
    ready.phase = "awaitingDraw";

    const after = removePlayerFromMatch(ready, "p2", 6000);
    expect(after.turnSeat).toBe(0);
    expect(after.phase).toBe("awaitingDraw");
    expect(after.players).toHaveLength(3);
  });

  it("awards the match to the last remaining player", () => {
    const state = makeState(2);
    const after = removePlayerFromMatch(state, "p0", 6000);
    expect(after.phase).toBe("finished");
    expect(after.winner).toMatchObject({
      playerId: "p1",
      reason: "abandoned",
    });
    expect(after.events.at(-1)?.type).toBe("win");
  });
});
