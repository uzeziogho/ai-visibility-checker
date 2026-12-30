import { DurableObject } from 'cloudflare:workers';
import routes from './lib/routes.js';
import records from './lib/records.js';

// A Worker can have six requests waiting for a response at once; more would queue and use up their timeout.
const CONCURRENCY = 6;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 2 * DAY_MS;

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

// Customers, orders and reports, in one database of their own. Kept apart from UsageStore, which clears itself.
export class CustomerStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.records = new records.Records((sql, ...values) => ctx.storage.sql.exec(sql, ...values).toArray());
  }
  async saveReport(email, body) { await this.clearDaily(); return this.records.saveReport(email, body); }
  async saveOrder(order) { await this.clearDaily(); return this.records.saveOrder(order); }
  async saveRefund(paymentId, refund) { return this.records.saveRefund(paymentId, refund); }
  async report(id) { return this.records.report(id); }
  async list() { return this.records.list(); }
  async remove(customerId) { return this.records.remove(customerId); }
  async clearDaily() {
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }
  async alarm() {
    this.records.clearOld();
    await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }
}

export default {
  async fetch(request, env) {
    const store = env.USAGE_STORE.get(env.USAGE_STORE.idFromName('global'));
    // Holds personal details, so it is kept in the EU. `wrangler dev` can't do that, so `npm run dev:cloudflare` sets LOCAL.
    const customers = (env.LOCAL === 'true' ? env.CUSTOMER_STORE : env.CUSTOMER_STORE.jurisdiction('eu')).getByName('main');
    const { pathname, origin, searchParams } = new URL(request.url);
    const result = await routes.route({
      method: request.method,
      path: pathname,
      origin,
      test: searchParams.get('test') === '1',
      text: request.method === 'POST' ? await request.text() : '',
      ip: request.headers.get('CF-Connecting-IP') || 'unknown',
      code: request.headers.get('X-Access-Code') || '',
      webhook: { id: request.headers.get('webhook-id'), timestamp: request.headers.get('webhook-timestamp'), signature: request.headers.get('webhook-signature') }
    }, { store, records: customers, concurrency: CONCURRENCY });
    return result ? new Response(result.body, result) : new Response('Not found', { status: 404 });
  }
};
