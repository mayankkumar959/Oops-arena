import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@neondatabase/serverless';

// A deployment gate verifies the real runtime/driver/session combination.
// Local builds don't read .env files or contact the production database.
if (process.env.VERCEL !== '1') {
  console.log('Neon live session check: runs on Vercel deployments only.');
} else {
  assert(process.env.DATABASE_URL?.trim(), 'DATABASE_URL is required');
  const url = new URL(process.env.DATABASE_URL.trim());
  url.hostname = url.hostname.replace(/-pooler(?=\.)/, '');
  const clients = Array.from({ length: 2 }, () => new Client({ connectionString: url.toString(), connectionTimeoutMillis: 8000 }));
  let timeout;
  try {
    await Promise.all(clients.map(client => client.connect()));
    const trigger = await clients[0].query("SELECT 1 FROM pg_trigger WHERE tgname='oops_room_change' AND NOT tgisinternal");
    assert.equal(trigger.rowCount, 1, 'Apply 002_room_notifications.sql before deployment');
    const nonce = randomUUID();
    const received = new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Cross-session notification timed out')), 8000);
      clients[0].on('notification', message => { if (message.channel === 'oops_live_verify' && message.payload === nonce) resolve(); });
      clients[0].on('error', reject);
    });
    // Attach a rejection handler before awaiting other I/O.
    received.catch(() => {});
    await clients[0].query('LISTEN oops_live_verify');
    await clients[1].query("SELECT pg_notify('oops_live_verify', $1)", [nonce]);
    await received;
    console.log('Neon live session check passed: direct connection, production trigger, cross-session notifications.');
  } finally {
    clearTimeout(timeout);
    await Promise.allSettled(clients.map(client => client.end()));
  }
}
