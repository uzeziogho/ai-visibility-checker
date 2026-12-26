import { DurableObject } from 'cloudflare:workers';
import checker from './lib/checker.js';

const MAX_BODY = 20000;
// A Worker can have six requests waiting for a response at once; more would queue and use up their timeout.
const CONCURRENCY = 6;
const KEEP_MS = 48 * 60 * 60 * 1000;

const json = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// Workers run in many short-lived copies, so limits and cached answers live in one durable object.
export class UsageStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)');
  }
  async take(key, limit) {
    const count = this.read(key) || 0;
    if (count >= limit) return false;
    await this.put(key, count + 1);
    return true;
  }
  async get(key) { return this.read(key); }
  read(key) {
    const [row] = this.sql.exec('SELECT value FROM entries WHERE key = ?', key).toArray();
    return row && JSON.parse(row.value);
  }
  async put(key, value) {
    this.sql.exec('INSERT OR REPLACE INTO entries (key, value, at) VALUES (?, ?, ?)', key, JSON.stringify(value), Date.now());
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }
  // Clears old emails, IP addresses and answers.
  async alarm() {
    this.sql.exec('DELETE FROM entries WHERE at <= ?', Date.now() - KEEP_MS);
    if (this.sql.exec('SELECT 1 FROM entries LIMIT 1').toArray().length) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS / 2);
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/check') return json(404, { ok: false, errors: ['Not found'] });
    if (request.method !== 'POST') return json(405, { ok: false, errors: ['Method not allowed'] });
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json(413, { ok: false, errors: ['Request too large.'] });
    let input;
    try { input = JSON.parse(raw || '{}') || {}; } catch { return json(400, { ok: false, errors: ['Invalid request.'] }); }
    try {
      const store = env.USAGE_STORE.get(env.USAGE_STORE.idFromName('global'));
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const result = await checker.runCheck(input, ip, { store, concurrency: CONCURRENCY });
      return json(result.status, result.body);
    } catch (error) {
      console.error(error);
      return json(502, { ok: false, errors: ['The AI engines did not respond. Please try again shortly.'] });
    }
  }
};
