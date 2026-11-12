-- Transactional notifications contain only the room code, never game/deck data.
-- No replication, cron, polling or additional tables are required.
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
