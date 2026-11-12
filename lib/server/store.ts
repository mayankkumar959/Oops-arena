import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { ColorId, GameState, RoomStatus } from "@/lib/game/types";
import { colorForSeat, MAX_PLAYERS } from "@/lib/game/config";
import { StoreError } from "./store-error";
import { emitRoomChange } from "./room-events";

export interface StoredPlayer {
  id: string;
  name: string;
  seat: number;
  color: ColorId;
  tokenHash: string;
  isHost: boolean;
  joinedAt: number;
  lastSeenAt: number;
}

export interface RoomData {
  id: string;
  code: string;
  status: RoomStatus;
  version: number;
  players: StoredPlayer[];
  game: GameState | null;
  winnerId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface NewPlayer {
  id: string;
  name: string;
  tokenHash: string;
  isHost: boolean;
}

export interface RoomStore {
  createRoom(room: RoomData): Promise<void>;
  getRoom(code: string): Promise<RoomData | null>;
  addPlayer(code: string, player: NewPlayer): Promise<RoomData>;
  touchPlayer(
    code: string,
    playerId: string,
    minIntervalMs: number,
  ): Promise<void>;
  saveRoom(room: RoomData, expectedVersion: number): Promise<boolean>;
  saveRoomWithRoster(
    room: RoomData,
    expectedVersion: number,
  ): Promise<boolean>;
  removePlayerAndSave(
    room: RoomData,
    expectedVersion: number,
    playerId: string,
  ): Promise<boolean>;
  deleteRoom(code: string, expectedVersion: number): Promise<boolean>;
  cleanupRooms(maxAgeMs: number): Promise<void>;
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

class MemoryRoomStore implements RoomStore {
  private readonly rooms = new Map<string, RoomData>();

  async createRoom(room: RoomData): Promise<void> {
    const code = normalizeCode(room.code);
    if (this.rooms.has(code)) {
      throw new StoreError("code_taken", "Room code already exists.");
    }
    this.rooms.set(code, structuredClone({ ...room, code }));
    emitRoomChange(code);
  }

  async getRoom(code: string): Promise<RoomData | null> {
    const room = this.rooms.get(normalizeCode(code));
    return room ? structuredClone(room) : null;
  }

  async addPlayer(code: string, player: NewPlayer): Promise<RoomData> {
    const key = normalizeCode(code);
    const room = this.rooms.get(key);
    if (!room) throw new StoreError("not_found");
    if (room.status !== "lobby") throw new StoreError("started");
    if (room.players.length >= MAX_PLAYERS) throw new StoreError("full");

    const seat =
      room.players.reduce((highest, entry) => Math.max(highest, entry.seat), -1) +
      1;
    if (seat >= MAX_PLAYERS) throw new StoreError("full");

    room.players.push({
      ...player,
      seat,
      color: colorForSeat(seat),
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
    });
    room.updatedAt = Date.now();
    room.version += 1;
    this.rooms.set(key, structuredClone(room));
    emitRoomChange(key);
    return structuredClone(room);
  }

  async saveRoom(room: RoomData, expectedVersion: number): Promise<boolean> {
    const key = normalizeCode(room.code);
    const current = this.rooms.get(key);
    if (!current || current.version !== expectedVersion) return false;

    const next = structuredClone(room);
    next.code = key;
    next.version = expectedVersion + 1;
    next.updatedAt = Date.now();
    this.rooms.set(key, next);
    emitRoomChange(key);
    return true;
  }

  async touchPlayer(
    code: string,
    playerId: string,
    minIntervalMs: number,
  ): Promise<void> {
    const room = this.rooms.get(normalizeCode(code));
    if (!room) return;
    const player = room.players.find((entry) => entry.id === playerId);
    if (!player) return;
    const now = Date.now();
    if (now - player.lastSeenAt < minIntervalMs) return;
    player.lastSeenAt = now;
    room.updatedAt = now;
  }

  async saveRoomWithRoster(
    room: RoomData,
    expectedVersion: number,
  ): Promise<boolean> {
    return this.saveRoom(room, expectedVersion);
  }

  async removePlayerAndSave(
    room: RoomData,
    expectedVersion: number,
    playerId: string,
  ): Promise<boolean> {
    const key = normalizeCode(room.code);
    const current = this.rooms.get(key);
    if (!current || current.version !== expectedVersion) return false;

    const next = structuredClone(room);
    next.players = next.players.filter((player) => player.id !== playerId);
    next.code = key;
    next.version = expectedVersion + 1;
    next.updatedAt = Date.now();
    this.rooms.set(key, next);
    emitRoomChange(key);
    return true;
  }

  async deleteRoom(code: string, expectedVersion: number): Promise<boolean> {
    const key = normalizeCode(code);
    const current = this.rooms.get(key);
    if (!current || current.version !== expectedVersion) return false;
    this.rooms.delete(key);
    emitRoomChange(key);
    return true;
  }

  async cleanupRooms(maxAgeMs: number): Promise<void> {
    const cutoff = Date.now() - maxAgeMs;
    for (const [code, room] of this.rooms) {
      if (room.updatedAt < cutoff) this.rooms.delete(code);
    }
  }
}

interface RoomRow {
  id: string;
  code: string;
  status: string;
  version: number | string;
  game: unknown;
  winner_id: string | null;
  created_at: unknown;
  updated_at: unknown;
  players: unknown;
}

class NeonRoomStore implements RoomStore {
  private readonly sql: NeonQueryFunction<false, false>;

  constructor(url: string) {
    this.sql = neon(url);
  }

  async createRoom(room: RoomData): Promise<void> {
    const queries = [
      this.sql`
        INSERT INTO rooms (id, code, status, version, game, winner_id, created_at, updated_at)
        VALUES (
          ${room.id}, ${room.code}, ${room.status}, ${room.version},
          ${room.game ? JSON.stringify(room.game) : null}::jsonb,
          ${room.winnerId},
          to_timestamp(${room.createdAt} / 1000.0),
          to_timestamp(${room.updatedAt} / 1000.0)
        )
      `,
      ...room.players.map(
        (player) => this.sql`
          INSERT INTO players (id, room_id, name, seat, color, token_hash, is_host, joined_at)
          VALUES (
            ${player.id}, ${room.id}, ${player.name}, ${player.seat}, ${player.color},
            ${player.tokenHash}, ${player.isHost},
            to_timestamp(${player.joinedAt} / 1000.0)
          )
        `,
      ),
    ];

    try {
      await this.sql.transaction(queries);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new StoreError("code_taken", "Room code already exists.");
      }
      throw error;
    }
  }

  async getRoom(code: string): Promise<RoomData | null> {
    const normalized = normalizeCode(code);
    const rows = await this.sql`
      SELECT
        r.id, r.code, r.status, r.version, r.game, r.winner_id,
        r.created_at, r.updated_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', p.id,
              'name', p.name,
              'seat', p.seat,
              'color', p.color,
              'tokenHash', p.token_hash,
              'isHost', p.is_host,
              'joinedAt', p.joined_at,
              'lastSeenAt', p.last_seen_at
            )
            ORDER BY p.seat
          ) FILTER (WHERE p.id IS NOT NULL),
          '[]'::json
        ) AS players
      FROM rooms r
      LEFT JOIN players p ON p.room_id = r.id
      WHERE r.code = ${normalized}
      GROUP BY r.id
      LIMIT 1
    `;

    if (rows.length === 0) return null;
    const row = rows[0] as unknown as RoomRow;
    const players = parseJson<Array<Record<string, unknown>>>(row.players, []);
    return {
      id: row.id,
      code: row.code,
      status: row.status as RoomStatus,
      version: Number(row.version),
      game: parseJson<GameState | null>(row.game, null),
      winnerId: row.winner_id,
      createdAt: toMillis(row.created_at),
      updatedAt: toMillis(row.updated_at),
      players: players.map((player) => ({
        id: String(player.id),
        name: String(player.name),
        seat: Number(player.seat),
        color: String(player.color) as ColorId,
        tokenHash: String(player.tokenHash),
        isHost: Boolean(player.isHost),
        joinedAt: toMillis(player.joinedAt),
        lastSeenAt: toMillis(player.lastSeenAt),
      })),
    };
  }

  async addPlayer(code: string, player: NewPlayer): Promise<RoomData> {
    const normalized = normalizeCode(code);

    try {
      // Lock the room row so two simultaneous joins cannot claim one seat.
      // The seat unique constraint is deferrable, so it cannot be used as an
      // ON CONFLICT arbiter; the row lock serializes this insert instead.
      await this.sql.transaction([
        this.sql`
          SELECT id FROM rooms WHERE code = ${normalized} FOR UPDATE
        `,
        this.sql`
          WITH info AS (
            SELECT
              r.id AS room_id,
              r.status,
              COALESCE(MAX(p.seat) + 1, 0)::int AS seat,
              COUNT(p.id)::int AS player_count
            FROM rooms r
            LEFT JOIN players p ON p.room_id = r.id
            WHERE r.code = ${normalized}
            GROUP BY r.id, r.status
          )
          INSERT INTO players (
            id, room_id, name, seat, color, token_hash, is_host, joined_at
          )
          SELECT
            ${player.id}, info.room_id, ${player.name}, info.seat,
            CASE info.seat
              WHEN 0 THEN 'coral'
              WHEN 1 THEN 'yellow'
              WHEN 2 THEN 'blue'
              WHEN 3 THEN 'green'
              WHEN 4 THEN 'violet'
              ELSE 'orange'
            END,
            ${player.tokenHash}, ${player.isHost}, now()
          FROM info
          WHERE info.status = 'lobby' AND info.player_count < ${MAX_PLAYERS}
        `,
        this.sql`
          UPDATE rooms
          SET version = version + 1, updated_at = now()
          WHERE code = ${normalized}
            AND EXISTS (SELECT 1 FROM players WHERE id = ${player.id})
        `,
      ]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new StoreError("conflict");
      throw error;
    }

    const room = await this.getRoom(normalized);
    if (!room) throw new StoreError("not_found");
    if (!room.players.some((entry) => entry.id === player.id)) {
      if (room.status !== "lobby") throw new StoreError("started");
      if (room.players.length >= MAX_PLAYERS) throw new StoreError("full");
      throw new StoreError("conflict");
    }
    return room;
  }

  async saveRoom(room: RoomData, expectedVersion: number): Promise<boolean> {
    const normalized = normalizeCode(room.code);
    const game = room.game ? JSON.stringify(room.game) : null;
    const rows = await this.sql`
      UPDATE rooms
      SET
        status = ${room.status},
        game = ${game}::jsonb,
        winner_id = ${room.winnerId},
        version = version + 1,
        updated_at = now()
      WHERE code = ${normalized} AND version = ${expectedVersion}
      RETURNING version
    `;
    return rows.length > 0;
  }

  async touchPlayer(
    code: string,
    playerId: string,
    minIntervalMs: number,
  ): Promise<void> {
    const normalized = normalizeCode(code);
    await this.sql`
      WITH touched AS (
        UPDATE players
        SET last_seen_at = now()
        WHERE id = ${playerId}
          AND room_id = (SELECT id FROM rooms WHERE code = ${normalized})
          AND last_seen_at < now() - (${minIntervalMs}::bigint * interval '1 millisecond')
        RETURNING room_id
      )
      UPDATE rooms
      SET updated_at = now()
      WHERE id IN (SELECT room_id FROM touched)
    `;
  }

  async saveRoomWithRoster(
    room: RoomData,
    expectedVersion: number,
  ): Promise<boolean> {
    const normalized = normalizeCode(room.code);
    const game = room.game ? JSON.stringify(room.game) : null;
    const roster = JSON.stringify(
      room.players.map((player) => ({
        id: player.id,
        name: player.name,
        seat: player.seat,
        color: player.color,
        is_host: player.isHost,
      })),
    );
    const rows = await this.sql`
      WITH updated AS (
        UPDATE rooms
        SET
          status = ${room.status},
          game = ${game}::jsonb,
          winner_id = ${room.winnerId},
          version = version + 1,
          updated_at = now()
        WHERE code = ${normalized} AND version = ${expectedVersion}
        RETURNING id
      ),
      roster AS (
        UPDATE players AS p
        SET
          name = v.name,
          seat = v.seat,
          color = v.color,
          is_host = v.is_host
        FROM updated AS u,
          jsonb_to_recordset(${roster}::jsonb)
            AS v(id uuid, name text, seat integer, color text, is_host boolean)
        WHERE p.room_id = u.id AND p.id = v.id
      )
      SELECT (SELECT count(*) FROM updated)::int AS updated_count
    `;
    return Number((rows[0] as { updated_count?: unknown })?.updated_count ?? 0) > 0;
  }

  async removePlayerAndSave(
    room: RoomData,
    expectedVersion: number,
    playerId: string,
  ): Promise<boolean> {
    const normalized = normalizeCode(room.code);
    const game = room.game ? JSON.stringify(room.game) : null;
    const roster = JSON.stringify(
      room.players.map((player) => ({
        id: player.id,
        name: player.name,
        seat: player.seat,
        color: player.color,
        is_host: player.isHost,
      })),
    );
    const rows = await this.sql`
      WITH updated AS (
        UPDATE rooms
        SET
          status = ${room.status},
          game = ${game}::jsonb,
          winner_id = ${room.winnerId},
          version = version + 1,
          updated_at = now()
        WHERE code = ${normalized} AND version = ${expectedVersion}
        RETURNING id
      ),
      removed AS (
        DELETE FROM players
        WHERE room_id = (SELECT id FROM updated) AND id = ${playerId}
      ),
      roster AS (
        UPDATE players AS p
        SET
          name = v.name,
          seat = v.seat,
          color = v.color,
          is_host = v.is_host
        FROM updated AS u,
          jsonb_to_recordset(${roster}::jsonb)
            AS v(id uuid, name text, seat integer, color text, is_host boolean)
        WHERE p.room_id = u.id AND p.id = v.id
      )
      SELECT (SELECT count(*) FROM updated)::int AS updated_count
    `;
    return Number((rows[0] as { updated_count?: unknown })?.updated_count ?? 0) > 0;
  }

  async deleteRoom(code: string, expectedVersion: number): Promise<boolean> {
    const normalized = normalizeCode(code);
    const rows = await this.sql`
      DELETE FROM rooms
      WHERE code = ${normalized} AND version = ${expectedVersion}
      RETURNING id
    `;
    return rows.length > 0;
  }

  async cleanupRooms(maxAgeMs: number): Promise<void> {
    await this.sql`
      DELETE FROM rooms
      WHERE updated_at < now() - (${maxAgeMs}::bigint * interval '1 millisecond')
    `;
  }
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function toMillis(value: unknown): number {
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Date.now();
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

const globalState = globalThis as typeof globalThis & {
  __oopsMemoryStore?: MemoryRoomStore;
  __oopsNeonStores?: Map<string, NeonRoomStore>;
};

let warnedMemoryStore = false;

export function getStore(): RoomStore {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    if (process.env.NODE_ENV === "production") {
      throw new StoreError("database_not_configured", "DATABASE_URL is missing from the server environment.");
    }
    if (!warnedMemoryStore) {
      warnedMemoryStore = true;
      console.warn(
        "[oops] DATABASE_URL is not set - using an in-memory store. Rooms will not survive across server instances.",
      );
    }
    if (!globalState.__oopsMemoryStore) {
      globalState.__oopsMemoryStore = new MemoryRoomStore();
    }
    return globalState.__oopsMemoryStore;
  }

  if (!globalState.__oopsNeonStores) {
    globalState.__oopsNeonStores = new Map();
  }
  let store = globalState.__oopsNeonStores.get(url);
  if (!store) {
    store = new NeonRoomStore(url);
    globalState.__oopsNeonStores.set(url, store);
  }
  return store;
}
