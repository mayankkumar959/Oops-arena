import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
} from "node:crypto";
import {
  AUTO_PASS_MS,
  colorForSeat,
  HOST_IDLE_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  NAME_MAX,
  PRESENCE_ONLINE_MS,
  PRESENCE_TOUCH_MS,
  ROOM_TTL_MS,
  TURN_TIMEOUT_MS,
} from "@/lib/game/config";
import {
  applyLegalMove,
  createMatch,
  currentPlayer,
  getLegalMoves,
  passTurn,
  removePlayerFromMatch,
  revealCurrentCard,
  skipTimedOutTurn,
} from "@/lib/game/engine";
import type { GamePlayer, GameState, LegalMove } from "@/lib/game/types";
import type { RoomView } from "@/lib/game/view";
import { toRoomPeek, toRoomView, type RoomPeek } from "@/lib/game/view";
import {
  getStore,
  type NewPlayer,
  type RoomData,
  type StoredPlayer,
} from "./store";
import { StoreError } from "./store-error";
import { HttpError } from "./http";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_ATTEMPTS = 5;

export interface SessionInfo {
  code: string;
  playerId: string;
  token: string;
  room: RoomView;
}

export async function createRoom(rawName: string): Promise<SessionInfo> {
  const name = cleanName(rawName);
  const store = getStore();
  await store.cleanupRooms(ROOM_TTL_MS).catch((error) => {
    console.error("[oops] room cleanup failed", error);
  });

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const now = Date.now();
    const playerId = randomUUID();
    const roomId = randomUUID();
    const token = makeToken();
    const room: RoomData = {
      id: roomId,
      code: makeRoomCode(),
      status: "lobby",
      version: 0,
      players: [
        {
          id: playerId,
          name,
          seat: 0,
          color: colorForSeat(0),
          tokenHash: hashToken(token),
          isHost: true,
          joinedAt: now,
          lastSeenAt: now,
        },
      ],
      game: null,
      winnerId: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await store.createRoom(room);
      return { code: room.code, playerId, token, room: toRoomView(room, playerId) };
    } catch (error) {
      if (error instanceof StoreError && error.code === "code_taken") {
        continue;
      }
      throw error;
    }
  }

  throw new HttpError(
    503,
    "Could not create a room right now. Please try again.",
    "room_create_failed",
  );
}

export async function joinRoom(
  rawCode: string,
  rawName: string,
): Promise<SessionInfo> {
  const code = normalizeCode(rawCode);
  const name = cleanName(rawName);
  const store = getStore();

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    assertLobbyJoinable(room);

    const playerId = randomUUID();
    const token = makeToken();
    const newPlayer: NewPlayer = {
      id: playerId,
      name,
      tokenHash: hashToken(token),
      isHost: false,
    };

    try {
      const updated = await store.addPlayer(code, newPlayer);
      const player = updated.players.find((entry) => entry.id === playerId);
      if (!player) {
        throw new HttpError(500, "Could not join the room.", "join_failed");
      }
      return { code, playerId, token, room: toRoomView(updated, playerId) };
    } catch (error) {
      if (error instanceof StoreError && error.code === "conflict") {
        continue;
      }
      throw mapStoreError(error);
    }
  }

  throw new HttpError(
    409,
    "The room changed while joining. Please try again.",
    "room_conflict",
  );
}

export async function peekRoom(rawCode: string): Promise<RoomPeek> {
  const room = await getRoomOrThrow(normalizeCode(rawCode));
  return toRoomPeek(room);
}

export interface AuthenticatedRoom {
  room: RoomData;
  player: StoredPlayer;
}

/**
 * Lightweight membership check for side endpoints (for example, the voice
 * token route). It must not advance turn timers or otherwise mutate the room.
 */
export async function authenticateRoomPlayer(
  rawCode: string,
  playerId: string,
  token: string,
): Promise<AuthenticatedRoom> {
  const room = await getRoomOrThrow(normalizeCode(rawCode));
  const player = authenticate(room, playerId, token);
  return { room, player };
}

export async function getRoomState(
  rawCode: string,
  playerId: string,
  token: string,
): Promise<RoomView> {
  const code = normalizeCode(rawCode);
  const store = getStore();

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    const player = authenticate(room, playerId, token);
    const now = Date.now();
    // Most polls only need the room read; don't issue a database write each time.
    if (now - player.lastSeenAt >= PRESENCE_TOUCH_MS) {
      await store.touchPlayer(code, player.id, PRESENCE_TOUCH_MS);
    }
    player.lastSeenAt = now;

    if (room.status === "lobby" && room.players.length > 1) {
      const host = room.players.find((entry) => entry.isHost);
      if (
        host &&
        host.id !== player.id &&
        now - host.lastSeenAt > HOST_IDLE_MS
      ) {
        const successor = [...room.players]
          .sort((a, b) => a.seat - b.seat)
          .find(
            (entry) =>
              entry.id !== host.id &&
              (entry.id === player.id ||
                now - entry.lastSeenAt <= PRESENCE_ONLINE_MS),
          );
        if (successor) {
          const copy = cloneRoom(room);
          for (const entry of copy.players) {
            entry.isHost = entry.id === successor.id;
          }
          const saved = await store.saveRoomWithRoster(
            copy,
            room.version,
          );
          if (!saved) continue;
          return toRoomView(
            markRoomSaved(copy, room.version, now),
            player.id,
            now,
          );
        }
      }
    }

    if (
      room.game &&
      room.game.phase === "awaitingPass" &&
      now >= room.game.phaseStartedAt + AUTO_PASS_MS
    ) {
      const copy = cloneRoom(room);
      copy.game = passTurn(copy.game!, now);
      const saved = await getStore().saveRoom(copy, room.version);
      if (!saved) continue;
      return toRoomView(markRoomSaved(copy, room.version, now), player.id);
    }

    if (
      room.game &&
      room.game.phase !== "finished" &&
      now >= turnStartedAt(room.game) + TURN_TIMEOUT_MS
    ) {
      const copy = cloneRoom(room);
      copy.game = skipTimedOutTurn(copy.game!, now);
      const saved = await getStore().saveRoom(copy, room.version);
      if (!saved) continue;
      return toRoomView(markRoomSaved(copy, room.version, now), player.id);
    }

    return toRoomView(room, player.id);
  }

  throw new HttpError(
    409,
    "The room is busy. Please refresh.",
    "room_conflict",
  );
}

export async function startRoom(
  rawCode: string,
  playerId: string,
  token: string,
): Promise<RoomView> {
  const code = normalizeCode(rawCode);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    const player = authenticate(room, playerId, token);

    if (!player.isHost) {
      throw new HttpError(403, "Only the host can start the match.", "not_host");
    }
    if (room.status !== "lobby") {
      throw new HttpError(409, "The match has already started.", "already_started");
    }
    if (room.players.length < MIN_PLAYERS) {
      throw new HttpError(
        409,
        "At least 2 players are needed to start.",
        "not_enough_players",
      );
    }

    const copy = cloneRoom(room);
    compactRoster(copy.players);
    const host = copy.players.find((entry) => entry.id === player.id)!;
    const gamePlayers: GamePlayer[] = copy.players.map((entry) => ({
      id: entry.id,
      name: entry.name,
      seat: entry.seat,
      color: entry.color,
      isHost: entry.isHost,
    }));
    copy.game = createMatch(gamePlayers, {
      seed: randomSeed(),
      firstSeat: host.seat,
      now: Date.now(),
    });
    copy.status = "playing";
    copy.winnerId = null;

    const saved = await getStore().saveRoomWithRoster(
      copy,
      room.version,
    );
    if (!saved) continue;
    return toRoomView(markRoomSaved(copy, room.version), player.id);
  }

  throw new HttpError(
    409,
    "The room changed while starting. Please try again.",
    "room_conflict",
  );
}

export interface LeaveResult {
  closed: boolean;
}

export async function leaveRoom(
  rawCode: string,
  playerId: string,
  token: string,
): Promise<LeaveResult> {
  const code = normalizeCode(rawCode);
  const store = getStore();

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    const player = authenticate(room, playerId, token);
    const remaining = room.players.filter((entry) => entry.id !== player.id);

    if (remaining.length === 0) {
      const deleted = await store.deleteRoom(code, room.version);
      if (!deleted) continue;
      return { closed: true };
    }

    const now = Date.now();
    const copy = cloneRoom(room);
    copy.players = remaining;

    if (player.isHost) {
      promoteHost(copy.players);
    }

    if (copy.status === "lobby") {
      compactRoster(copy.players);
    } else if (copy.status === "playing" && copy.game) {
      copy.game = removePlayerFromMatch(copy.game, player.id, now);
      syncGameHosts(copy);
      if (copy.game.phase === "finished") {
        copy.status = "finished";
        copy.winnerId = copy.game.winner?.playerId ?? null;
      }
    } else if (copy.game) {
      syncGameHosts(copy);
    }

    const saved = await store.removePlayerAndSave(
      copy,
      room.version,
      player.id,
    );
    if (!saved) continue;
    return { closed: false };
  }

  throw new HttpError(
    409,
    "The room changed while leaving. Please try again.",
    "room_conflict",
  );
}

export async function rematchRoom(
  rawCode: string,
  playerId: string,
  token: string,
): Promise<RoomView> {
  const code = normalizeCode(rawCode);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    const player = authenticate(room, playerId, token);

    if (room.status !== "finished" || !room.game) {
      throw new HttpError(
        409,
        "The match is still in progress.",
        "not_finished",
      );
    }
    if (room.players.length < MIN_PLAYERS) {
      throw new HttpError(
        409,
        "At least 2 players are needed for a rematch.",
        "not_enough_players",
      );
    }

    const copy = cloneRoom(room);
    compactRoster(copy.players);
    const host =
      copy.players.find((entry) => entry.isHost) ?? copy.players[0];
    const gamePlayers: GamePlayer[] = copy.players.map((entry) => ({
      id: entry.id,
      name: entry.name,
      seat: entry.seat,
      color: entry.color,
      isHost: entry.isHost,
    }));
    copy.game = createMatch(gamePlayers, {
      seed: randomSeed(),
      firstSeat: host.seat,
      now: Date.now(),
    });
    copy.status = "playing";
    copy.winnerId = null;

    const saved = await getStore().saveRoomWithRoster(
      copy,
      room.version,
    );
    if (!saved) continue;
    return toRoomView(markRoomSaved(copy, room.version), player.id);
  }

  throw new HttpError(
    409,
    "The room changed while restarting. Please try again.",
    "room_conflict",
  );
}

export async function revealRoomCard(
  rawCode: string,
  playerId: string,
  token: string,
): Promise<RoomView> {
  const code = normalizeCode(rawCode);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    const player = authenticate(room, playerId, token);
    requirePlayingRoom(room);
    const game = room.game!;
    assertTurnNotExpired(game);

    if (game.phase !== "awaitingDraw") {
      throw new HttpError(
        409,
        "A card has already been drawn this turn.",
        "card_already_drawn",
      );
    }
    const turnPlayer = currentPlayer(game);
    if (turnPlayer.id !== player.id) {
      throw new HttpError(409, "It is not your turn.", "not_your_turn");
    }

    const copy = cloneRoom(room);
    copy.game = revealCurrentCard(game, Date.now());
    const saved = await getStore().saveRoom(copy, room.version);
    if (!saved) continue;
    return toRoomView(markRoomSaved(copy, room.version), player.id);
  }

  throw new HttpError(
    409,
    "The room changed while drawing. Please try again.",
    "room_conflict",
  );
}

export interface ActionPayload {
  type: "move" | "bomb" | "swap";
  pawnIndex: number;
  targetPlayerId?: string;
  targetPawnIndex?: number;
}

export async function submitRoomAction(
  rawCode: string,
  playerId: string,
  token: string,
  action: ActionPayload,
): Promise<RoomView> {
  const code = normalizeCode(rawCode);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const room = await getRoomOrThrow(code);
    const player = authenticate(room, playerId, token);
    requirePlayingRoom(room);
    const game = room.game!;
    assertTurnNotExpired(game);

    if (game.phase !== "awaitingMove") {
      throw new HttpError(
        409,
        "There is no move waiting right now.",
        "no_pending_move",
      );
    }
    const turnPlayer = currentPlayer(game);
    if (turnPlayer.id !== player.id) {
      throw new HttpError(409, "It is not your turn.", "not_your_turn");
    }

    const move = selectMove(getLegalMoves(game), action);
    if (!move) {
      throw new HttpError(
        409,
        "That move isn't available anymore.",
        "illegal_move",
      );
    }

    const copy = cloneRoom(room);
    copy.game = applyLegalMove(game, move, Date.now());
    if (copy.game.phase === "finished" && copy.game.winner) {
      copy.status = "finished";
      copy.winnerId = copy.game.winner.playerId;
    }

    const saved = await getStore().saveRoom(copy, room.version);
    if (!saved) continue;
    return toRoomView(markRoomSaved(copy, room.version), player.id);
  }

  throw new HttpError(
    409,
    "The room changed while moving. Please try again.",
    "room_conflict",
  );
}

function selectMove(
  moves: LegalMove[],
  action: ActionPayload,
): LegalMove | null {
  if (action.type === "move") {
    return (
      moves.find(
        (move) => move.kind === "number" && move.pawnIndex === action.pawnIndex,
      ) ?? null
    );
  }
  if (action.type === "bomb") {
    return (
      moves.find(
        (move) =>
          move.kind === "bomb" &&
          move.pawnIndex === action.pawnIndex &&
          move.target.playerId === action.targetPlayerId &&
          move.target.pawnIndex === action.targetPawnIndex,
      ) ?? null
    );
  }
  return (
    moves.find(
      (move) =>
        move.kind === "swap" &&
        move.pawnIndex === action.pawnIndex &&
        move.target.playerId === action.targetPlayerId &&
        move.target.pawnIndex === action.targetPawnIndex,
    ) ?? null
  );
}

export function cleanName(rawName: unknown): string {
  const name = String(rawName ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX);
  if (!name) {
    throw new HttpError(400, "Please enter a name.", "invalid_name");
  }
  return name;
}

export function normalizeCode(rawCode: string): string {
  const code = String(rawCode ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(code)) {
    throw new HttpError(400, "That room code looks invalid.", "invalid_code");
  }
  return code;
}

function authenticate(
  room: RoomData,
  playerId: string,
  token: string,
): StoredPlayer {
  const player = room.players.find((entry) => entry.id === playerId);
  if (!player || player.tokenHash !== hashToken(token)) {
    throw new HttpError(
      401,
      "This session is no longer valid. Rejoin with the invite link.",
      "unauthorized",
    );
  }
  return player;
}

function requirePlayingRoom(
  room: RoomData,
): asserts room is RoomData & { game: GameState } {
  if (room.status === "lobby" || !room.game) {
    throw new HttpError(409, "The match has not started yet.", "not_started");
  }
  if (room.status === "finished") {
    throw new HttpError(409, "The match has already finished.", "finished");
  }
}

function assertLobbyJoinable(room: RoomData): void {
  if (room.status !== "lobby") {
    throw new HttpError(
      409,
      "This match has already started.",
      "already_started",
    );
  }
  if (room.players.length >= MAX_PLAYERS) {
    throw new HttpError(409, "This room is full.", "room_full");
  }
}

async function getRoomOrThrow(code: string): Promise<RoomData> {
  const room = await getStore().getRoom(code);
  if (!room) {
    throw new HttpError(
      404,
      "Room not found. Check the invite link.",
      "room_not_found",
    );
  }
  return room;
}

function mapStoreError(error: unknown): unknown {
  if (error instanceof StoreError) {
    switch (error.code) {
      case "not_found":
        return new HttpError(404, "Room not found.", "room_not_found");
      case "full":
        return new HttpError(409, "This room is full.", "room_full");
      case "started":
        return new HttpError(
          409,
          "This match has already started.",
          "already_started",
        );
      case "conflict":
        return new HttpError(
          409,
          "The room changed. Please try again.",
          "room_conflict",
        );
      case "code_taken":
        return new HttpError(
          503,
          "Could not create the room. Please try again.",
          "room_create_failed",
        );
    }
  }
  return error;
}

function cloneRoom(room: RoomData): RoomData {
  return structuredClone(room);
}

/**
 * Stores increment the version inside their compare-and-swap write, but they
 * return only a boolean. Mirror that increment on the response copy so clients
 * never receive a version older than the one now persisted.
 */
function markRoomSaved(
  room: RoomData,
  previousVersion: number,
  now = Date.now(),
): RoomData {
  room.version = previousVersion + 1;
  room.updatedAt = now;
  return room;
}

function promoteHost(players: StoredPlayer[]): void {
  const nextHost = [...players].sort((a, b) => a.seat - b.seat)[0];
  for (const entry of players) {
    entry.isHost = entry === nextHost;
  }
}

function compactRoster(players: StoredPlayer[]): void {
  players
    .sort((a, b) => a.seat - b.seat)
    .forEach((entry, index) => {
      entry.seat = index;
      entry.color = colorForSeat(index);
    });
}

function syncGameHosts(room: RoomData): void {
  if (!room.game) return;
  const hostId = room.players.find((entry) => entry.isHost)?.id;
  for (const entry of room.game.players) {
    entry.isHost = entry.id === hostId;
  }
}

function turnStartedAt(game: GameState): number {
  return game.turnStartedAt ?? game.phaseStartedAt ?? game.startedAt;
}

/**
 * AFK expiry used to be applied only by room reads, so a stale client could
 * still reveal or move after the deadline but before the next poll arrived.
 * Mutations now enforce the same deadline as the read path.
 */
function assertTurnNotExpired(game: GameState, now = Date.now()): void {
  if (game.phase === "finished") return;
  if (now < turnStartedAt(game) + TURN_TIMEOUT_MS) return;
  throw new HttpError(
    409,
    "Your turn timed out. Refreshing the room.",
    "turn_timeout",
  );
}

function makeRoomCode(): string {
  let code = "";
  for (let index = 0; index < 6; index++) {
    code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return code;
}

function makeToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function randomSeed(): number {
  return randomBytes(4).readUInt32LE(0);
}
