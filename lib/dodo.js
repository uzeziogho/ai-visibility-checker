const crypto = require('crypto');

// Reads the events Dodo Payments sends to /api/dodo. Format: https://docs.dodopayments.com/developer-resources/webhooks
const MAX_AGE_SECONDS = 5 * 60;

// `headers` is { id, timestamp, signature }. The signature covers the body exactly as it arrived.
function isFromDodo(text, { id, timestamp, signature }, secret) {
  if (!secret || !id || !signature || !(Math.abs(Date.now() / 1000 - Number(timestamp)) <= MAX_AGE_SECONDS)) return false;
  const expected = crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${timestamp}.${text}`).digest();
  return signature.split(' ').some(part => {
    const given = Buffer.from(part.startsWith('v1,') ? part.slice(3) : '', 'base64');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

// Saves what one event says. `plans` maps a Dodo product ID to its plan. Returns false when the event is not about one of our orders.
async function saveEvent({ type, timestamp, data }, { records, plans, test }) {
  if (type === 'refund.succeeded') return records.saveRefund(data.payment_id, data.is_partial ? 'part' : 'full');
  const isPayment = type === 'payment.succeeded';
  if (!isPayment && !type.startsWith('subscription.')) return false;
  const details = Object.fromEntries((data.custom_field_responses || []).map(f => [f.key, String(f.value).slice(0, 200)]));
  const productId = data.product_id || data.product_cart?.[0]?.product_id;
  // A subscription's payment does not name the product, but it can carry the answers to our checkout questions.
  const plan = plans[productId] || (data.subscription_id && !productId && details.trade && details.town ? 'founding' : null);
  return records.saveOrder({
    id: data.subscription_id || data.payment_id, email: data.customer.email, name: data.customer.name, plan, details, test, at: Date.parse(timestamp),
    // A payment says nothing about whether its subscription is still running.
    status: isPayment ? (data.subscription_id ? null : 'paid') : data.status,
    payment: isPayment ? { id: data.payment_id, amount: data.total_amount, currency: data.currency } : null
  });
}
module.exports = { isFromDodo, saveEvent };
