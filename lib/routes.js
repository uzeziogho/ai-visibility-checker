const crypto = require('crypto');
const { runCheck, exampleReport, isLive } = require('./checker');

// Every address that is not a plain file. worker.mjs (Cloudflare) and server.js (local) both use this.
const MAX_BODY = 20000;
const MAX_CODE_TRIES = 20;
const MAX_CHECKOUTS = 30;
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

async function run(text, ip, options) {
  if (text.length > MAX_BODY) return fail(413, 'Request too large.');
  let input;
  try { input = JSON.parse(text || '{}') || {}; } catch { return fail(400, 'Invalid request.'); }
  try {
    const result = await runCheck(input, ip, options);
    return json(result.status, result.body);
  } catch (error) {
    console.error(error);
    return fail(502, 'The AI engines did not respond. Please try again shortly.');
  }
}
async function check({ text, ip, code }, options) {
  const secret = process.env.CHECK_ACCESS_CODE;
  let trusted = false;
  // Live checks cost money, so they stay locked until there is a code.
  if (!secret && isLive()) return fail(503, 'The checker is locked. Set CHECK_ACCESS_CODE in the hosting settings to use it.');
  if (secret) {
    const triesKey = `${today()}:code:${ip}`;
    // Checked before the code, so guessing stops even if a later guess would be right.
    if (await options.store.get(triesKey) >= MAX_CODE_TRIES) return fail(429, 'Too many wrong codes. Please try again tomorrow.');
    trusted = crypto.timingSafeEqual(digest(code), digest(secret));
    if (!trusted) {
      if (code) await options.store.take(triesKey, MAX_CODE_TRIES);
      return fail(401, code ? 'That access code is not right.' : 'Enter your access code.', { needsCode: true });
    }
  }
  return run(text, ip, { ...options, trusted });
}

// request: { method, path, origin, test, text, ip, code }. Returns { status, headers, body }, or null when no route matches.
async function route(request, options) {
  const { method, path } = request;
  const buy = path.match(/^\/buy\/(\w+)$/)?.[1];
  if (buy && Object.hasOwn(PRODUCTS, buy)) return checkout(buy, request, options);
  if (path === '/api/example') return json(200, exampleReport());
  // The short public check. It needs no code because it has its own daily limit and never pays an AI.
  if (path === '/api/free') return method === 'POST' ? run(request.text, request.ip, { ...options, free: true }) : fail(405, 'Method not allowed');
  if (path === '/api/check') return method === 'POST' ? check(request, options) : fail(405, 'Method not allowed');
  return null;
}
module.exports = { route };
