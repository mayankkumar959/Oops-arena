-- Migration for databases that were created before room lifecycle support.
-- New installs only need db/schema.sql; run this only if you already applied
-- an older version of the schema.
--
-- 1. Make the seat uniqueness check deferrable so lobby/rematch seat
--    compaction can update several players in one statement.
-- 2. Index updated_at for the 24h room cleanup query.

ALTER TABLE players
  DROP CONSTRAINT IF EXISTS players_room_id_seat_key;

ALTER TABLE players
  DROP CONSTRAINT IF EXISTS players_room_seat_key;

ALTER TABLE players
  ADD CONSTRAINT players_room_seat_key
  UNIQUE (room_id, seat) DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX IF NOT EXISTS rooms_updated_at_idx ON rooms(updated_at);

ALTER TABLE players
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
