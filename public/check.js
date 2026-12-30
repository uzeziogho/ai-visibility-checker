import { renderReport } from '/report.js';
const $ = s => document.querySelector(s);
const form = $('#checker'), button = $('#submit'), status = $('#status'), error = $('#error'), report = $('#report');
// The free page and the private page share this file.
const free = 'free' in form.dataset;
const savedCode = sessionStorage.getItem('code');
if (savedCode && !free) form.code.value = savedCode;
// The products page links here with ?for=product, because a product has no town.
if (new URLSearchParams(location.search).get('for') === 'product') { form.location.value = 'online'; form.category.placeholder = 'invoicing app'; }

form.addEventListener('submit', async event => {
  event.preventDefault();
  const { code, ...details } = Object.fromEntries(new FormData(form));
  error.textContent = ''; report.hidden = true; button.disabled = true;
  const started = Date.now();
  const tick = () => { status.textContent = `${free ? 'Asking ChatGPT and Gemini three questions each' : 'Asking ChatGPT, Claude and Gemini six questions each'}, then counting who got named. This takes about a minute. ${Math.round((Date.now() - started) / 1000)} seconds so far.`; };
  tick(); const timer = setInterval(tick, 1000);
  try {
    const res = await fetch(free ? '/api/free' : '/api/check', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(code && { 'X-Access-Code': code }) }, body: JSON.stringify(details) });
    const data = await res.json().catch(() => ({}));
    if (data.needsCode) form.code.focus();
    if (!res.ok || !data.score) throw new Error(data.errors?.join(' ') || 'The check failed. Please try again.');
    if (code) sessionStorage.setItem('code', code);
    renderReport(report, data, free ? { title: 'Now find out what to fix', text: 'The full report asks twice as many questions, adds Claude, and lists what to fix first. It arrives by email within 48 hours of payment.', button: 'Get my £49 report', href: '/buy/audit' } : { title: 'See if the fixes work', text: 'We ask the same questions every week and show you whether you moved. £29 a month at the founding price. Cancel any time.', button: 'Start weekly reports', href: new URL('/buy/founding', location).href });
    if (!free) {
      report.insertAdjacentHTML('afterbegin', '<p class="toolbar"><button type="button" class="button quiet">Save as PDF</button></p>');
      report.querySelector('.toolbar button').addEventListener('click', () => window.print());
    }
    report.scrollIntoView({ behavior: 'smooth' });
    report.querySelector('h1').focus({ preventScroll: true });
  } catch (problem) {
    error.textContent = problem.message;
  } finally {
    clearInterval(timer); status.textContent = ''; button.disabled = false;
  }
});
// The button starts disabled. Pressed before this file loads, it would reload the page with the details in its address.
button.disabled = false;
// A closed answer would be missing from the PDF.
addEventListener('beforeprint', () => report.querySelectorAll('details').forEach(d => { d.open = true; }));
