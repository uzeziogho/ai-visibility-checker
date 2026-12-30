const crypto = require('crypto');

// Customers, orders and reports. Everything that is kept for longer than a few days is here.
// `query(sql, ...values)` runs one statement and returns its rows. worker.mjs and server.js each pass their own.
const DAY_MS = 24 * 60 * 60 * 1000;
// A report is deleted after this, unless its customer has ordered. The privacy page and the email promise it.
const KEEP_REPORT_DAYS = 90;
const TABLES = [
  `CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, created_at INTEGER NOT NULL)`,
  // id is Dodo's subscription ID, or its payment ID for a one-off report. payment_id is the latest payment, which a refund refers to.
  `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, plan TEXT NOT NULL, status TEXT NOT NULL, refund TEXT, payment_id TEXT,
    amount INTEGER, currency TEXT, business TEXT, website TEXT, trade TEXT, town TEXT, test INTEGER NOT NULL, created_at INTEGER NOT NULL, status_at INTEGER NOT NULL)`,
  // One row for each check. id is the secret part of the report's link, and body is the whole report as JSON.
  `CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, kind TEXT NOT NULL, business TEXT NOT NULL, domain TEXT NOT NULL, category TEXT NOT NULL, location TEXT NOT NULL,
    score INTEGER NOT NULL, checked_at INTEGER NOT NULL, created_at INTEGER NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS reports_by_customer ON reports (customer_id, checked_at)`,
  `CREATE INDEX IF NOT EXISTS orders_by_customer ON orders (customer_id)`
];

class Records {
  constructor(query) {
    this.query = query;
    TABLES.forEach(sql => query(sql));
  }
  customer(email, name) {
    this.query('INSERT INTO customers (email, name, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO UPDATE SET name = COALESCE(excluded.name, name)', email.trim().toLowerCase(), name || null, Date.now());
    return this.query('SELECT id FROM customers WHERE email = ?', email.trim().toLowerCase())[0].id;
  }
  // Saves a report and returns its ID, with the score from the last time the same questions were asked for this customer.
  saveReport(email, body) {
    const customer = this.customer(email), checkedAt = Date.parse(body.generatedAt);
    const same = [customer, body.free ? 'free' : 'full', body.domain, body.category.toLowerCase(), body.location.toLowerCase()];
    const match = 'customer_id = ? AND kind = ? AND domain = ? AND category = ? AND location = ?';
    const [last] = this.query(`SELECT score, checked_at FROM reports WHERE ${match} AND checked_at < ? ORDER BY checked_at DESC LIMIT 1`, ...same, checkedAt);
    const previous = last ? { score: last.score, generatedAt: new Date(last.checked_at).toISOString() } : null;
    // Running a check again within a day reuses its answers. That updates the saved report and keeps its link.
    const [again] = this.query(`SELECT id FROM reports WHERE ${match} AND checked_at = ?`, ...same, checkedAt);
    const id = again?.id || crypto.randomBytes(24).toString('base64url');
    this.query('INSERT INTO reports (id, customer_id, kind, domain, category, location, business, score, checked_at, created_at, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET business = excluded.business, score = excluded.score, body = excluded.body',
      id, ...same, body.business, body.score.visibilityScore, checkedAt, Date.now(), JSON.stringify({ ...body, previous }));
    return { id, previous };
  }
  report(id) {
    const [row] = this.query('SELECT body FROM reports WHERE id = ?', id);
    return row ? JSON.parse(row.body) : null;
  }
  // Dodo can send the same event twice or out of order, so an older event never replaces a newer status.
  saveOrder({ id, email, name, plan, status, at, payment, details = {}, test }) {
    const [old] = this.query('SELECT * FROM orders WHERE id = ?', id);
    // Dodo may sell other things on the same account. Without a plan, only an order that is already here is updated.
    if (!old && !plan) return false;
    const newer = status && (!old || at >= old.status_at);
    const row = {
      customer_id: this.customer(email, name), plan: plan || old.plan,
      status: newer ? status : old?.status || 'active', status_at: newer ? at : old?.status_at || 0,
      refund: old?.refund || null, payment_id: payment?.id || old?.payment_id || null, amount: payment?.amount ?? old?.amount ?? null, currency: payment?.currency || old?.currency || null,
      business: details.business || old?.business || null, website: details.website || old?.website || null, trade: details.trade || old?.trade || null, town: details.town || old?.town || null,
      test: test ? 1 : 0, created_at: old?.created_at || at
    };
    const columns = Object.keys(row);
    this.query(`INSERT OR REPLACE INTO orders (id, ${columns.join(', ')}) VALUES (?${', ?'.repeat(columns.length)})`, id, ...Object.values(row));
    return true;
  }
  saveRefund(paymentId, refund) {
    return this.query('UPDATE orders SET refund = ? WHERE payment_id = ? RETURNING id', refund, paymentId).length > 0;
  }
  list() {
    const orders = this.query('SELECT * FROM orders ORDER BY created_at DESC');
    const reports = this.query('SELECT id, customer_id, kind, business, domain, score, checked_at FROM reports ORDER BY checked_at DESC');
    return this.query('SELECT * FROM customers ORDER BY created_at DESC').map(c => ({
      ...c, orders: orders.filter(o => o.customer_id === c.id), reports: reports.filter(r => r.customer_id === c.id)
    }));
  }
  remove(customerId) {
    this.query('DELETE FROM reports WHERE customer_id = ?', customerId);
    this.query('DELETE FROM orders WHERE customer_id = ?', customerId);
    return this.query('DELETE FROM customers WHERE id = ? RETURNING id', customerId).length > 0;
  }
  // Runs once a day.
  clearOld(now = Date.now()) {
    this.query('DELETE FROM reports WHERE created_at <= ? AND customer_id NOT IN (SELECT customer_id FROM orders)', now - KEEP_REPORT_DAYS * DAY_MS);
    this.query('DELETE FROM customers WHERE id NOT IN (SELECT customer_id FROM orders) AND id NOT IN (SELECT customer_id FROM reports)');
  }
}
module.exports = { Records, KEEP_REPORT_DAYS };
