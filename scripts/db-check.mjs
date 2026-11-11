/**
 * Runs the real Postgres schema and the tricky Neon store statements inside
 * PGlite (Postgres compiled to WASM). This catches SQL/constraint mistakes
 * without needing a live Neon project.
 *
 * Usage: npm run test:db
 */
import fs from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const schema = await fs.readFile(path.join(root, "db/schema.sql"), "utf8");
const migration = await fs.readFile(
  path.join(root, "db/migrations/001_room_lifecycle.sql"),
  "utf8",
);

const db = new PGlite();
let checks = 0;

function assert(condition, message) {
  checks += 1;
  if (!condition) throw new Error(`ASSERT: ${message}`);
}

try {
  await db.exec(schema);
  // Migration must work on the current schema and be safe to re-run.
  await db.exec(migration);
  await db.exec(migration);

  const constraint = await db.query(
    `SELECT condeferrable
     FROM pg_constraint
     WHERE conname = 'players_room_seat_key'`,
  );
  assert(constraint.rows[0]?.condeferrable === true, "seat constraint is deferrable");

  const roomId = "11111111-1111-4111-8111-111111111111";
  const p1 = "22222222-2222-4222-8222-222222222222";
  const p2 = "33333333-3333-4333-8333-333333333333";
  const p3 = "44444444-4444-4444-8444-444444444444";
  const p4 = "55555555-5555-4555-8555-555555555555";

  await db.query(
    `INSERT INTO rooms (id, code, status, version, game, winner_id, created_at, updated_at)
     VALUES ($1, 'TEST', 'lobby', 0, NULL, NULL, now(), now())`,
    [roomId],
  );
  await db.query(
    `INSERT INTO players (id, room_id, name, seat, color, token_hash, is_host, joined_at, last_seen_at)
     VALUES
       ($1, $4, 'Host', 0, 'coral', 'h1', true, now(), now()),
       ($2, $4, 'Guest', 2, 'yellow', 'h2', false, now(), now()),
       ($3, $4, 'Late', 4, 'violet', 'h3', false, now(), now())`,
    [p1, p2, p3, roomId],
  );

  // saveRoomWithRoster: seats [0,2,4] -> [0,1,2] in one statement. A
  // non-deferrable unique constraint would fail if a row is updated upward
  // before its old seat has been vacated.
  const roster1 = JSON.stringify([
    { id: p1, name: "Host", seat: 0, color: "coral", is_host: true },
    { id: p2, name: "Guest", seat: 1, color: "yellow", is_host: false },
    { id: p3, name: "Late", seat: 2, color: "blue", is_host: false },
  ]);
  const save = await db.query(
    `WITH updated AS (
       UPDATE rooms
       SET status = $1, game = $2::jsonb, winner_id = $3,
           version = version + 1, updated_at = now()
       WHERE code = $4 AND version = $5
       RETURNING id
     ),
     roster AS (
       UPDATE players AS p
       SET name = v.name, seat = v.seat, color = v.color, is_host = v.is_host
       FROM updated AS u,
         jsonb_to_recordset($6::jsonb)
           AS v(id uuid, name text, seat integer, color text, is_host boolean)
       WHERE p.room_id = u.id AND p.id = v.id
     )
     SELECT (SELECT count(*) FROM updated)::int AS updated_count`,
    ["playing", null, null, "TEST", 0, roster1],
  );
  assert(save.rows[0].updated_count === 1, "saveRoomWithRoster updated the room");

  const afterSave = await db.query(
    `SELECT seat, color, is_host
     FROM players WHERE room_id = $1 ORDER BY seat`,
    [roomId],
  );
  assert(
    afterSave.rows.map((row) => row.seat).join(",") === "0,1,2",
    "seats compacted despite transient unique conflicts",
  );
  assert(
    afterSave.rows.map((row) => row.color).join(",") === "coral,yellow,blue",
    "colors updated from the JSON roster",
  );
  assert(afterSave.rows[0].is_host === true, "host flag preserved");

  // removePlayerAndSave: delete the leaver and compact the remaining roster.
  const roster2 = JSON.stringify([
    { id: p1, name: "Host", seat: 0, color: "coral", is_host: true },
    { id: p3, name: "Late", seat: 1, color: "yellow", is_host: false },
  ]);
  const remove = await db.query(
    `WITH updated AS (
       UPDATE rooms
       SET status = $1, game = $2::jsonb, winner_id = $3,
           version = version + 1, updated_at = now()
       WHERE code = $4 AND version = $5
       RETURNING id
     ),
     removed AS (
       DELETE FROM players
       WHERE room_id = (SELECT id FROM updated) AND id = $6
     ),
     roster AS (
       UPDATE players AS p
       SET name = v.name, seat = v.seat, color = v.color, is_host = v.is_host
       FROM updated AS u,
         jsonb_to_recordset($7::jsonb)
           AS v(id uuid, name text, seat integer, color text, is_host boolean)
       WHERE p.room_id = u.id AND p.id = v.id
     )
     SELECT (SELECT count(*) FROM updated)::int AS updated_count`,
    ["playing", null, null, "TEST", 1, p2, roster2],
  );
  assert(remove.rows[0].updated_count === 1, "removePlayerAndSave updated the room");

  const afterRemove = await db.query(
    `SELECT id, seat FROM players WHERE room_id = $1 ORDER BY seat`,
    [roomId],
  );
  assert(afterRemove.rows.length === 2, "leaver row deleted");
  assert(afterRemove.rows[0].id === p1 && afterRemove.rows[1].id === p3, "roster kept");
  assert(afterRemove.rows[1].seat === 1, "remaining seat compacted");

  // touchPlayer heartbeat CTE.
  await db.query(
    `WITH touched AS (
       UPDATE players
       SET last_seen_at = now()
       WHERE id = $1
         AND room_id = (SELECT id FROM rooms WHERE code = $2)
         AND last_seen_at < now() - ($3::bigint * interval '1 millisecond')
       RETURNING room_id
     )
     UPDATE rooms
     SET updated_at = now()
     WHERE id IN (SELECT room_id FROM touched)`,
    [p1, "TEST", 0],
  );
  const touch = await db.query(
    `SELECT last_seen_at FROM players WHERE id = $1`,
    [p1],
  );
  assert(touch.rows.length === 1, "heartbeat query ran");

  // addPlayer transaction shape: lock room, insert MAX(seat)+1, bump version.
  await db.query(`UPDATE rooms SET status = 'lobby' WHERE code = 'TEST'`);
  await db.transaction(async (tx) => {
    await tx.query(`SELECT id FROM rooms WHERE code = $1 FOR UPDATE`, ["TEST"]);
    await tx.query(
      `WITH info AS (
         SELECT r.id AS room_id, r.status,
                COALESCE(MAX(p.seat) + 1, 0)::int AS seat,
                COUNT(p.id)::int AS player_count
         FROM rooms r
         LEFT JOIN players p ON p.room_id = r.id
         WHERE r.code = $1
         GROUP BY r.id, r.status
       )
       INSERT INTO players (
         id, room_id, name, seat, color, token_hash, is_host, joined_at
       )
       SELECT
         $2, info.room_id, $3, info.seat,
         CASE info.seat
           WHEN 0 THEN 'coral' WHEN 1 THEN 'yellow' WHEN 2 THEN 'blue'
           WHEN 3 THEN 'green' WHEN 4 THEN 'violet' ELSE 'orange' END,
         $4, false, now()
       FROM info
       WHERE info.status = 'lobby' AND info.player_count < 6`,
      ["TEST", p2, "Rejoin", "h4"],
    );
    await tx.query(
      `UPDATE rooms SET version = version + 1, updated_at = now()
       WHERE code = $1 AND EXISTS (SELECT 1 FROM players WHERE id = $2)`,
      ["TEST", p2],
    );
  });
  const afterJoin = await db.query(
    `SELECT seat FROM players WHERE id = $1`,
    [p2],
  );
  assert(afterJoin.rows[0]?.seat === 2, "join claimed the next free seat");

  // Joining a started room must insert nothing.
  await db.query(`UPDATE rooms SET status = 'playing' WHERE code = 'TEST'`);
  await db.transaction(async (tx) => {
    await tx.query(`SELECT id FROM rooms WHERE code = $1 FOR UPDATE`, ["TEST"]);
    await tx.query(
      `WITH info AS (
         SELECT r.id AS room_id, r.status,
                COALESCE(MAX(p.seat) + 1, 0)::int AS seat,
                COUNT(p.id)::int AS player_count
         FROM rooms r
         LEFT JOIN players p ON p.room_id = r.id
         WHERE r.code = $1
         GROUP BY r.id, r.status
       )
       INSERT INTO players (
         id, room_id, name, seat, color, token_hash, is_host, joined_at
       )
       SELECT
         $2, info.room_id, $3, info.seat,
         CASE info.seat
           WHEN 0 THEN 'coral' WHEN 1 THEN 'yellow' WHEN 2 THEN 'blue'
           WHEN 3 THEN 'green' WHEN 4 THEN 'violet' ELSE 'orange' END,
         $4, false, now()
       FROM info
       WHERE info.status = 'lobby' AND info.player_count < 6`,
      ["TEST", p4, "TooLate", "h5"],
    );
  });
  const afterBlockedJoin = await db.query(
    `SELECT id FROM players WHERE id = $1`,
    [p4],
  );
  assert(afterBlockedJoin.rows.length === 0, "join blocked after match start");

  // 24h cleanup.
  await db.query(
    `UPDATE rooms SET updated_at = now() - interval '48 hours' WHERE id = $1`,
    [roomId],
  );
  const cleaned = await db.query(
    `DELETE FROM rooms
     WHERE updated_at < now() - ($1::bigint * interval '1 millisecond')
     RETURNING id`,
    [24 * 60 * 60 * 1000],
  );
  assert(cleaned.rows.length === 1, "cleanup deleted the stale room");

  console.log(`DB check passed (${checks} assertions).`);
} finally {
  await db.close();
}
