const crypto = require('crypto');
const { runCheck, exampleReport, isLive } = require('./checker');
const { isFromDodo, saveEvent } = require('./dodo');
const { canEmail, sendReportLink } = require('./email');

// Every address that is not a plain file. worker.mjs (Cloudflare) and server.js (local) both use this.
const MAX_BODY = 20000;
const MAX_EVENT = 200000;
const MAX_CODE_TRIES = 20;
const MAX_CHECKOUTS = 30;
// Report emails a day: to one address, from one visitor, and in total. Resend's free plan stops at 100.
const MAX_EMAILS = { to: 2, visitor: 5, total: 50 };
// The Dodo Payments product behind each buy link.
const PRODUCTS = { audit: 'DODO_REPORT_PRODUCT_ID', founding: 'DODO_WEEKLY_PRODUCT_ID' };
// What we need to make the report. Dodo asks for the name and email itself.
const ORDER_FIELDS = [
  { key: 'business', label: 'Business name', field_type: 'text', required: true },
  { key: 'website', label: 'Website', field_type: 'text', required: true },
  { key: 'trade', label: 'What you do, such as plumber', field_type: 'text', required: true },
  { key: 'town', label: 'Town or area you serve', field_type: 'text', required: true }
];

const json = (status, body) => ({ status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
const fail = (status, message, extra) => json(status, { ok: false, errors: [message], ...extra });
const digest = value => crypto.createHash('sha256').update(String(value)).digest();

const today = () => new Date().toISOString().slice(0, 10);
const redirect = Location => ({ status: 302, headers: { Location, 'Cache-Control': 'no-store' }, body: '' });

// Opens a Dodo checkout for one order. Dodo's plain payment links can't ask for the business details, so this uses its API.
async function checkout(name, { ip, origin, test }, { store }) {
  console.log(`buy_click ${name}`);
  const live = process.env.DODO_MODE === 'live';
  // A test checkout takes no money, so real visitors must not land on one. Ours is /buy/audit?test=1.
  if (!live && !test) return redirect('/closed');
  const key = process.env.DODO_PAYMENTS_API_KEY, product = process.env[PRODUCTS[name]];
  // Buyers see the "not open yet" page. A test says what went wrong instead.
  const stop = why => live ? redirect('/closed') : { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: `Test checkout did not open. ${why}` };
  if (!key || !product) return stop(`Missing setting: ${key ? PRODUCTS[name] : 'DODO_PAYMENTS_API_KEY'}.`);
  if (!await store.take(`${today()}:buy:${ip}`, MAX_CHECKOUTS)) return stop('Too many tries today.');
  try {
    const res = await fetch(`https://${live ? 'live' : 'test'}.dodopayments.com/checkouts`, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ product_cart: [{ product_id: product, quantity: 1 }], custom_fields: ORDER_FIELDS, return_url: `${origin}/thanks` })
    });
    const { checkout_url: url, message, error: reason } = await res.json().catch(() => ({}));
    if (!res.ok || !/^https:\/\/([a-z0-9-]+\.)*dodopayments\.com\//.test(url || '')) throw new Error(`Dodo answered ${res.status} without a checkout: ${String(message || reason || 'no reason given').slice(0, 300)}`);
    return redirect(url);
  } catch (error) {
    console.error(`Checkout for ${name} failed: ${error.message}`);
    return stop(error.message);
  }
}

// Returns the reply to send when the access code is missing or wrong, or null when it is right.
async function refuse({ ip, code }, { store }) {
  const secret = process.env.CHECK_ACCESS_CODE;
  if (!secret) return fail(503, 'This page is locked. Set CHECK_ACCESS_CODE in the hosting settings to use it.');
  const triesKey = `${today()}:code:${ip}`;
  // Checked before the code, so guessing stops even if a later guess would be right.
  if (await store.get(triesKey) >= MAX_CODE_TRIES) return fail(429, 'Too many wrong codes. Please try again tomorrow.');
  if (crypto.timingSafeEqual(digest(code), digest(secret))) return null;
  if (code) await store.take(triesKey, MAX_CODE_TRIES);
  return fail(401, code ? 'That access code is not right.' : 'Enter your access code.', { needsCode: true });
}
async function mayEmail(email, ip, store) {
  return await store.take(`${today()}:mail-to:${email}`, MAX_EMAILS.to) && await store.take(`${today()}:mail-ip:${ip}`, MAX_EMAILS.visitor) && store.take(`${today()}:mail`, MAX_EMAILS.total);
}
// Keeps a finished report and gives it a private link. A free one is kept only when the visitor asks for it by email.
// Whatever goes wrong here, the visitor still gets the report they waited for.
async function keep(report, email, { ip, origin }, { store, records, free }) {
  if (report.mode !== 'live' || !records) return {};
  if (free && !email) return {};
  try {
    if (free && !await mayEmail(email, ip, store)) return { emailed: false };
    const { id, previous } = await records.saveReport(email, report);
    // The ID is after the #, so it stays out of server logs.
    const link = `${origin}/report#${id}`;
    return { link, previous, ...(free && { emailed: await sendReportLink(email, link) }) };
  } catch (error) {
    console.error(`Saving a report failed: ${error.message}`);
    return free ? { emailed: false } : { notSaved: true };
  }
}
async function run(request, options) {
  if (request.text.length > MAX_BODY) return fail(413, 'Request too large.');
  let input;
  try { input = JSON.parse(request.text || '{}') || {}; } catch { return fail(400, 'Invalid request.'); }
  let email = String(input.email || '').trim().toLowerCase();
  if (options.free) {
    // The form hides the box while emails are switched off, so an address sent anyway is dropped.
    if (!canEmail()) email = '';
    if (email && (email.length > 160 || !/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email))) return fail(400, 'Enter a valid email, or leave it empty.');
  }
  try {
    const { status, body } = await runCheck(input, request.ip, options);
    return json(status, body.score ? { ...body, ...await keep(body, email, request, options) } : body);
  } catch (error) {
    console.error(error);
    return fail(502, 'The AI engines did not respond. Please try again shortly.');
  }
}
async function check(request, options) {
  // Demo reports are free, so they work without a code. Live checks cost money, so they stay locked until there is one.
  const needsCode = Boolean(process.env.CHECK_ACCESS_CODE) || isLive();
  const refused = needsCode && await refuse(request, options);
  return refused || run(request, { ...options, trusted: needsCode });
}
async function dodoEvent({ text, webhook = {} }, { records }) {
  if (text.length > MAX_EVENT) return fail(413, 'Request too large.');
  if (!isFromDodo(text, webhook, process.env.DODO_WEBHOOK_SECRET)) return fail(401, 'Not signed by Dodo Payments.');
  const plans = Object.fromEntries(Object.entries(PRODUCTS).map(([plan, setting]) => [process.env[setting], plan]));
  try {
    const event = JSON.parse(text);
    const saved = await saveEvent(event, { records, plans, test: process.env.DODO_MODE !== 'live' });
    if (!saved) console.warn(`Dodo event ${event.type} ${webhook.id} was not about one of our orders`);
    return json(200, { ok: true, saved });
  } catch (error) {
    // Anything but a 200 makes Dodo send the event again later.
    console.error(`Dodo event ${webhook.id} failed: ${error.message}`);
    return fail(500, 'Could not save the event.');
  }
}
// The private list. GET shows every customer. POST { remove: id } deletes one, with their orders and reports.
async function customers(request, options) {
  const refused = await refuse(request, options);
  if (refused) return refused;
  if (request.method === 'GET') return json(200, { ok: true, customers: await options.records.list() });
  let input;
  try { input = JSON.parse(request.text) || {}; } catch { return fail(400, 'Invalid request.'); }
  if (!Number.isInteger(input.remove)) return fail(400, 'Invalid request.');
  return await options.records.remove(input.remove) ? json(200, { ok: true }) : fail(404, 'That customer is already deleted.');
}

// request: { method, path, origin, test, text, ip, code, webhook }. options: { store, records, concurrency }. Returns { status, headers, body }, or null when no route matches.
async function route(request, options) {
  const { method, path } = request;
  const buy = path.match(/^\/buy\/(\w+)$/)?.[1];
  if (buy && Object.hasOwn(PRODUCTS, buy)) return checkout(buy, request, options);
  if (path === '/api/example') return json(200, exampleReport());
  // The short public check. It needs no code because it has its own daily limit and never pays an AI.
  if (path === '/api/free') return method === 'POST' ? run(request, { ...options, free: true }) : json(200, { ok: true, email: canEmail() });
  const reportId = path.match(/^\/api\/report\/([\w-]{32})$/)?.[1];
  if (reportId) {
    const report = await options.records?.report(reportId);
    return report ? json(200, report) : fail(404, 'We can’t find this report. Free reports are deleted after 90 days.');
  }
  if (path === '/api/customers') return customers(request, options);
  if (path === '/api/dodo') return method === 'POST' ? dodoEvent(request, options) : fail(405, 'Method not allowed');
  if (path === '/api/check') return method === 'POST' ? check(request, options) : fail(405, 'Method not allowed');
  return null;
}
module.exports = { route };
