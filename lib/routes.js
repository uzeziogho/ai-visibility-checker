const crypto = require('crypto');
const { runCheck, exampleReport } = require('./checker');

// Every address that is not a plain file. worker.mjs (Cloudflare) and server.js (local) both use this.
const MAX_BODY = 20000;
const MAX_CODE_TRIES = 20;
const CHECKOUTS = { audit: 'STRIPE_REPORT_URL', founding: 'STRIPE_FOUNDING_URL' };

const json = (status, body) => ({ status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
const fail = (status, message, extra) => json(status, { ok: false, errors: [message], ...extra });
const digest = value => crypto.createHash('sha256').update(String(value)).digest();

function checkout(name) {
  const url = process.env[CHECKOUTS[name]];
  console.log(`buy_click ${name}`);
  return { status: 302, headers: { Location: url || '/closed', 'Cache-Control': 'no-store' }, body: '' };
}

async function check({ text, ip, code }, options) {
  const secret = process.env.CHECK_ACCESS_CODE;
  let trusted = false;
  // Live checks cost money, so they stay locked until there is a code.
  if (!secret && process.env.OPENROUTER_API_KEY && process.env.DEMO_MODE !== 'true') return fail(503, 'The checker is locked. Set CHECK_ACCESS_CODE in the hosting settings to use it.');
  if (secret) {
    const triesKey = `${new Date().toISOString().slice(0, 10)}:code:${ip}`;
    // Checked before the code, so guessing stops even if a later guess would be right.
    if (await options.store.get(triesKey) >= MAX_CODE_TRIES) return fail(429, 'Too many wrong codes. Please try again tomorrow.');
    trusted = crypto.timingSafeEqual(digest(code), digest(secret));
    if (!trusted) {
      if (code) await options.store.take(triesKey, MAX_CODE_TRIES);
      return fail(401, code ? 'That access code is not right.' : 'Enter your access code.', { needsCode: true });
    }
  }
  if (text.length > MAX_BODY) return fail(413, 'Request too large.');
  let input;
  try { input = JSON.parse(text || '{}') || {}; } catch { return fail(400, 'Invalid request.'); }
  try {
    const result = await runCheck(input, ip, { ...options, trusted });
    return json(result.status, result.body);
  } catch (error) {
    console.error(error);
    return fail(502, 'The AI engines did not respond. Please try again shortly.');
  }
}

// request: { method, path, text, ip, code }. Returns { status, headers, body }, or null when no route matches.
async function route(request, options) {
  const { method, path } = request;
  const buy = path.match(/^\/buy\/(\w+)$/)?.[1];
  if (buy && Object.hasOwn(CHECKOUTS, buy)) return checkout(buy);
  if (path === '/api/example') return json(200, exampleReport());
  if (path === '/api/check') return method === 'POST' ? check(request, options) : fail(405, 'Method not allowed');
  return null;
}
module.exports = { route };
