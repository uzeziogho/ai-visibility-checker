const form = document.querySelector('#login'), error = document.querySelector('#error'), list = document.querySelector('#customers');
const day = value => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const PLANS = { audit: '£49 report', founding: 'Weekly report' };
// Everything is added as text, never as HTML, because customers typed it.
function add(parent, tag, text, props) {
  const element = Object.assign(document.createElement(tag), { textContent: text, ...props });
  parent.append(element); return element;
}
async function call(body) {
  const res = await fetch('/api/customers', { method: body ? 'POST' : 'GET', headers: { 'X-Access-Code': form.code.value }, ...(body && { body: JSON.stringify(body) }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.errors?.join(' ') || 'That did not work. Please try again.');
  return data;
}
function show(customers) {
  list.replaceChildren();
  add(list, 'p', customers.length === 1 ? '1 customer' : `${customers.length} customers`, { className: 'fine' });
  for (const c of customers) {
    const card = add(list, 'article', '');
    add(card, 'h2', c.name ? `${c.name}, ${c.email}` : c.email);
    const items = add(card, 'ul', '');
    for (const o of c.orders) add(items, 'li', `${o.test ? 'TEST ORDER. ' : ''}${PLANS[o.plan] || o.plan}, ${o.status}${o.refund ? `, ${o.refund === 'full' ? 'refunded' : 'partly refunded'}` : ''}, ${day(o.created_at)}: ${[o.business, o.website, o.trade, o.town].filter(Boolean).join(', ') || 'no business details'}`);
    for (const r of c.reports) {
      const item = add(items, 'li', `${r.kind === 'free' ? 'Free check' : 'Full report'}, ${day(r.checked_at)}, ${r.score} out of 100: `);
      add(item, 'a', r.business, { href: `/report#${r.id}`, target: '_blank', rel: 'noopener' });
    }
    add(card, 'button', 'Delete this customer', { type: 'button', className: 'button quiet' }).addEventListener('click', async () => {
      if (!confirm(`Delete ${c.email}, with their orders and reports? You can’t undo this.`)) return;
      try { await call({ remove: c.id }); await load(); } catch (problem) { alert(problem.message); }
    });
  }
  list.hidden = false;
}
async function load() { show((await call()).customers); }
form.addEventListener('submit', async event => {
  event.preventDefault(); error.textContent = '';
  try { await load(); sessionStorage.setItem('code', form.code.value); form.hidden = true; }
  catch (problem) { error.textContent = problem.message; }
});
form.code.value = sessionStorage.getItem('code') || '';
