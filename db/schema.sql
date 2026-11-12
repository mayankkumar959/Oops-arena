-- Oops! — Neon Postgres schema
-- Run this once against your Neon database (SQL editor or psql) before deploying.
-- The app falls back to an in-memory store when DATABASE_URL is not set.

CREATE TABLE IF NOT EXISTS rooms (
  id          UUID PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL CHECK (status IN ('lobby', 'playing', 'finished')),
  version     BIGINT NOT NULL DEFAULT 1,
  game        JSONB,
  winner_id   UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS players (
  id          UUID PRIMARY KEY,
  room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  seat        INTEGER NOT NULL,
  color       TEXT NOT NULL,
  token_hash  TEXT NOT NULL,
  is_host     BOOLEAN NOT NULL DEFAULT false,
  joined_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT players_room_seat_key
    UNIQUE (room_id, seat) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS players_room_id_idx ON players(room_id);
CREATE INDEX IF NOT EXISTS rooms_updated_at_idx ON rooms(updated_at);

-- Broadcast only committed room mutations. Presence timestamp writes stay quiet.
CREATE OR REPLACE FUNCTION oops_notify_room_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('oops_room_changed', json_build_object(
    'code', CASE WHEN TG_OP = 'DELETE' THEN OLD.code ELSE NEW.code END
  )::text);
  RETURN NULL;
END;
$$;
CREATE OR REPLACE TRIGGER oops_room_change
AFTER INSERT OR UPDATE OF version, status OR DELETE ON rooms
FOR EACH ROW EXECUTE FUNCTION oops_notify_room_change();

-- Optional housekeeping: delete abandoned rooms after 24 hours.
-- DELETE FROM rooms WHERE updated_at < now() - interval '24 hours';
