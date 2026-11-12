import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  await db.exec(await fs.readFile('db/schema.sql', 'utf8'));
  const migration = await fs.readFile('db/migrations/002_room_notifications.sql', 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  const messages = [];
  const unsubscribe = await db.listen('oops_room_changed', payload => messages.push(JSON.parse(payload)));
  const id = '11111111-1111-4111-8111-111111111111';
  await db.query("INSERT INTO rooms(id,code,status) VALUES($1,'LIVE01','lobby')", [id]);
  assert.deepEqual(messages, [{ code: 'LIVE01' }]);
  await db.exec("BEGIN; UPDATE rooms SET version=version+1 WHERE code='LIVE01'; ROLLBACK;");
  assert.equal(messages.length, 1, 'rollback must not broadcast');
  await db.exec("UPDATE rooms SET updated_at=now() WHERE code='LIVE01'");
  assert.equal(messages.length, 1, 'heartbeat must not broadcast');
  await db.exec("UPDATE rooms SET version=version+1 WHERE code='LIVE01'");
  assert.equal(messages.length, 2);
  await db.exec("DELETE FROM rooms WHERE code='LIVE01'");
  assert.equal(messages.length, 3);
  assert(messages.every(message => Object.keys(message).length === 1));
  await unsubscribe();
  console.log('PASS notifications: insert/update/delete; commit-only; no heartbeat or private-data broadcasts; migration rerunnable');
} finally { await db.close(); }
